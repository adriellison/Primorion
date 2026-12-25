/**
 * Core attempt lifecycle over the dispatch junction (AH-101).
 *
 * The orchestrator owns operational state; the provider and the mock never do.
 * `InMemorySyntheticStore` is an explicitly synthetic fixture of the storage
 * port that AH-103 will implement durably. It is NOT persistence, its leases
 * are NOT fencing of real processes, and its reservation is only atomic
 * within one synchronous JavaScript turn. Stage gates accepted here are
 * synthetic fixture records, not real approvals.
 */
import type {
  AttemptIdentity,
  AttemptLimits,
  ContinuationPacket,
  ExecutionControl,
  ExecutionProvider,
  ExecutionResult,
  ExecutionSnapshot,
  LogicalAgentIdentity,
  ProviderExecutionRequest,
  ProviderHealth,
} from "../../execution/providers/contract.ts";
import {
  authorizationCovers,
  executePrepared,
  isDenseStringList,
  prepareDispatch,
  type DispatchOutcome,
  type RejectionReason,
} from "./dispatch.ts";
import type { AuthorizationDecision } from "./dispatch.ts";

/** Attempt states. There is deliberately no "completed": see `requestStageAcceptance`. */
export type AttemptState =
  | "reserved"
  | "dispatched"
  | "awaiting-validation"
  | "failed"
  | "cancelled"
  | "blocked"
  | "stage-accepted";

const TRANSITIONS: Readonly<Record<AttemptState, readonly AttemptState[]>> = Object.freeze({
  reserved: ["dispatched", "blocked"],
  dispatched: ["awaiting-validation", "failed", "cancelled", "blocked"],
  "awaiting-validation": ["stage-accepted", "blocked"],
  failed: [],
  cancelled: [],
  blocked: [],
  "stage-accepted": [],
});

/** States in which an attempt still holds the stage (single writer). */
const LIVE: ReadonlySet<AttemptState> = new Set(["reserved", "dispatched", "blocked", "awaiting-validation"]);

export type Correlation = Readonly<{ runId: string; stageId: string; attemptId: string; leaseId: string }>;

export type OrchestratorEvent = Readonly<{
  sequence: number;
  type: string;
  correlation: Correlation;
  origin: Readonly<{ kind: "synthetic"; sourceRef: string; observedAtMs: number }>;
  state: AttemptState | null;
  reason: string | null;
}>;

export type AttemptRecord = Readonly<{
  attempt: AttemptIdentity;
  agentInstanceId: string;
  authorizationRef: string;
  state: AttemptState;
  outcome: DispatchOutcome | null;
  blockedReason: string | null;
}>;

/** Storage port to be implemented durably in AH-103 (persistence/scheduler). */
export interface OrchestratorStore {
  readonly synthetic: boolean;
  putSnapshot(snapshot: ExecutionSnapshot): void;
  getSnapshot(id: string): ExecutionSnapshot | null;
  /** Reserve only if no live attempt holds the run/stage and the id is new. */
  reserveAttempt(record: AttemptRecord): "reserved" | "stage-held" | "duplicate-attempt";
  getAttempt(id: string): AttemptRecord | null;
  /** Compare-and-set on state; returns false when the current state differs or the move is invalid. */
  transition(id: string, from: AttemptState, to: AttemptState, patch?: Partial<Pick<AttemptRecord, "outcome" | "blockedReason">>): boolean;
  appendEvent(event: Omit<OrchestratorEvent, "sequence">): OrchestratorEvent;
  events(runId: string): readonly OrchestratorEvent[];
}

export class InMemorySyntheticStore implements OrchestratorStore {
  readonly synthetic = true;
  private readonly snapshots = new Map<string, ExecutionSnapshot>();
  private readonly attempts = new Map<string, AttemptRecord>();
  private readonly log: OrchestratorEvent[] = [];

