/**
 * Core dispatch junction (AH-101): prepares ONE authorized attempt for an
 * `ExecutionProvider` and classifies what comes back.
 *
 * Boundaries (ADR-PROVIDER-001):
 * - The core, not this module, owns persistence, lease acquisition/fencing,
 *   scheduling, retry and failover. Here the lease is only checked for
 *   coherence and wall-clock expiry; that is NOT fencing.
 * - Authorization is an explicit decision supplied by the caller. A reference
 *   string alone never authorizes anything.
 * - A provider result never completes the activity, approves a review,
 *   proves a real effect or authorizes failover. Every observed outcome
 *   requires reconciliation, fencing verification, validation and review.
 */
import type {
  AttemptIdentity,
  AttemptLimits,
  Capability,
  ContinuationPacket,
  ExecutionControl,
  ExecutionProvider,
  ExecutionResult,
  ExecutionSnapshot,
  LogicalAgentIdentity,
  ProviderBinding,
  ProviderExecutionRequest,
  ProviderHealth,
  RemainingLimit,
} from "../../execution/providers/contract.ts";

/** A live core authorization decision, as resolved by the caller at dispatch time. */
export type AuthorizationDecision = Readonly<{
  ref: string;
  state: "granted" | "denied" | "revoked";
  runId: string;
  stageId: string;
  snapshotId: string;
  agentInstanceId: string;
  bindingId: string;
  scopeRef: string;
  /** Only these context/evidence/checkpoint/plan refs may leave the core; others are withheld. */
  allowedContextRefs: readonly string[];
  /**
   * Action-state refs (verified/pending/uncertain) the destination may see.
   * These are never filtered: hiding a verified action risks repeating it and
   * hiding an uncertain one risks a second writer, so any unauthorized action
   * ref rejects the dispatch instead.
   */
  allowedActionRefs: readonly string[];
  expiresAtMs: number;
}>;

export type DispatchInput = Readonly<{
  /** Must come from `captureExecutionSnapshot` (frozen). */
  snapshot: ExecutionSnapshot;
  attempt: AttemptIdentity;
  agent: LogicalAgentIdentity;
  /** Explicit selection; never inferred from priority or health here. */
  selectedBindingId: string;
  authorization: AuthorizationDecision | null;
  health: ProviderHealth | null;
  /** Candidate packet projected by the core; filtered to the authorized refs. */
  continuation: ContinuationPacket;
  limits: AttemptLimits;
  nowMs: number;
}>;

export type RejectionReason =
  | "invalid-snapshot"
  | "invalid-identity"
  | "invalid-attempt"
  | "invalid-binding"
  | "lease-expired"
  | "authorization-missing"
  | "authorization-denied"
  | "authorization-mismatch"
  | "authorization-expired"
  | "action-ref-unauthorized"
  | "invalid-authorization"
  | "invalid-continuation"
  | "invalid-health"
  | "provider-unavailable"
  | "availability-unknown"
  | "capability-unavailable"
  | "capability-unknown"
  | "budget-exhausted"
  | "budget-unknown";

export type DispatchRejection = Readonly<{
  kind: "rejected";
  reason: RejectionReason;
  detail: string;
}>;

export type PreparedDispatch = Readonly<{
  kind: "prepared";
  request: ProviderExecutionRequest;
  /** Refs dropped from the candidate packet because they were not authorized. */
  withheldRefs: readonly string[];
}>;

/** What the core must still do before any state transition. Always all of them. */
export const REQUIRED_FOLLOW_UP = Object.freeze([
  "reconcile",
  "verify-fencing",
  "validate",
  "independent-review",
] as const);

type Guarantees = Readonly<{
  completesActivity: false;
  approvesReview: false;
  authorizesFailover: false;
  /** Reported effects are claims to reconcile, never verified real effects. */
  effects: "reported-only";
  requires: typeof REQUIRED_FOLLOW_UP;
}>;

const GUARANTEES: Guarantees = Object.freeze({
  completesActivity: false,
  approvesReview: false,
  authorizesFailover: false,
  effects: "reported-only",
  requires: REQUIRED_FOLLOW_UP,
});

