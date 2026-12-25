/**
 * Lease reservation with monotonic fencing and shared account/quota capacity.
 * An expired lease is NOT released by time: expiry does not prove that the
 * previous executor stopped, so it keeps consuming capacity until reconciled.
 */
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { AttemptIdentity } from "../../execution/providers/contract.ts";
import { transaction } from "../../persistence/database.ts";

export type LeaseRequest = Readonly<{
  runId: string; stageId: string; attemptId: string;
  accountId: string; quotaGroup: string | null; ttlMs: number;
}>;
export type LeaseDecision =
  | Readonly<{ kind: "granted"; lease: AttemptIdentity["lease"] }>
  | Readonly<{ kind: "refused"; reason: "stage-held" | "account-capacity" | "quota-capacity" }>;

export class LeaseScheduler {
  private readonly db: DatabaseSync;
  private readonly capacity: number;
  constructor(db: DatabaseSync, capacity: number) {
    if (!Number.isInteger(capacity) || capacity < 1) throw new Error("Invalid capacity");
    this.db = db;
    this.capacity = capacity;
  }

  acquire(req: LeaseRequest, nowMs: number): LeaseDecision {
    if (!Number.isSafeInteger(req.ttlMs) || req.ttlMs < 1) throw new Error("Invalid lease ttl");
    return transaction(this.db, () => {
      const count = (where: string, ...values: string[]) => Number(this.db
        .prepare(`SELECT count(*) AS n FROM leases WHERE released_at IS NULL AND ${where}`).get(...values)!.n);
      if (count("run_id=? AND stage_id=?", req.runId, req.stageId) > 0) return { kind: "refused", reason: "stage-held" };
      if (count("account_id=?", req.accountId) >= this.capacity) return { kind: "refused", reason: "account-capacity" };
      if (req.quotaGroup !== null && count("quota_group=?", req.quotaGroup) >= this.capacity) {
        return { kind: "refused", reason: "quota-capacity" };
      }
      const fencing = Number(this.db.prepare(`INSERT INTO fencing VALUES (?,?,1)
        ON CONFLICT (run_id, stage_id) DO UPDATE SET value=value+1 RETURNING value`).get(req.runId, req.stageId)!.value);
      const lease = { id: `lease-${randomUUID()}`, fencingToken: String(fencing), expiresAtMs: nowMs + req.ttlMs };
      this.db.prepare("INSERT INTO leases VALUES (?,?,?,?,?,?,?,?,?,NULL,NULL)")
        .run(lease.id, req.runId, req.stageId, req.attemptId, req.accountId, req.quotaGroup, fencing, nowMs, lease.expiresAtMs);
      return { kind: "granted", lease };
    });
  }

  /** True only for the newest, unreleased and unexpired lease of the stage. */
  verify(attempt: AttemptIdentity, nowMs: number): boolean {
    const row = this.db.prepare(`SELECT l.fencing, l.expires_at, f.value FROM leases l
      JOIN fencing f ON f.run_id=l.run_id AND f.stage_id=l.stage_id
      WHERE l.id=? AND l.attempt_id=? AND l.released_at IS NULL`).get(attempt.lease.id, attempt.id);
    return !!row && row.fencing === row.value && String(row.fencing) === attempt.lease.fencingToken &&
      Number(row.expires_at) > nowMs;
  }

  release(leaseId: string, reason: string, nowMs: number): boolean {
    return this.db.prepare("UPDATE leases SET released_at=?, release_reason=? WHERE id=? AND released_at IS NULL")
      .run(nowMs, reason, leaseId).changes === 1;
  }
  releaseRun(runId: string, reason: string, nowMs: number): number {
    return Number(this.db.prepare("UPDATE leases SET released_at=?, release_reason=? WHERE run_id=? AND released_at IS NULL")
      .run(nowMs, reason, runId).changes);
  }
  active(): readonly Readonly<{ runId: string; accountId: string; expiresAtMs: number }>[] {
    return this.db.prepare("SELECT run_id, account_id, expires_at FROM leases WHERE released_at IS NULL").all()
      .map(r => ({ runId: String(r.run_id), accountId: String(r.account_id), expiresAtMs: Number(r.expires_at) }));
  }
}