  putSnapshot(snapshot: ExecutionSnapshot): void {
    if (!Object.isFrozen(snapshot)) throw new Error("Snapshot must be captured before storing");
    if (this.snapshots.has(snapshot.id)) throw new Error("Snapshot ids are immutable");
    this.snapshots.set(snapshot.id, snapshot);
  }

  getSnapshot(id: string): ExecutionSnapshot | null {
    return this.snapshots.get(id) ?? null;
  }

  reserveAttempt(record: AttemptRecord): "reserved" | "stage-held" | "duplicate-attempt" {
    if (this.attempts.has(record.attempt.id)) return "duplicate-attempt";
    for (const other of this.attempts.values()) {
      if (other.attempt.runId === record.attempt.runId && other.attempt.stageId === record.attempt.stageId &&
          LIVE.has(other.state)) {
        return "stage-held";
      }
    }
    this.attempts.set(record.attempt.id, freeze(structuredClone(record)));
    return "reserved";
  }

  getAttempt(id: string): AttemptRecord | null {
    return this.attempts.get(id) ?? null;
  }

  transition(
    id: string, from: AttemptState, to: AttemptState,
    patch: Partial<Pick<AttemptRecord, "outcome" | "blockedReason">> = {},
  ): boolean {
    const current = this.attempts.get(id);
    if (!current || current.state !== from || !TRANSITIONS[from].includes(to)) return false;
    this.attempts.set(id, freeze({ ...current, ...structuredClone(patch), state: to }));
    return true;
  }

  appendEvent(event: Omit<OrchestratorEvent, "sequence">): OrchestratorEvent {
    const c = event.correlation;
    if (!c || ![c.runId, c.stageId, c.attemptId, c.leaseId].every(v => typeof v === "string" && v.length > 0)) {
      throw new Error("Uncorrelated event rejected");
    }
    if (event.origin?.kind !== "synthetic") throw new Error("Fixture store only records synthetic events");
    const stored = freeze(structuredClone({ ...event, sequence: this.log.length + 1 }));
    this.log.push(stored);
    return stored;
  }

  events(runId: string): readonly OrchestratorEvent[] {
    return this.log.filter(e => e.correlation.runId === runId);
  }
}

/** Live authorization lookup (test double in AH-101). Called at every checkpoint. */
export interface AuthorizationSource {
  current(ref: string, nowMs: number): AuthorizationDecision | null;
}

export type AttemptRequest = Readonly<{
  snapshotId: string;
  attempt: AttemptIdentity;
  agent: LogicalAgentIdentity;
  selectedBindingId: string;
  authorizationRef: string;
  health: ProviderHealth | null;
  continuation: ContinuationPacket;
  limits: AttemptLimits;
}>;

export type AttemptReport =
  | Readonly<{
      kind: "rejected";
      reason: RejectionReason | "snapshot-missing" | "invalid-request" | "stage-held" | "duplicate-attempt";
      detail: string;
    }>
  | Readonly<{ kind: "settled"; state: AttemptState; outcome: DispatchOutcome | null; blockedReason: string | null }>;

/** Synthetic fixture origin; gates from any other origin are refused here. */
export type GateOrigin = Readonly<{ kind: "synthetic"; sourceRef: string; observedAtMs: number }>;
/** Every gate is bound to one attempt, its snapshot and evidence produced by that attempt. */
export type GateRecord = Readonly<{
  attemptId: string;
  snapshotId: string;
  evidenceRefs: readonly string[];
  origin: GateOrigin;
}>;

export type StageGates = Readonly<{
  reconciliation: (GateRecord & Readonly<{ state: "reconciled" | "unreconciled" }>) | null;
  fencing: (GateRecord & Readonly<{ leaseId: string; fencingToken: string; state: "verified" | "lost" }>) | null;
  validation: (GateRecord & Readonly<{ outcome: "passed" | "failed" | "inconclusive" }>) | null;
  review: (GateRecord & Readonly<{ reviewerInstanceId: string; decision: "approved" | "changes-requested" }>) | null;
}>;

