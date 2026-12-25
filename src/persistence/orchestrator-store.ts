/** Durable implementation of the frozen `OrchestratorStore` port (AH-101 → AH-103). */
import type { DatabaseSync } from "node:sqlite";
import { captureExecutionSnapshot, type ExecutionSnapshot } from "../execution/providers/contract.ts";
import type { AuthorizationDecision } from "../core/orchestrator/dispatch.ts";
import type {
  AttemptRecord, AttemptState, AuthorizationSource, OrchestratorEvent, OrchestratorStore,
} from "../core/orchestrator/orchestrator.ts";
import { transaction } from "./database.ts";

// Mirrors the (unexported) table of the port. The parity test keeps both in step.
const TRANSITIONS: Readonly<Record<AttemptState, readonly AttemptState[]>> = {
  reserved: ["dispatched", "blocked"],
  dispatched: ["awaiting-validation", "failed", "cancelled", "blocked"],
  "awaiting-validation": ["stage-accepted", "blocked"],
  failed: [], cancelled: [], blocked: [], "stage-accepted": [],
};

function freeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) freeze(child);
  }
  return value;
}

export class SqliteOrchestratorStore implements OrchestratorStore {
  /** Storage is durable, but everything it records in this phase is synthetic. */
  readonly synthetic = true;
  private readonly db: DatabaseSync;
  constructor(db: DatabaseSync) { this.db = db; }

  putSnapshot(snapshot: ExecutionSnapshot): void {
    if (!Object.isFrozen(snapshot)) throw new Error("Snapshot must be captured before storing");
    if (this.getSnapshot(snapshot.id)) throw new Error("Snapshot ids are immutable");
    this.db.prepare("INSERT INTO snapshots VALUES (?,?,?,?)")
      .run(snapshot.id, snapshot.runId, snapshot.stageId, JSON.stringify(snapshot));
  }

  getSnapshot(id: string): ExecutionSnapshot | null {
    const row = this.db.prepare("SELECT body FROM snapshots WHERE id=?").get(id);
    return row ? captureExecutionSnapshot(JSON.parse(String(row.body))) : null;
  }

  reserveAttempt(record: AttemptRecord): "reserved" | "stage-held" | "duplicate-attempt" {
    return transaction(this.db, () => {
      const { id, runId, stageId } = record.attempt;
      if (this.getAttempt(id)) return "duplicate-attempt";
      const held = this.db.prepare(`SELECT 1 FROM attempts WHERE run_id=? AND stage_id=?
        AND state IN ('reserved','dispatched','blocked','awaiting-validation')`).get(runId, stageId);
      if (held) return "stage-held";
      this.db.prepare("INSERT INTO attempts VALUES (?,?,?,?,?)").run(id, runId, stageId, record.state, JSON.stringify(record));
      return "reserved";
    });
  }

  getAttempt(id: string): AttemptRecord | null {
    const row = this.db.prepare("SELECT body FROM attempts WHERE id=?").get(id);
    return row ? freeze(JSON.parse(String(row.body)) as AttemptRecord) : null;
  }

  transition(
    id: string, from: AttemptState, to: AttemptState,
    patch: Partial<Pick<AttemptRecord, "outcome" | "blockedReason">> = {},
  ): boolean {
    return transaction(this.db, () => {
      const current = this.getAttempt(id);
      if (!current || current.state !== from || !TRANSITIONS[from].includes(to)) return false;
      return this.db.prepare("UPDATE attempts SET state=?, body=? WHERE id=? AND state=?")
        .run(to, JSON.stringify({ ...current, ...patch, state: to }), id, from).changes === 1;
    });
  }

  appendEvent(event: Omit<OrchestratorEvent, "sequence">): OrchestratorEvent {
    const c = event.correlation;
    if (!c || ![c.runId, c.stageId, c.attemptId, c.leaseId].every(v => typeof v === "string" && v.length > 0)) {
      throw new Error("Uncorrelated event rejected");
    }
    if (event.origin?.kind !== "synthetic") throw new Error("Only synthetic events are accepted in this phase");
    const { lastInsertRowid } = this.db.prepare(
      "INSERT INTO attempt_events (run_id, stage_id, attempt_id, lease_id, body) VALUES (?,?,?,?,?)",
    ).run(c.runId, c.stageId, c.attemptId, c.leaseId, JSON.stringify(event));
    return freeze({ ...structuredClone(event), sequence: Number(lastInsertRowid) });
  }

  events(runId: string): readonly OrchestratorEvent[] {
    return this.db.prepare("SELECT sequence, body FROM attempt_events WHERE run_id=? ORDER BY sequence").all(runId)
      .map(row => freeze({ ...JSON.parse(String(row.body)), sequence: Number(row.sequence) } as OrchestratorEvent));
  }

  attemptsOf(runId: string): readonly AttemptRecord[] {
    return this.db.prepare("SELECT body FROM attempts WHERE run_id=? ORDER BY rowid").all(runId)
      .map(row => freeze(JSON.parse(String(row.body)) as AttemptRecord));
  }

  /**
   * After a restart nobody knows what an unsettled attempt did. Block it and
   * keep the stage held; never replay. Returns the affected attempts.
   */
  recoverInterrupted(nowMs: number): readonly AttemptRecord[] {
    return transaction(this.db, () => {
      const rows = this.db.prepare("SELECT body FROM attempts WHERE state IN ('reserved','dispatched') ORDER BY rowid").all();
      return rows.map(row => {
        const record = JSON.parse(String(row.body)) as AttemptRecord;
        const reason = record.state === "reserved" ? "restart-before-dispatch" : "restart-effects-unknown";
        this.transition(record.attempt.id, record.state, "blocked", { blockedReason: reason });
        this.appendEvent({
          type: "attempt.recovered", state: "blocked", reason,
          correlation: {
            runId: record.attempt.runId, stageId: record.attempt.stageId,
            attemptId: record.attempt.id, leaseId: record.attempt.lease.id,
          },
          origin: { kind: "synthetic", sourceRef: "restart-recovery", observedAtMs: nowMs },
        });
        return this.getAttempt(record.attempt.id)!;
      });
    });
  }
}

/** Live grants. Read at every checkpoint, so a revocation takes effect immediately. */
export class SqliteGrants implements AuthorizationSource {
  private readonly db: DatabaseSync;
  constructor(db: DatabaseSync) { this.db = db; }

  issue(decision: AuthorizationDecision): void {
    this.db.prepare("INSERT INTO grants VALUES (?,?,?)").run(decision.ref, decision.runId, JSON.stringify(decision));
  }
  current(ref: string): AuthorizationDecision | null {
    const row = this.db.prepare("SELECT body FROM grants WHERE ref=?").get(ref);
    return row ? JSON.parse(String(row.body)) as AuthorizationDecision : null;
  }
  revokeRun(runId: string): void {
    this.db.prepare("UPDATE grants SET body=json_set(body,'$.state','revoked') WHERE run_id=?").run(runId);
  }
}
