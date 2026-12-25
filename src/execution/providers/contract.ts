/**
 * Provider-neutral execution port (ADR-PROVIDER-001).
 *
 * The core selects, authorizes, reserves, dispatches and reconciles attempts.
 * An adapter executes one dispatch. Its result is NOT a workflow completion,
 * an approval, a renewed lease or a decision to retry/fail over.
 */

export type Capability = "read" | "write" | "review" | "mcp" | "tools" | "context";
export type CapabilityState = "supported" | "unsupported";

/** References only: never credential material, tokens or session history. */
export type ProviderAccountRef = Readonly<{
  id: string;
  quotaGroupRef: string | null; // null means unknown, not an independent quota
}>;

/** A known observation is attributed and timestamped; unknown is not a positive fact. */
export type Origin = Readonly<{
  kind: "synthetic" | "observed";
  sourceRef: string;
  observedAtMs: number;
}>;
export type Observation<T> =
  | Readonly<{ state: "known"; value: T; origin: Origin }>
  | Readonly<{ state: "unknown" }>;

export type AgentDefinition = Readonly<{
  id: string;
  revision: string;
  role: string;
  instructionRefs: readonly string[];
  skillRefs: readonly string[];
  mcpRefs: readonly string[];
  scopeRef: string;
  requiredCapabilities: readonly Capability[];
}>;
export type LogicalAgentIdentity = Readonly<{
  instanceId: string;
  definitionId: string;
  definitionRevision: string;
  role: string;
}>;

/** Configured binding, not evidence of authentication, permission or capability. */
export type ProviderBinding = Readonly<{
  id: string;
  providerId: string;
  account: ProviderAccountRef;
  configuredModel: string | null;
  environmentRef: string;
  destinationRef: string;
  overrideRef: string | null;
  priority: number;
}>;
export type ProviderHealth = Readonly<{
  bindingId: string;
  availability: Observation<"available" | "unavailable" | "cooldown">;
  capabilities: Readonly<Partial<Record<Capability, Observation<CapabilityState>>>>;
  remainingQuota: Observation<Readonly<{ amount: number; unit: string }>>;
  quotaResetAtMs: Observation<number>;
  concurrencyCapacity: Observation<number>;
}>;

/** Immutable configuration; live revocations and health remain outside it. */
export type ExecutionSnapshot = Readonly<{
  id: string;
  runId: string;
  stageId: string;
  projectRef: string;
  agentInstanceId: string;
  definition: AgentDefinition;
  routingPolicyRevision: string;
  eligibleBindings: readonly ProviderBinding[];
}>;

/** The scheduler owns acquisition, fencing, expiration and retirement. */
export type AttemptIdentity = Readonly<{
  id: string;
  runId: string;
  stageId: string;
  snapshotId: string;
  bindingId: string;
  ordinal: number;
  lease: Readonly<{ id: string; fencingToken: string; expiresAtMs: number }>;
}>;

export type RemainingLimit =
  | Readonly<{ kind: "bounded"; remaining: number }>
  | Readonly<{ kind: "not-configured" }>
  | Readonly<{ kind: "unknown" }>;

/** Remaining shared allowance projected by core; a new attempt cannot reset it. */
export type AttemptLimits = Readonly<{
  attempts: Readonly<{ allocated: number; maximum: number }>;
  wallTimeMs: RemainingLimit;
  usage: Readonly<{ unit: string; limit: RemainingLimit }>;
}>;

/** Projected by core for the selected destination, not the provider's prior session. */
export type ContinuationPacket = Readonly<{
  scopeRef: string;
  checkpointRef: string | null;
  planRef: string | null;
  contextRefs: readonly string[];
  evidenceRefs: readonly string[];
  verifiedActionRefs: readonly string[];
  pendingActionRefs: readonly string[];
  uncertainActionRefs: readonly string[];
}>;

export type ProviderExecutionRequest = Readonly<{
  attempt: AttemptIdentity;
  agent: LogicalAgentIdentity;
  binding: ProviderBinding;
  /** Opaque reference to a core authorization decision; not self-authorizing. */
  authorizationDecisionRef: string;
  continuation: ContinuationPacket;
  limits: AttemptLimits;
}>;

/** Cancellation is a request; only observed termination can establish exclusion. */
export type ExecutionControl = Readonly<{ signal: AbortSignal }>;

export type EvidenceReference = Readonly<{
  id: string;
  kind: "stdout" | "stderr" | "structured-output" | "artifact" | "diff" | "termination" | "effect" | "diagnostic";
  attemptId: string;
  origin: Origin;
}>;

export type EffectObservation = Readonly<{
  actionRef: string;
  outcome: Observation<"verified" | "not-performed">;
  evidenceRefs: readonly string[];
}>;

export type FailureKind =
  | "limit"
  | "transient"
  | "credential"
  | "policy"
  | "quality"
  | "budget"
  | "unknown";

/** Normalized failure, not a recommendation to switch provider or retry. */
export type ExecutionFailure = Readonly<{
  kind: FailureKind;
  /** Stable, sanitized diagnostic code; do not expose raw error text or secrets. */
  code: string;
  retryAfterMs: Observation<number>;
  evidenceRefs: readonly string[];
}>;

type ResultObservations = Readonly<{
  attempt: AttemptIdentity;
  agent: LogicalAgentIdentity;
  providerId: string;
  accountRef: string;
  effectiveModel: Observation<string>;
  providerVersion: Observation<string>;
  environmentRef: string;
  /** No inference from a returned response, exit status, or abort request. */
  termination: Observation<"not-started" | "stopped">;
  elapsedMs: Observation<number>;
  usage: Observation<Readonly<{ amount: number; unit: string }>>;
  cost: Observation<Readonly<{ amount: number; currency: string }>>;
  evidence: readonly EvidenceReference[];
  /** Reported effects only: an empty list does not prove no effects occurred. */
  effects: readonly EffectObservation[];
}>;

export type ExecutionResult = ResultObservations & (
  | Readonly<{ status: "returned" }>
  | Readonly<{ status: "failed"; failure: ExecutionFailure }>
  | Readonly<{ status: "cancelled" }>
  | Readonly<{ status: "indeterminate"; failure: ExecutionFailure }>
);

export interface ExecutionProvider {
  readonly providerId: string;
  execute(request: ProviderExecutionRequest, control: ExecutionControl): Promise<ExecutionResult>;
}

/** Explicit immutable capture of trusted configuration, with no health data. */
export function captureExecutionSnapshot(snapshot: ExecutionSnapshot): ExecutionSnapshot {
  if (new Set(snapshot.eligibleBindings.map(binding => binding.id)).size !== snapshot.eligibleBindings.length) {
    throw new Error("Duplicate binding in execution snapshot");
  }
  return freezeClone(snapshot);
}

/** Deep-copy plain contract DTOs, so changes to callers cannot mutate a snapshot. */
function freezeClone<T>(value: T): T {
  const clone = structuredClone(value);
  const freeze = (item: unknown): void => {
    if (item !== null && typeof item === "object" && !Object.isFrozen(item)) {
      Object.freeze(item);
      for (const child of Object.values(item)) freeze(child);
    }
  };
  freeze(clone);
  return clone;
}

export function unknown<T>(): Observation<T> {
  return { state: "unknown" };
}