export type StageAcceptance = Readonly<{ accepted: boolean; reason: string; synthetic: true }>;

export class Orchestrator {
  private readonly store: OrchestratorStore;
  private readonly authorizations: AuthorizationSource;
  private readonly clock: () => number;

  constructor(store: OrchestratorStore, authorizations: AuthorizationSource, clock: () => number) {
    this.store = store;
    this.authorizations = authorizations;
    this.clock = clock;
  }

  /** Reserve, dispatch once, and settle into a non-completing state. Never retries or fails over. */
  async runAttempt(provider: ExecutionProvider, original: AttemptRequest, control: ExecutionControl): Promise<AttemptReport> {
    // Work on a frozen copy: later caller mutation cannot change what is checked or sent.
    let req: AttemptRequest;
    try {
      req = freeze(structuredClone(original));
    } catch {
      return { kind: "rejected", reason: "invalid-request", detail: "attempt request is not plain data" };
    }
    const snapshot = this.store.getSnapshot(req.snapshotId);
    if (!snapshot) return { kind: "rejected", reason: "snapshot-missing", detail: "snapshot is not stored" };

    const first = this.prepare(provider, req, snapshot);
    if (first.kind === "rejected") return first;

    const correlation = correlate(req.attempt);
    const reservation = this.store.reserveAttempt({
      attempt: req.attempt,
      agentInstanceId: req.agent.instanceId,
      authorizationRef: req.authorizationRef,
      state: "reserved",
      outcome: null,
      blockedReason: null,
    });
    if (reservation !== "reserved") {
      return { kind: "rejected", reason: reservation, detail: "attempt was not reserved" };
    }
    this.emit("attempt.reserved", correlation, "reserved", null);

    // Full revalidation right before hand-off (live grant, scope, allowlists,
    // lease and clock). The packet is rebuilt from the live decision; if it is
    // no longer viable the attempt blocks without calling the provider.
    const live = this.prepare(provider, req, snapshot);
    if (live.kind === "rejected") {
      return this.settle(req.attempt.id, "reserved", "blocked", null, `revalidation-${live.reason}`);
    }
    if (!this.store.transition(req.attempt.id, "reserved", "dispatched")) {
      throw new Error("Attempt changed state concurrently");
    }
    this.emit("attempt.dispatched", correlation, "dispatched", null);

    let outcome: DispatchOutcome | null = null;
    let next: AttemptState;
    let reason: string | null;
    try {
      outcome = await executePrepared(provider, live, control, this.clock);
      this.emit(`result.${outcome.kind}`, correlation, null, outcome.classification);
      [next, reason] = this.classify(outcome, live.request, snapshot);
    } catch {
      // Never leave an attempt lost in `dispatched`: effects are unknown.
      [next, reason] = ["blocked", "result-processing-failed"];
    }
    return this.settle(req.attempt.id, "dispatched", next, outcome, reason);
  }