export type ExecutedOutcome =
  | (Guarantees & Readonly<{
      kind: "observed";
      attempt: AttemptIdentity;
      classification: "returned" | "failed" | "cancelled" | "indeterminate";
      result: ExecutionResult;
    }>)
  | (Guarantees & Readonly<{
      kind: "discarded";
      attempt: AttemptIdentity;
      /** stale: identity/lease mismatch or late arrival; malformed: untrusted shape or domain. */
      classification: "stale" | "malformed";
      detail: string;
    }>)
  | (Guarantees & Readonly<{
      kind: "provider-error";
      attempt: AttemptIdentity;
      /** The provider threw: effects and termination are unknown. */
      classification: "indeterminate";
    }>);

export type DispatchOutcome = DispatchRejection | ExecutedOutcome;

export type DispatchOptions = Readonly<{
  /** Required: read when the result arrives, so late results are detected. */
  clock: () => number;
}>;

const reject = (reason: RejectionReason, detail: string): DispatchRejection =>
  Object.freeze({ kind: "rejected", reason, detail });

const nonEmpty = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const safeCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const nonNegative = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

/**
 * Single-use dispatch capabilities: only objects produced by `prepareDispatch`
 * may be executed, each at most once. Keeps the prepared grant's expiry so it
 * can be rechecked at the call boundary.
 */
const issued = new WeakMap<object, Readonly<{ authorizationExpiresAtMs: number }>>();

/**
 * True only for a dense array of non-empty strings. `every`/`some` skip holes
 * in sparse arrays (`new Array(1)`), so membership is checked index by index.
 */
export function isDenseStringList(value: unknown): value is readonly string[] {
  if (!Array.isArray(value)) return false;
  for (let i = 0; i < value.length; i++) {
    if (!Object.hasOwn(value, i) || !nonEmpty(value[i])) return false;
  }
  return true;
}

/** Dense list whose every element is in `known`. */
function allIn(value: unknown, known: ReadonlySet<string>): boolean {
  if (!isDenseStringList(value)) return false;
  for (let i = 0; i < value.length; i++) if (!known.has(value[i])) return false;
  return true;
}

function limitState(limit: RemainingLimit): "ok" | "exhausted" | "unknown" | "invalid" {
  if (limit.kind === "not-configured") return "ok";
  if (limit.kind === "unknown") return "unknown";
  if (limit.kind !== "bounded" || !safeCount(limit.remaining)) return "invalid";
  return limit.remaining === 0 ? "exhausted" : "ok";
}

/** Every action-state ref in a packet. */
export function actionRefs(packet: ContinuationPacket): string[] {
  return [...packet.verifiedActionRefs, ...packet.pendingActionRefs, ...packet.uncertainActionRefs];
}

/**
 * Does a live decision still cover an already built request in full? Used to
 * revalidate on arrival against the frozen request that was actually sent.
 */
export function authorizationCovers(
  auth: AuthorizationDecision | null,
  snapshot: ExecutionSnapshot,
  request: ProviderExecutionRequest,
  nowMs: number,
): string | null {
  if (!auth || !nonEmpty(auth.ref)) return "authorization-missing";
  // A decision for another ref never substitutes the one that was requested and sent.
  if (auth.ref !== request.authorizationDecisionRef) return "authorization-mismatch";
  if (!isDenseStringList(auth.allowedContextRefs) || !isDenseStringList(auth.allowedActionRefs ?? [])) {
    return "invalid-authorization";
  }
  if (auth.state !== "granted") return "authorization-denied";
  if (!(auth.expiresAtMs > nowMs)) return "authorization-expired";
  if (auth.runId !== request.attempt.runId || auth.stageId !== request.attempt.stageId ||
      auth.snapshotId !== request.attempt.snapshotId || auth.snapshotId !== snapshot.id ||
      auth.agentInstanceId !== request.agent.instanceId || auth.bindingId !== request.binding.id ||
      auth.scopeRef !== snapshot.definition.scopeRef || auth.scopeRef !== request.continuation.scopeRef) {
    return "authorization-mismatch";
  }
  const c = request.continuation;
  const contextAllowed = new Set(auth.allowedContextRefs);
  const sentContext = [c.checkpointRef, c.planRef, ...c.contextRefs, ...c.evidenceRefs]
    .filter((ref): ref is string => ref !== null);
  if (sentContext.some(ref => !contextAllowed.has(ref))) return "authorization-narrowed";
  const actionsAllowed = new Set(auth.allowedActionRefs);
  if (!allIn(actionRefs(c), actionsAllowed)) return "action-ref-unauthorized";
  return null;
}

