/** Deterministic fixture adapter. No subprocess, filesystem, network or credential access. */
import {
  unknown,
  type EffectObservation,
  type EvidenceReference,
  type ExecutionControl,
  type ExecutionFailure,
  type ExecutionProvider,
  type ExecutionResult,
  type FailureKind,
  type Observation,
  type Origin,
  type ProviderExecutionRequest,
  type RemainingLimit,
} from "./contract.ts";

export type MockScenario = Readonly<{
  id: string;
  observedAtMs: number;
  effectiveModel: string | null;
  providerVersion: string | null;
  termination: "not-started" | "stopped" | null;
  elapsedMs: number | null;
  usageAmount: number | null;
  evidence: readonly Readonly<{ id: string; kind: EvidenceReference["kind"] }>[];
  effects: readonly Readonly<{
    actionRef: string;
    outcome: "verified" | "not-performed" | null;
    evidenceIds: readonly string[];
  }>[];
}> & (
  | Readonly<{ status: "returned" | "cancelled" }>
  | Readonly<{ status: "failed" | "indeterminate"; failureKind: FailureKind; retryAfterMs: number | null }>
);

function safeNumber(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function knownOrUnknown<T>(value: T | null, origin: Origin): Observation<T> {
  return value === null ? unknown<T>() : { state: "known", value, origin };
}

function assertScenario(scenario: MockScenario): void {
  if (!scenario.id || !safeNumber(scenario.observedAtMs) ||
      [scenario.elapsedMs, scenario.usageAmount].some(value => value !== null && !safeNumber(value))) {
    throw new Error("Invalid mock scenario");
  }
  if ("retryAfterMs" in scenario && scenario.retryAfterMs !== null && !safeNumber(scenario.retryAfterMs)) {
    throw new Error("Invalid mock retry observation");
  }
  const evidenceIds = new Set(scenario.evidence.map(e => e.id));
  if (evidenceIds.size !== scenario.evidence.length ||
      scenario.effects.some(e => (e.outcome !== null && !e.evidenceIds.length) ||
        e.evidenceIds.some(id => !evidenceIds.has(id)))) {
    throw new Error("Invalid mock evidence reference");
  }
}

/** Sanity checks only. They do not validate destination permissions, lease liveness or eligibility. */
function assertDispatch(request: ProviderExecutionRequest, providerId: string): void {
  if (request.binding.providerId !== providerId || request.attempt.bindingId !== request.binding.id ||
      !request.authorizationDecisionRef || !request.attempt.lease.id || !request.attempt.lease.fencingToken) {
    throw new Error("Invalid mock dispatch identity");
  }
  const { attempts, wallTimeMs, usage } = request.limits;
  if (!safeNumber(attempts.allocated) || !safeNumber(attempts.maximum) ||
      !safeNumber(request.attempt.ordinal) || request.attempt.ordinal < 1 ||
      request.attempt.ordinal > attempts.allocated ||
      !usage.unit ||
      [wallTimeMs, usage.limit].some(limit => limit.kind === "bounded" && !safeNumber(limit.remaining))) {
    throw new Error("Invalid mock allowance");
  }
}

function exhausted(limit: RemainingLimit): boolean {
  return limit.kind === "bounded" && limit.remaining === 0;
}

export class MockProvider implements ExecutionProvider {
  readonly providerId: string;
  private readonly scenario: MockScenario;

  constructor(providerId: string, scenario: MockScenario) {
    // Deliberately cannot impersonate an actual CLI provider.
    if (!providerId.startsWith("mock-") || providerId.length <= 5) throw new Error("Expected synthetic provider ID");
    assertScenario(scenario);
    this.providerId = providerId;
    this.scenario = structuredClone(scenario);
  }

  async execute(request: ProviderExecutionRequest, control: ExecutionControl): Promise<ExecutionResult> {
    assertDispatch(request, this.providerId);
    // Echo the dispatch identity, never fabricate a new attempt or lease.
    const dispatch = structuredClone(request);
    const scenario = structuredClone(this.scenario);
    const origin: Origin = {
      kind: "synthetic",
      sourceRef: scenario.id,
      observedAtMs: scenario.observedAtMs,
    };
    const known = <T>(value: T): Observation<T> => knownOrUnknown(value, origin);
    const evidenceRef = (id: string) => `${dispatch.attempt.id}:${id}`;
    const base = {
      attempt: dispatch.attempt,
      agent: dispatch.agent,
      providerId: this.providerId,
      accountRef: dispatch.binding.account.id,
      environmentRef: dispatch.binding.environmentRef,
      // Configured model/installation is not measured model/version.
      effectiveModel: knownOrUnknown(scenario.effectiveModel, origin),
      providerVersion: knownOrUnknown(scenario.providerVersion, origin),
      cost: unknown<Readonly<{ amount: number; currency: string }>>(),
    };
    const failure = (
      kind: FailureKind, retryAfterMs: number | null, evidenceRefs: readonly string[],
    ): ExecutionFailure => ({
      kind,
      code: `MOCK_${kind.toUpperCase()}`,
      retryAfterMs: knownOrUnknown(retryAfterMs, origin),
      evidenceRefs,
    });

    // Deterministic asynchronous boundary before fixture effects. No real process exists.
    await Promise.resolve();
    const stoppedBeforeStart = {
      ...base,
      effectiveModel: unknown<string>(),
      providerVersion: unknown<string>(),
      termination: known<"not-started">("not-started"),
      elapsedMs: known(0),
      usage: known({ amount: 0, unit: dispatch.limits.usage.unit }),
      evidence: [],
      effects: [],
    };
    if (control.signal.aborted) {
      // Do not copy arbitrary AbortSignal.reason into results/evidence.
      return { ...stoppedBeforeStart, status: "cancelled" };
    }
    if (dispatch.limits.attempts.allocated > dispatch.limits.attempts.maximum ||
        exhausted(dispatch.limits.wallTimeMs) || exhausted(dispatch.limits.usage.limit)) {
      return { ...stoppedBeforeStart, status: "failed", failure: failure("budget", null, []) };
    }

    const evidence: EvidenceReference[] = scenario.evidence.map(item => ({
      id: evidenceRef(item.id),
      kind: item.kind,
      attemptId: dispatch.attempt.id,
      origin,
    }));
    const effects: EffectObservation[] = scenario.effects.map(item => ({
      actionRef: item.actionRef,
      outcome: knownOrUnknown(item.outcome, origin),
      evidenceRefs: item.evidenceIds.map(evidenceRef),
    }));
    const observations = {
      ...base,
      termination: knownOrUnknown(scenario.termination, origin),
      elapsedMs: knownOrUnknown(scenario.elapsedMs, origin),
      usage: knownOrUnknown(scenario.usageAmount === null ? null : {
        amount: scenario.usageAmount, unit: dispatch.limits.usage.unit,
      }, origin),
      evidence,
      effects,
    };
    // Preserve the reported failure category (e.g. policy/credential), not a
    // different diagnosis derived from usage or elapsed time.
    if (scenario.status === "failed" || scenario.status === "indeterminate") {
      return {
        ...observations,
        status: scenario.status,
        failure: failure(scenario.failureKind, scenario.retryAfterMs, evidence.map(e => e.id)),
      };
    }
    // No timers or live measurement. If a supplied synthetic observation exceeds
    // a configured allowance, preserve the report but never return a clean outcome.
    const overLimit = (value: number | null, limit: RemainingLimit) =>
      value !== null && limit.kind === "bounded" && value > limit.remaining;
    if (overLimit(scenario.elapsedMs, dispatch.limits.wallTimeMs) ||
        overLimit(scenario.usageAmount, dispatch.limits.usage.limit)) {
      return { ...observations, status: "failed", failure: failure("budget", null, evidence.map(e => e.id)) };
    }
    return { ...observations, status: scenario.status };
  }
}