  /**
   * Accept the stage only from `awaiting-validation`, with synthetic gates for
   * reconciliation, fencing, validation and an independent review, each bound
   * to this attempt, its snapshot and evidence it produced. Fixture only:
   * this does not verify real fencing, validators or reviewers.
   */
  requestStageAcceptance(attemptId: string, gates: StageGates): StageAcceptance {
    const no = (reason: string): StageAcceptance => ({ accepted: false, reason, synthetic: true });
    const record = this.store.getAttempt(attemptId);
    if (!record) return no("unknown-attempt");
    if (record.state !== "awaiting-validation") return no(`invalid-transition-from-${record.state}`);
    if (record.outcome?.kind !== "observed") return no("result-missing");
    const evidenceIds = new Set(record.outcome.result.evidence.map(e => e.id));

    const checks: readonly (readonly [string, GateRecord | null])[] = [
      ["reconciliation", gates.reconciliation],
      ["fencing", gates.fencing],
      ["validation", gates.validation],
      ["review", gates.review],
    ];
    for (const [name, gate] of checks) {
      if (!gate) return no(`${name}-missing`);
      if (gate.origin?.kind !== "synthetic" || !nonEmpty(gate.origin.sourceRef) ||
          !Number.isSafeInteger(gate.origin.observedAtMs) || gate.origin.observedAtMs < 0) {
        return no(`${name}-origin-invalid`);
      }
      if (gate.attemptId !== record.attempt.id || gate.snapshotId !== record.attempt.snapshotId) {
        return no(`${name}-stale`);
      }
      // Dense lists only: `some`/`every` would skip holes of a sparse array.
      if (!isDenseStringList(gate.evidenceRefs) || gate.evidenceRefs.length === 0) return no(`${name}-evidence-missing`);
      for (let i = 0; i < gate.evidenceRefs.length; i++) {
        if (!evidenceIds.has(gate.evidenceRefs[i])) return no(`${name}-evidence-stale`);
      }
    }
    const { reconciliation, fencing, validation, review } = gates as Required<{ [K in keyof StageGates]: NonNullable<StageGates[K]> }>;
    if (reconciliation.state !== "reconciled") return no("reconciliation-unreconciled");
    if (fencing.leaseId !== record.attempt.lease.id || fencing.fencingToken !== record.attempt.lease.fencingToken) {
      return no("fencing-stale");
    }
    if (fencing.state !== "verified") return no("fencing-lost");
    if (validation.outcome !== "passed") return no(`validation-${validation.outcome}`);
    if (!nonEmpty(review.reviewerInstanceId)) return no("review-identity-missing");
    if (review.reviewerInstanceId === record.agentInstanceId) return no("review-not-independent");
    if (review.decision !== "approved") return no("review-changes-requested");

    if (!this.store.transition(attemptId, "awaiting-validation", "stage-accepted")) {
      return no("state-changed-concurrently");
    }
    this.emit("stage.accepted", correlate(record.attempt), "stage-accepted", "synthetic-gates-satisfied");
    return { accepted: true, reason: "synthetic-gates-satisfied", synthetic: true };
  }

  private prepare(
    provider: ExecutionProvider, req: AttemptRequest, snapshot: ExecutionSnapshot,
  ): ReturnType<typeof prepareDispatch> {
    const authorization = this.authorizations.current(req.authorizationRef, this.clock());
    // A source answering with another ref's decision cannot substitute the requested grant.
    if (authorization !== null && authorization.ref !== req.authorizationRef) {
      return Object.freeze({
        kind: "rejected", reason: "authorization-mismatch",
        detail: "authorization source returned a decision for another ref",
      });
    }
    // Read the clock after the lookup so time spent resolving the grant is not missed.
    const nowMs = this.clock();
    return prepareDispatch({
      snapshot,
      attempt: req.attempt,
      agent: req.agent,
      selectedBindingId: req.selectedBindingId,
      authorization,
      health: req.health,
      continuation: req.continuation,
      limits: req.limits,
      nowMs,
    }, provider.providerId);
  }

  /** Map an outcome to the next state using the frozen request that was actually sent. */
  private classify(
    outcome: DispatchOutcome, sent: ProviderExecutionRequest, snapshot: ExecutionSnapshot,
  ): [AttemptState, string | null] {
    // Rejected at the call boundary (lease/grant expired after revalidation): provider not called.
    if (outcome.kind === "rejected") return ["blocked", `boundary-${outcome.reason}`];
    if (outcome.kind === "provider-error") return ["blocked", "provider-error-effects-unknown"];
    if (outcome.kind === "discarded") return ["blocked", `result-${outcome.classification}`];

    // Revalidate at acceptance against the live decision and the packet that left the core.
    const live = this.authorizations.current(sent.authorizationDecisionRef, this.clock());
    // Read the clock after the lookup: time spent resolving the grant counts.
    const nowMs = this.clock();
    const problem = authorizationCovers(live, snapshot, sent, nowMs);
    if (problem) return ["blocked", `arrival-${problem}`];
    if (!Number.isFinite(nowMs) || !(sent.attempt.lease.expiresAtMs > nowMs)) {
      return ["blocked", "arrival-lease-expired"];
    }

    const result = outcome.result;
    if (result.status === "indeterminate") return ["blocked", "result-indeterminate"];
    if (result.termination.state !== "known") return ["blocked", "termination-unknown"];
    const effectProblem = reconcileEffects(result, sent.continuation);
    if (effectProblem) return ["blocked", effectProblem];
    if (result.status === "failed") return ["failed", `failure-${result.failure.kind}`];
    if (result.status === "cancelled") return ["cancelled", null];
    return ["awaiting-validation", null];
  }