/** Pure validation and projection. Never calls a provider. */
export function prepareDispatch(input: DispatchInput, providerId: string): PreparedDispatch | DispatchRejection {
  const { snapshot, attempt, agent, authorization, health, limits, nowMs } = input;

  if (!Object.isFrozen(snapshot) || !Object.isFrozen(snapshot.eligibleBindings)) {
    return reject("invalid-snapshot", "snapshot was not captured with captureExecutionSnapshot");
  }
  const def = snapshot.definition;
  if (agent.instanceId !== snapshot.agentInstanceId || agent.definitionId !== def.id ||
      agent.definitionRevision !== def.revision || agent.role !== def.role) {
    return reject("invalid-identity", "logical agent does not match the snapshot definition");
  }

  if (!nonEmpty(attempt.id) || attempt.runId !== snapshot.runId || attempt.stageId !== snapshot.stageId ||
      attempt.snapshotId !== snapshot.id || attempt.bindingId !== input.selectedBindingId) {
    return reject("invalid-attempt", "attempt identity does not match run/stage/snapshot/selected binding");
  }
  const { attempts } = limits;
  if (!safeCount(attempt.ordinal) || attempt.ordinal < 1 || !safeCount(attempts.allocated) ||
      !safeCount(attempts.maximum) || attempt.ordinal !== attempts.allocated) {
    return reject("invalid-attempt", "attempt ordinal is not the currently allocated attempt");
  }
  if (!nonEmpty(attempt.lease?.id) || !nonEmpty(attempt.lease.fencingToken) ||
      !Number.isFinite(attempt.lease.expiresAtMs)) {
    return reject("invalid-attempt", "attempt lease is incomplete");
  }

  const binding: ProviderBinding | undefined =
    snapshot.eligibleBindings.find(b => b.id === input.selectedBindingId);
  if (!binding) return reject("invalid-binding", "selected binding is not eligible in the snapshot");
  if (binding.providerId !== providerId) {
    return reject("invalid-binding", "selected binding targets a different provider");
  }

  if (!Number.isFinite(nowMs) || attempt.lease.expiresAtMs <= nowMs) {
    return reject("lease-expired", "lease expired before dispatch");
  }

  const cont = input.continuation;
  if (!nonEmpty(cont?.scopeRef) ||
      ![cont.checkpointRef, cont.planRef].every(ref => ref === null || nonEmpty(ref)) ||
      ![cont.contextRefs, cont.evidenceRefs, cont.verifiedActionRefs, cont.pendingActionRefs, cont.uncertainActionRefs]
        .every(isDenseStringList)) {
    return reject("invalid-continuation", "continuation refs must be dense lists of non-empty strings");
  }

  if (authorization === null || !nonEmpty(authorization.ref)) {
    return reject("authorization-missing", "no live authorization decision supplied");
  }
  if (!isDenseStringList(authorization.allowedContextRefs) ||
      !isDenseStringList(authorization.allowedActionRefs ?? []) ||
      !Number.isFinite(authorization.expiresAtMs)) {
    return reject("invalid-authorization", "authorization allowlists/expiry are malformed");
  }
  if (authorization.state !== "granted") {
    return reject("authorization-denied", `authorization is ${authorization.state}`);
  }
  if (authorization.runId !== snapshot.runId || authorization.stageId !== snapshot.stageId ||
      authorization.snapshotId !== snapshot.id || authorization.agentInstanceId !== agent.instanceId ||
      authorization.bindingId !== binding.id || authorization.scopeRef !== def.scopeRef ||
      input.continuation.scopeRef !== def.scopeRef) {
    return reject("authorization-mismatch", "authorization does not cover this run/stage/agent/binding/scope");
  }
  if (!(authorization.expiresAtMs > nowMs)) {
    return reject("authorization-expired", "authorization expired before dispatch");
  }
  const allowedActions = new Set(authorization.allowedActionRefs ?? []);
  if (!allIn(actionRefs(input.continuation), allowedActions)) {
    return reject("action-ref-unauthorized", "an action-state ref is not authorized; it cannot be hidden safely");
  }

  // Unknown is not a positive fact: conservative policy requires known observations.
  if (health === null) return reject("availability-unknown", "no health observation for the selected binding");
  if (health.bindingId !== binding.id) return reject("invalid-health", "health belongs to another binding");
  if (health.availability.state === "unknown") {
    return reject("availability-unknown", "availability of the selected binding is unknown");
  }
  if (health.availability.value !== "available") {
    return reject("provider-unavailable", `binding is ${health.availability.value}`);
  }
  if (health.concurrencyCapacity.state === "known" && health.concurrencyCapacity.value <= 0) {
    return reject("provider-unavailable", "no concurrency capacity observed");
  }
  for (const capability of def.requiredCapabilities as readonly Capability[]) {
    const observed = health.capabilities[capability];
    if (!observed || observed.state === "unknown") {
      return reject("capability-unknown", `capability ${capability} is unknown`);
    }
    if (observed.value !== "supported") {
      return reject("capability-unavailable", `capability ${capability} is unsupported`);
    }
  }

  if (attempts.allocated > attempts.maximum) {
    return reject("budget-exhausted", "attempt allowance exceeded");
  }
  if (health.remainingQuota.state === "known" && health.remainingQuota.value.amount <= 0) {
    return reject("budget-exhausted", "provider quota observed as exhausted");
  }
  if (!nonEmpty(limits.usage.unit)) return reject("budget-unknown", "usage unit is not defined");
  for (const [name, limit] of [["wall-time", limits.wallTimeMs], ["usage", limits.usage.limit]] as const) {
    const state = limitState(limit);
    if (state === "exhausted") return reject("budget-exhausted", `${name} allowance exhausted`);
    if (state !== "ok") return reject("budget-unknown", `${name} allowance is ${state}`);
  }

  const allowed = new Set(authorization.allowedContextRefs);
  const withheld: string[] = [];
  const keep = (ref: string | null): string | null => {
    if (ref === null) return null;
    if (allowed.has(ref)) return ref;
    withheld.push(ref);
    return null;
  };
  const keepAll = (refs: readonly string[]): string[] => refs.flatMap(ref => {
    const kept = keep(ref);
    return kept === null ? [] : [kept];
  });
  const c = input.continuation;
  const continuation: ContinuationPacket = {
    scopeRef: c.scopeRef,
    checkpointRef: keep(c.checkpointRef),
    planRef: keep(c.planRef),
    contextRefs: keepAll(c.contextRefs),
    evidenceRefs: keepAll(c.evidenceRefs),
    // Already checked against allowedActionRefs above: passed through unchanged.
    verifiedActionRefs: [...c.verifiedActionRefs],
    pendingActionRefs: [...c.pendingActionRefs],
    uncertainActionRefs: [...c.uncertainActionRefs],
  };

  const request = deepFreeze(structuredClone({
    attempt,
    agent,
    binding,
    authorizationDecisionRef: authorization.ref,
    continuation,
    limits,
  })) as ProviderExecutionRequest;
  const prepared: PreparedDispatch = Object.freeze({ kind: "prepared", request, withheldRefs: Object.freeze(withheld) });
  issued.set(prepared, Object.freeze({ authorizationExpiresAtMs: authorization.expiresAtMs }));
  return prepared;
}

/** Validate, dispatch exactly once, and classify. Never retries or fails over. */
export async function dispatchAttempt(
  provider: ExecutionProvider,
  input: DispatchInput,
  control: ExecutionControl,
  options: DispatchOptions,
): Promise<DispatchOutcome> {
  if (typeof options?.clock !== "function") throw new Error("A clock is required to detect late results");
  const prepared = prepareDispatch(input, provider.providerId);
  if (prepared.kind === "rejected") return prepared;
  return executePrepared(provider, prepared, control, options.clock);
}

/**
 * Dispatch a request issued by `prepareDispatch` once and classify the result.
 * Preconditions (enforced):
 * - `prepared` was returned by `prepareDispatch` (not forged or copied) and
 *   has not been executed before: the capability is consumed synchronously,
 *   so a repeated or concurrent call throws and the provider is not called again;
 * - `provider` owns its binding;
 * - at the call boundary (`clock()` read right before `execute`) the lease and
 *   the prepared grant are still valid; otherwise it returns a rejection and
 *   the provider is not called.
 * Live revocation is the caller's job (the orchestrator revalidates first).
 */
export async function executePrepared(
  provider: ExecutionProvider,
  prepared: PreparedDispatch,
  control: ExecutionControl,
  clock: () => number,
): Promise<DispatchOutcome> {
  const grant = issued.get(prepared);
  if (!grant) throw new Error("Prepared dispatch was not issued by prepareDispatch or was already used");
  const { request } = prepared;
  const attempt = request.attempt;
  if (provider.providerId !== request.binding.providerId) {
    // Caller error, detected before any dispatch: nothing was executed.
    throw new Error("Provider does not own the prepared binding");
  }
  issued.delete(prepared); // consume before any await: single use

  const boundaryMs = clock();
  if (!Number.isFinite(boundaryMs) || !(attempt.lease.expiresAtMs > boundaryMs)) {
    return reject("lease-expired", "lease expired at the call boundary");
  }
  if (!(grant.authorizationExpiresAtMs > boundaryMs)) {
    return reject("authorization-expired", "prepared authorization expired at the call boundary");
  }

  let raw: unknown;
  try {
    raw = await provider.execute(request, control);
  } catch {
    // Do not surface raw error text: it may contain provider output or secrets.
    return Object.freeze({ ...GUARANTEES, kind: "provider-error", attempt, classification: "indeterminate" });
  }

  let result: ExecutionResult;
  try {
    // Detach from the adapter first: getters/proxies/functions make clone fail → malformed.
    const detached = structuredClone(raw);
    const shapeProblem = malformed(detached, request);
    if (shapeProblem) {
      return Object.freeze({ ...GUARANTEES, kind: "discarded", attempt, classification: "malformed", detail: shapeProblem });
    }
    result = deepFreeze(detached as ExecutionResult);
  } catch {
    return Object.freeze({
      ...GUARANTEES, kind: "discarded", attempt, classification: "malformed", detail: "result could not be detached",
    });
  }
  const staleProblem = stale(result, request);
  if (staleProblem) {
    return Object.freeze({ ...GUARANTEES, kind: "discarded", attempt, classification: "stale", detail: staleProblem });
  }
  const arrivedAtMs = clock();
  if (!Number.isFinite(arrivedAtMs) || !(attempt.lease.expiresAtMs > arrivedAtMs)) {
    return Object.freeze({
      ...GUARANTEES, kind: "discarded", attempt, classification: "stale",
      detail: "result arrived after lease expiry",
    });
  }
  return Object.freeze({ ...GUARANTEES, kind: "observed", attempt, classification: result.status, result });
}