  private settle(
    id: string, from: AttemptState, to: AttemptState, outcome: DispatchOutcome | null, reason: string | null,
  ): AttemptReport {
    if (!this.store.transition(id, from, to, { outcome, blockedReason: to === "blocked" ? reason : null })) {
      throw new Error("Attempt changed state concurrently");
    }
    const record = this.store.getAttempt(id)!;
    this.emit(`attempt.${to}`, correlate(record.attempt), to, reason);
    return { kind: "settled", state: to, outcome, blockedReason: record.blockedReason };
  }

  private emit(type: string, correlation: Correlation, state: AttemptState | null, reason: string | null): void {
    this.store.appendEvent({
      type, correlation, state, reason,
      origin: { kind: "synthetic", sourceRef: "orchestrator-fixture", observedAtMs: this.clock() },
    });
  }
}

/**
 * An empty effect list does not prove no effects (contract). Only these release the stage:
 * - termination observed `not-started`, no reported effects, and no uncertain
 *   action refs carried from earlier attempts (`not-started` proves only that
 *   THIS attempt did not start, not that earlier uncertain actions resolved); or
 * - termination observed `stopped`, at least one open (pending/uncertain) action,
 *   and every open action has exactly one effect with a known outcome backed by
 *   attempt-bound evidence (explicit positive/negative synthetic proof), with no
 *   effect on verified or unscoped actions.
 * `stopped` with no open action to reconcile has nothing that can prove absence
 * of effects, so it blocks (`effects-unproven`) instead of passing by vacuity.
 * Anything else blocks and keeps the stage held. Not a proof of process exclusion.
 */
function reconcileEffects(result: ExecutionResult, sent: ContinuationPacket): string | null {
  if (result.termination.state !== "known") return "termination-unknown";
  if (result.termination.value === "not-started") {
    if (result.effects.length > 0) return "effects-contradict-not-started";
    if (sent.uncertainActionRefs.length > 0) return "uncertain-actions-unreconciled";
    return result.status === "returned" ? "returned-without-start" : null;
  }
  const verified = new Set(sent.verifiedActionRefs);
  const open = new Set([...sent.pendingActionRefs, ...sent.uncertainActionRefs]);
  if (open.size === 0) return "effects-unproven";
  const seen = new Set<string>();
  for (const effect of result.effects) {
    if (verified.has(effect.actionRef)) return "verified-action-repeated";
    if (!open.has(effect.actionRef)) return "effect-unscoped";
    if (seen.has(effect.actionRef)) return "effects-ambiguous";
    seen.add(effect.actionRef);
    if (effect.outcome.state !== "known") return "effects-unknown";
    if (!isDenseStringList(effect.evidenceRefs) || effect.evidenceRefs.length === 0) return "effects-without-evidence";
  }
  for (const action of open) if (!seen.has(action)) return "effects-unreconciled";
  return null;
}

const nonEmpty = (value: unknown): value is string => typeof value === "string" && value.length > 0;

function correlate(attempt: AttemptIdentity): Correlation {
  return { runId: attempt.runId, stageId: attempt.stageId, attemptId: attempt.id, leaseId: attempt.lease.id };
}

function freeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) freeze(child);
  }
  return value;
}