const STATUSES = new Set(["returned", "failed", "cancelled", "indeterminate"]);
const FAILURE_KINDS = new Set(["limit", "transient", "credential", "policy", "quality", "budget", "unknown"]);
const EVIDENCE_KINDS = new Set(["stdout", "stderr", "structured-output", "artifact", "diff", "termination", "effect", "diagnostic"]);
const ORIGIN_KINDS = new Set(["synthetic", "observed"]);

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => !!value && typeof value === "object" && !Array.isArray(value);

function validOrigin(value: unknown): boolean {
  return isRec(value) && typeof value.kind === "string" && ORIGIN_KINDS.has(value.kind) &&
    nonEmpty(value.sourceRef) && safeCount(value.observedAtMs);
}

/** An observation is `unknown` or `known` with a valid origin and a value accepted by `valid`. */
function observation(value: unknown, valid: (v: unknown) => boolean): boolean {
  if (!isRec(value)) return false;
  if (value.state === "unknown") return !("value" in value);
  return value.state === "known" && validOrigin(value.origin) && "value" in value && valid(value.value);
}

const amountOf = (unitKey: string) => (v: unknown) => isRec(v) && nonNegative(v.amount) && nonEmpty(v[unitKey]);
const oneOf = (...values: string[]) => (v: unknown) => typeof v === "string" && values.includes(v);

const OBSERVATION_DOMAINS: readonly (readonly [string, (v: unknown) => boolean])[] = [
  ["effectiveModel", nonEmpty],
  ["providerVersion", nonEmpty],
  ["termination", oneOf("not-started", "stopped")],
  ["elapsedMs", safeCount],
  ["usage", amountOf("unit")],
  ["cost", amountOf("currency")],
];

/** Structural and domain trust check of a detached adapter result. Returns a problem or null. */
function malformed(raw: unknown, request: ProviderExecutionRequest): string | null {
  const attemptId = request.attempt.id;
  if (!isRec(raw)) return "result is not an object";
  const r = raw;
  if (typeof r.status !== "string" || !STATUSES.has(r.status)) return "unknown result status";
  if (!isRec(r.attempt) || !isRec(r.agent)) return "result lacks attempt/agent identity";
  if (!nonEmpty(r.providerId) || !nonEmpty(r.accountRef) || !nonEmpty(r.environmentRef)) {
    return "result lacks provider/account/environment refs";
  }
  for (const [key, valid] of OBSERVATION_DOMAINS) {
    if (!observation(r[key], valid)) return `result.${key} is not a valid observation`;
  }
  if (isRec(r.usage) && r.usage.state === "known" && (r.usage.value as Rec).unit !== request.limits.usage.unit) {
    return "result.usage is reported in another unit";
  }
  const needsFailure = r.status === "failed" || r.status === "indeterminate";
  const failure = r.failure;
  if (needsFailure && (!isRec(failure) || typeof failure.kind !== "string" || !FAILURE_KINDS.has(failure.kind) ||
      !nonEmpty(failure.code) || !isDenseStringList(failure.evidenceRefs) || !observation(failure.retryAfterMs, safeCount))) {
    return "failed/indeterminate result lacks a typed failure";
  }
  if (!needsFailure && failure !== undefined) return "non-failure result carries a failure";
  if (!Array.isArray(r.evidence) || !Array.isArray(r.effects)) return "evidence/effects are not lists";
  const evidenceIds = new Set<string>();
  for (const e of r.evidence) {
    if (!isRec(e) || !nonEmpty(e.id) || e.attemptId !== attemptId || typeof e.kind !== "string" ||
        !EVIDENCE_KINDS.has(e.kind) || !validOrigin(e.origin)) {
      return "evidence is not valid or not bound to this attempt";
    }
    if (evidenceIds.has(e.id)) return "duplicate evidence id";
    evidenceIds.add(e.id);
  }
  for (const effect of r.effects) {
    if (!isRec(effect) || !nonEmpty(effect.actionRef) ||
        !observation(effect.outcome, oneOf("verified", "not-performed")) ||
        !allIn(effect.evidenceRefs, evidenceIds)) {
      return "effect is not valid or references unknown evidence";
    }
    if (isRec(effect.outcome) && effect.outcome.state === "known" && (effect.evidenceRefs as string[]).length === 0) {
      return "known effect outcome without evidence";
    }
  }
  if (needsFailure && !allIn((failure as Rec).evidenceRefs, evidenceIds)) {
    return "failure references unknown evidence";
  }
  return null;
}

/** The result must echo exactly the dispatched attempt, lease, agent and binding. */
function stale(result: ExecutionResult, request: ProviderExecutionRequest): string | null {
  const a = result.attempt;
  const d = request.attempt;
  if (a.id !== d.id || a.runId !== d.runId || a.stageId !== d.stageId || a.snapshotId !== d.snapshotId ||
      a.bindingId !== d.bindingId || a.ordinal !== d.ordinal) {
    return "result belongs to another attempt";
  }
  if (!a.lease || a.lease.id !== d.lease.id || a.lease.fencingToken !== d.lease.fencingToken ||
      a.lease.expiresAtMs !== d.lease.expiresAtMs) {
    return "result carries another lease";
  }
  const g = result.agent;
  if (g.instanceId !== request.agent.instanceId || g.definitionId !== request.agent.definitionId ||
      g.definitionRevision !== request.agent.definitionRevision || g.role !== request.agent.role) {
    return "result belongs to another agent";
  }
  if (result.providerId !== request.binding.providerId || result.accountRef !== request.binding.account.id ||
      result.environmentRef !== request.binding.environmentRef) {
    return "result belongs to another binding";
  }
  return null;
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}
