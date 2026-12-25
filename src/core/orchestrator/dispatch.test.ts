import assert from "node:assert/strict";
import { test } from "node:test";
import {
  captureExecutionSnapshot,
  unknown,
  type ExecutionControl,
  type ExecutionProvider,
  type ExecutionResult,
  type ExecutionSnapshot,
  type ProviderBinding,
  type ProviderExecutionRequest,
  type ProviderHealth,
} from "../../execution/providers/contract.ts";
import { MockProvider, type MockScenario } from "../../execution/providers/mock-provider.ts";
import {
  REQUIRED_FOLLOW_UP,
  authorizationCovers,
  dispatchAttempt,
  executePrepared,
  prepareDispatch,
  type AuthorizationDecision,
  type DispatchInput,
  type DispatchOutcome,
} from "./dispatch.ts";

const NOW = 1_000;
const origin = { kind: "synthetic", sourceRef: "fixture-health", observedAtMs: NOW } as const;

function binding(providerId = "mock-a"): ProviderBinding {
  return {
    id: `${providerId}-binding`,
    providerId,
    account: { id: `${providerId}-account`, quotaGroupRef: null },
    configuredModel: "configured-model",
    environmentRef: "environment-1",
    destinationRef: "fixture-destination",
    overrideRef: null,
    priority: 1,
  };
}

function snapshot(): ExecutionSnapshot {
  return captureExecutionSnapshot({
    id: "snapshot-1",
    runId: "run-1",
    stageId: "stage-1",
    projectRef: "fixture-project",
    agentInstanceId: "agent-1",
    definition: {
      id: "developer", revision: "rev-1", role: "developer", instructionRefs: [], skillRefs: [], mcpRefs: [],
      scopeRef: "fixture-scope", requiredCapabilities: ["write", "context"],
    },
    routingPolicyRevision: "policy-1",
    eligibleBindings: [binding("mock-a"), binding("mock-b")],
  });
}

function health(bindingId = "mock-a-binding"): ProviderHealth {
  return {
    bindingId,
    availability: { state: "known", value: "available", origin },
    capabilities: {
      write: { state: "known", value: "supported", origin },
      context: { state: "known", value: "supported", origin },
    },
    remainingQuota: unknown(),
    quotaResetAtMs: unknown(),
    concurrencyCapacity: unknown(),
  };
}

function authorization(overrides: Partial<AuthorizationDecision> = {}): AuthorizationDecision {
  return {
    ref: "grant-1",
    state: "granted",
    runId: "run-1",
    stageId: "stage-1",
    snapshotId: "snapshot-1",
    agentInstanceId: "agent-1",
    bindingId: "mock-a-binding",
    scopeRef: "fixture-scope",
    allowedContextRefs: ["context-allowed", "checkpoint-1", "evidence-allowed"],
    allowedActionRefs: ["action-done", "action-next"],
    expiresAtMs: NOW + 500,
    ...overrides,
  };
}

function input(overrides: Partial<DispatchInput> = {}): DispatchInput {
  return {
    snapshot: snapshot(),
    attempt: {
      id: "attempt-1", runId: "run-1", stageId: "stage-1", snapshotId: "snapshot-1",
      bindingId: "mock-a-binding", ordinal: 1,
      lease: { id: "lease-1", fencingToken: "fence-1", expiresAtMs: NOW + 100 },
    },
    agent: { instanceId: "agent-1", definitionId: "developer", definitionRevision: "rev-1", role: "developer" },
    selectedBindingId: "mock-a-binding",
    authorization: authorization(),
    health: health(),
    continuation: {
      scopeRef: "fixture-scope",
      checkpointRef: "checkpoint-1",
      planRef: "plan-secret",
      contextRefs: ["context-allowed", "context-forbidden"],
      evidenceRefs: ["evidence-allowed", "evidence-forbidden"],
      verifiedActionRefs: ["action-done"],
      pendingActionRefs: ["action-next"],
      uncertainActionRefs: [],
    },
    limits: {
      attempts: { allocated: 1, maximum: 3 },
      wallTimeMs: { kind: "bounded", remaining: 100 },
      usage: { unit: "synthetic-unit", limit: { kind: "bounded", remaining: 10 } },
    },
    nowMs: NOW,
    ...overrides,
  };
}

const returned: MockScenario = {
  id: "fixture", observedAtMs: NOW, status: "returned", effectiveModel: null, providerVersion: null,
  termination: null, elapsedMs: 2, usageAmount: 1,
  evidence: [{ id: "output", kind: "stdout" }],
  effects: [{ actionRef: "action-next", outcome: null, evidenceIds: [] }],
};

/** Wraps a provider and records every request it receives. */
class Spy implements ExecutionProvider {
  readonly requests: ProviderExecutionRequest[] = [];
  readonly providerId: string;
  private readonly inner: ExecutionProvider;
  constructor(inner: ExecutionProvider) { this.inner = inner; this.providerId = inner.providerId; }
  execute(request: ProviderExecutionRequest, control: ExecutionControl): Promise<ExecutionResult> {
    this.requests.push(request);
    return this.inner.execute(request, control);
  }
}

/** Fake that returns a mutated copy of a valid mock result. */
function tampering(mutate: (result: Record<string, unknown>) => unknown): ExecutionProvider {
  const mock = new MockProvider("mock-a", returned);
  return {
    providerId: "mock-a",
    async execute(request, control) {
      const result = structuredClone(await mock.execute(request, control)) as Record<string, unknown>;
      return mutate(result) as ExecutionResult;
    },
  };
}

const control = (): ExecutionControl => ({ signal: new AbortController().signal });
const opts = { clock: () => NOW };

function assertNoCompletion(outcome: DispatchOutcome): void {
  assert.notEqual(outcome.kind, "rejected");
  if (outcome.kind === "rejected") return;
  assert.equal(outcome.completesActivity, false);
  assert.equal(outcome.approvesReview, false);
  assert.equal(outcome.authorizesFailover, false);
  assert.equal(outcome.effects, "reported-only");
  assert.deepEqual([...outcome.requires], [...REQUIRED_FOLLOW_UP]);
}

test("synthetic success: only authorized context leaves the core and identity is preserved", async () => {
  const spy = new Spy(new MockProvider("mock-a", returned));
  const outcome = await dispatchAttempt(spy, input(), control(), opts);

  assert.equal(spy.requests.length, 1);
  const sent = spy.requests[0];
  assert.equal(sent.authorizationDecisionRef, "grant-1");
  assert.equal(sent.binding.id, "mock-a-binding");
  assert.deepEqual(sent.continuation.contextRefs, ["context-allowed"]);
  assert.deepEqual(sent.continuation.evidenceRefs, ["evidence-allowed"]);
  assert.equal(sent.continuation.checkpointRef, "checkpoint-1");
  assert.equal(sent.continuation.planRef, null);
  assert.deepEqual(sent.continuation.verifiedActionRefs, ["action-done"]);
  assert.ok(Object.isFrozen(sent) && Object.isFrozen(sent.continuation.contextRefs));

  assert.equal(outcome.kind, "observed");
  if (outcome.kind !== "observed") return;
  assert.equal(outcome.classification, "returned");
  assert.deepEqual(outcome.result.attempt, input().attempt);
  assert.deepEqual(outcome.attempt.lease, { id: "lease-1", fencingToken: "fence-1", expiresAtMs: NOW + 100 });
  assert.equal(outcome.result.evidence[0].origin.kind, "synthetic");
  assert.equal(outcome.result.effects[0].outcome.state, "unknown");
  assertNoCompletion(outcome);
});

test("prepareDispatch reports withheld refs and does not mutate the caller's packet", () => {
  const original = input();
  const prepared = prepareDispatch(original, "mock-a");
  assert.equal(prepared.kind, "prepared");
  if (prepared.kind !== "prepared") return;
  assert.deepEqual([...prepared.withheldRefs].sort(), ["context-forbidden", "evidence-forbidden", "plan-secret"]);
  assert.deepEqual(original.continuation.contextRefs, ["context-allowed", "context-forbidden"]);
});

const rejections: [string, () => DispatchInput, string][] = [
  ["uncaptured snapshot", () => input({ snapshot: structuredClone(snapshot()) }), "invalid-snapshot"],
  ["agent revision mismatch", () => input({ agent: { ...input().agent, definitionRevision: "rev-2" } }), "invalid-identity"],
  ["attempt for another snapshot", () => input({ attempt: { ...input().attempt, snapshotId: "snapshot-0" } }), "invalid-attempt"],
  ["attempt binding differs from selection", () => input({ attempt: { ...input().attempt, bindingId: "mock-b-binding" } }), "invalid-attempt"],
  ["ordinal not the allocated attempt", () => input({ attempt: { ...input().attempt, ordinal: 2 } }), "invalid-attempt"],
  ["lease without fencing token", () => input({ attempt: { ...input().attempt, lease: { id: "lease-1", fencingToken: "", expiresAtMs: NOW + 100 } } }), "invalid-attempt"],
  ["binding outside snapshot", () => {
    const base = input();
    return { ...base, selectedBindingId: "mock-z-binding", attempt: { ...base.attempt, bindingId: "mock-z-binding" } };
  }, "invalid-binding"],
  ["binding for another provider", () => {
    const base = input();
    return { ...base, selectedBindingId: "mock-b-binding", attempt: { ...base.attempt, bindingId: "mock-b-binding" },
      authorization: authorization({ bindingId: "mock-b-binding" }), health: health("mock-b-binding") };
  }, "invalid-binding"],
  ["lease already expired", () => input({ attempt: { ...input().attempt, lease: { id: "lease-1", fencingToken: "fence-1", expiresAtMs: NOW } } }), "lease-expired"],
  ["authorization absent", () => input({ authorization: null }), "authorization-missing"],
  ["authorization reference only (empty ref)", () => input({ authorization: authorization({ ref: "" }) }), "authorization-missing"],
  ["authorization denied", () => input({ authorization: authorization({ state: "denied" }) }), "authorization-denied"],
  ["authorization revoked", () => input({ authorization: authorization({ state: "revoked" }) }), "authorization-denied"],
  ["authorization for another binding", () => input({ authorization: authorization({ bindingId: "mock-b-binding" }) }), "authorization-mismatch"],
  ["authorization for another scope", () => input({ authorization: authorization({ scopeRef: "other-scope" }) }), "authorization-mismatch"],
  ["authorization expired", () => input({ authorization: authorization({ expiresAtMs: NOW }) }), "authorization-expired"],
  ["no health observation", () => input({ health: null }), "availability-unknown"],
  ["health for another binding", () => input({ health: health("mock-b-binding") }), "invalid-health"],
  ["availability unknown", () => input({ health: { ...health(), availability: unknown() } }), "availability-unknown"],
  ["binding in cooldown", () => input({ health: { ...health(), availability: { state: "known", value: "cooldown", origin } } }), "provider-unavailable"],
  ["no concurrency capacity", () => input({ health: { ...health(), concurrencyCapacity: { state: "known", value: 0, origin } } }), "provider-unavailable"],
  ["required capability unsupported", () => input({ health: { ...health(), capabilities: { ...health().capabilities, write: { state: "known", value: "unsupported", origin } } } }), "capability-unavailable"],
  ["required capability unknown", () => input({ health: { ...health(), capabilities: { write: health().capabilities.write } } }), "capability-unknown"],
  ["attempts beyond maximum", () => input({ attempt: { ...input().attempt, ordinal: 4 }, limits: { ...input().limits, attempts: { allocated: 4, maximum: 3 } } }), "budget-exhausted"],
  ["quota observed exhausted", () => input({ health: { ...health(), remainingQuota: { state: "known", value: { amount: 0, unit: "u" }, origin } } }), "budget-exhausted"],
  ["wall time exhausted", () => input({ limits: { ...input().limits, wallTimeMs: { kind: "bounded", remaining: 0 } } }), "budget-exhausted"],
  ["usage exhausted", () => input({ limits: { ...input().limits, usage: { unit: "synthetic-unit", limit: { kind: "bounded", remaining: 0 } } } }), "budget-exhausted"],
  ["usage allowance unknown", () => input({ limits: { ...input().limits, usage: { unit: "synthetic-unit", limit: { kind: "unknown" } } } }), "budget-unknown"],
];

for (const [name, build, reason] of rejections) {
  test(`rejects before dispatch: ${name}`, async () => {
    const spy = new Spy(new MockProvider("mock-a", returned));
    const outcome = await dispatchAttempt(spy, build(), control(), opts);
    assert.equal(outcome.kind, "rejected");
    if (outcome.kind === "rejected") assert.equal(outcome.reason, reason);
    assert.equal(spy.requests.length, 0, "provider must not be called");
  });
}

test("not-configured limits are allowed; unknown quota is not treated as zero", async () => {
  const base = input();
  const outcome = await dispatchAttempt(new MockProvider("mock-a", returned), {
    ...base,
    limits: { ...base.limits, wallTimeMs: { kind: "not-configured" } },
  }, control(), opts);
  assert.equal(outcome.kind, "observed");
});

test("failed, indeterminate and cancelled are distinct and never complete the activity", async () => {
  const failed = await dispatchAttempt(
    new MockProvider("mock-a", { ...returned, status: "failed", failureKind: "limit", retryAfterMs: 50 }),
    input(), control(), opts);
  const uncertain = await dispatchAttempt(
    new MockProvider("mock-a", { ...returned, status: "indeterminate", failureKind: "unknown", retryAfterMs: null }),
    input(), control(), opts);
  const aborted = new AbortController();
  aborted.abort();
  const cancelled = await dispatchAttempt(new MockProvider("mock-a", returned), input(), { signal: aborted.signal }, opts);

  const kinds = [failed, uncertain, cancelled].map(o => o.kind === "observed" ? o.classification : o.kind);
  assert.deepEqual(kinds, ["failed", "indeterminate", "cancelled"]);
  for (const outcome of [failed, uncertain, cancelled]) assertNoCompletion(outcome);
  if (failed.kind === "observed" && failed.result.status === "failed") {
    assert.equal(failed.result.failure.kind, "limit");
    assert.equal(failed.authorizesFailover, false);
  }
});

test("over-limit synthetic observation surfaces as a budget failure, not a clean return", async () => {
  const outcome = await dispatchAttempt(new MockProvider("mock-a", { ...returned, usageAmount: 99 }), input(), control(), opts);
  assert.equal(outcome.kind, "observed");
  if (outcome.kind === "observed" && outcome.result.status === "failed") {
    assert.equal(outcome.result.failure.kind, "budget");
  } else assert.fail("expected a budget failure");
});

test("stale results with another lease, attempt, agent or account are discarded", async () => {
  const cases: [string, (r: Record<string, any>) => unknown][] = [
    ["lease", r => { r.attempt.lease.fencingToken = "fence-0"; return r; }],
    ["attempt", r => { r.attempt.id = "attempt-0"; for (const e of r.evidence) e.attemptId = "attempt-0"; return r; }],
    ["agent", r => { r.agent.instanceId = "agent-2"; return r; }],
    ["account", r => { r.accountRef = "other-account"; return r; }],
  ];
  for (const [name, mutate] of cases) {
    const outcome = await dispatchAttempt(tampering(mutate), input(), control(), opts);
    assert.equal(outcome.kind, "discarded", name);
    if (outcome.kind === "discarded") {
      assert.equal(outcome.classification, name === "attempt" ? "malformed" : "stale", name);
      assertNoCompletion(outcome);
    }
  }
});

test("a result arriving after lease expiry is stale even if its identity matches", async () => {
  let now = NOW;
  const slow: ExecutionProvider = {
    providerId: "mock-a",
    async execute(req, ctl) { now = NOW + 100; return new MockProvider("mock-a", returned).execute(req, ctl); },
  };
  const outcome = await dispatchAttempt(slow, input(), control(), { clock: () => now });
  assert.equal(outcome.kind, "discarded");
  if (outcome.kind === "discarded") {
    assert.equal(outcome.classification, "stale");
    assert.match(outcome.detail, /after lease expiry/);
  }
});

test("malformed results are discarded rather than trusted", async () => {
  const cases: [string, (r: Record<string, any>) => unknown][] = [
    ["null", () => null],
    ["unknown status", r => ({ ...r, status: "completed" })],
    ["failure without typed failure", r => ({ ...r, status: "failed" })],
    ["return carrying failure", r => ({ ...r, failure: { kind: "limit", code: "X", retryAfterMs: unknown(), evidenceRefs: [] } })],
    ["observation not shaped", r => ({ ...r, termination: "stopped" })],
    ["effect with foreign evidence", r => ({ ...r, effects: [{ actionRef: "a", outcome: unknown(), evidenceRefs: ["elsewhere"] }] })],
  ];
  for (const [name, mutate] of cases) {
    const outcome = await dispatchAttempt(tampering(mutate), input(), control(), opts);
    assert.equal(outcome.kind, "discarded", name);
    if (outcome.kind === "discarded") assert.equal(outcome.classification, "malformed", name);
  }
});

test("a throwing provider yields an indeterminate outcome without leaking error text", async () => {
  const throwing: ExecutionProvider = {
    providerId: "mock-a",
    async execute() { throw new Error("secret-token-xyz"); },
  };
  const outcome = await dispatchAttempt(throwing, input(), control(), opts);
  assert.equal(outcome.kind, "provider-error");
  assert.doesNotMatch(JSON.stringify(outcome), /secret-token-xyz/);
  assertNoCompletion(outcome);
});

test("the provider cannot mutate the core's request or attempt identity", async () => {
  const mutating: ExecutionProvider = {
    providerId: "mock-a",
    async execute(request, control) {
      assert.throws(() => { (request.attempt.lease as { fencingToken: string }).fencingToken = "forged"; });
      return new MockProvider("mock-a", returned).execute(request, control);
    },
  };
  const outcome = await dispatchAttempt(mutating, input(), control(), opts);
  assert.equal(outcome.kind, "observed");
});

// --- Review AH-101 (changes_requested): additional negative coverage ---

for (const category of ["verifiedActionRefs", "pendingActionRefs", "uncertainActionRefs"] as const) {
  test(`rejects an unauthorized action ref in ${category} instead of hiding it`, async () => {
    const base = input();
    const spy = new Spy(new MockProvider("mock-a", returned));
    const outcome = await dispatchAttempt(spy, {
      ...base,
      continuation: { ...base.continuation, [category]: [...base.continuation[category], "action-forbidden"] },
    }, control(), opts);
    assert.equal(outcome.kind === "rejected" && outcome.reason, "action-ref-unauthorized");
    assert.equal(spy.requests.length, 0);
  });
}

test("a decision without an action allowlist authorizes no action refs", async () => {
  const { allowedActionRefs: _omit, ...legacy } = authorization();
  const outcome = await dispatchAttempt(new MockProvider("mock-a", returned),
    input({ authorization: legacy as AuthorizationDecision }), control(), opts);
  assert.equal(outcome.kind === "rejected" && outcome.reason, "action-ref-unauthorized");
});

const badOrigin = { kind: "synthetic", sourceRef: "", observedAtMs: 1 };
const invalidDomains: [string, (r: Record<string, any>) => unknown][] = [
  ["termination outside enum", r => ({ ...r, termination: { state: "known", value: "done", origin } })],
  ["negative elapsed", r => ({ ...r, elapsedMs: { state: "known", value: -1, origin } })],
  ["fractional elapsed", r => ({ ...r, elapsedMs: { state: "known", value: 1.5, origin } })],
  ["usage NaN", r => ({ ...r, usage: { state: "known", value: { amount: Number.NaN, unit: "synthetic-unit" }, origin } })],
  ["usage in another unit", r => ({ ...r, usage: { state: "known", value: { amount: 1, unit: "tokens" }, origin } })],
  ["cost without currency", r => ({ ...r, cost: { state: "known", value: { amount: 1 }, origin } })],
  ["model empty", r => ({ ...r, effectiveModel: { state: "known", value: "", origin } })],
  ["origin without source", r => ({ ...r, elapsedMs: { state: "known", value: 1, origin: badOrigin } })],
  ["origin with negative time", r => ({ ...r, elapsedMs: { state: "known", value: 1, origin: { ...origin, observedAtMs: -1 } } })],
  ["origin of unknown kind", r => ({ ...r, elapsedMs: { state: "known", value: 1, origin: { ...origin, kind: "trusted" } } })],
  ["unknown carrying a value", r => ({ ...r, termination: { state: "unknown", value: "stopped" } })],
  ["effect outcome outside enum", r => ({ ...r, effects: [{ actionRef: "action-next", outcome: { state: "known", value: "maybe", origin }, evidenceRefs: [r.evidence[0].id] }] })],
  ["known effect without evidence", r => ({ ...r, effects: [{ actionRef: "action-next", outcome: { state: "known", value: "verified", origin }, evidenceRefs: [] }] })],
  ["evidence kind outside enum", r => ({ ...r, evidence: [{ ...r.evidence[0], kind: "screenshot" }] })],
  ["evidence with invalid origin", r => ({ ...r, evidence: [{ ...r.evidence[0], origin: badOrigin }] })],
  ["duplicate evidence id", r => ({ ...r, evidence: [r.evidence[0], r.evidence[0]] })],
  ["negative retryAfter", r => ({ ...r, status: "failed", failure: { kind: "limit", code: "X", retryAfterMs: { state: "known", value: -5, origin }, evidenceRefs: [] } })],
  ["failure with unknown evidence", r => ({ ...r, status: "failed", failure: { kind: "limit", code: "X", retryAfterMs: unknown(), evidenceRefs: ["nope"] } })],
  ["missing account ref", r => ({ ...r, accountRef: "" })],
];

test("known observations with invalid type, domain or origin are malformed", async () => {
  for (const [name, mutate] of invalidDomains) {
    const outcome = await dispatchAttempt(tampering(mutate), input(), control(), opts);
    assert.equal(outcome.kind, "discarded", name);
    if (outcome.kind === "discarded") assert.equal(outcome.classification, "malformed", name);
  }
});

test("results that cannot be detached (functions, throwing getters) are malformed, not trusted", async () => {
  const withFunction = tampering(r => ({ ...r, extra: () => 1 }));
  const withGetter = tampering(r => Object.defineProperty({ ...r }, "status", {
    enumerable: true, get() { throw new Error("boom"); },
  }));
  for (const provider of [withFunction, withGetter]) {
    const outcome = await dispatchAttempt(provider, input(), control(), opts);
    assert.equal(outcome.kind === "discarded" && outcome.classification, "malformed");
  }
});

test("executePrepared refuses forged or copied prepared objects without calling the provider", async () => {
  const prepared = prepareDispatch(input(), "mock-a");
  assert.equal(prepared.kind, "prepared");
  if (prepared.kind !== "prepared") return;
  const spy = new Spy(new MockProvider("mock-a", returned));
  const forged = { ...prepared };
  await assert.rejects(executePrepared(spy, forged, control(), () => NOW), /not issued/);
  await assert.rejects(executePrepared(new Spy(new MockProvider("mock-b", returned)), prepared, control(), () => NOW), /does not own/);
  assert.equal(spy.requests.length, 0);
  const genuine = await executePrepared(spy, prepared, control(), () => NOW);
  assert.equal(genuine.kind, "observed");
});

test("dispatchAttempt requires an explicit clock", async () => {
  await assert.rejects(
    dispatchAttempt(new MockProvider("mock-a", returned), input(), control(), {} as never), /clock is required/);
});

// --- Second review AH-101: residual groups 1 and 3 ---

test("a prepared dispatch is single-use: repeated or concurrent execution calls the provider once", async () => {
  const sequential = prepareDispatch(input(), "mock-a");
  assert.equal(sequential.kind, "prepared");
  if (sequential.kind !== "prepared") return;
  const spy = new Spy(new MockProvider("mock-a", returned));
  assert.equal((await executePrepared(spy, sequential, control(), () => NOW)).kind, "observed");
  await assert.rejects(executePrepared(spy, sequential, control(), () => NOW), /already used/);
  assert.equal(spy.requests.length, 1);

  const concurrent = prepareDispatch(input(), "mock-a");
  if (concurrent.kind !== "prepared") return assert.fail("expected prepared");
  const other = new Spy(new MockProvider("mock-a", returned));
  const settled = await Promise.allSettled([
    executePrepared(other, concurrent, control(), () => NOW),
    executePrepared(other, concurrent, control(), () => NOW),
  ]);
  assert.deepEqual(settled.map(r => r.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(other.requests.length, 1);
});

test("dispatchAttempt revalidates the lease at the call boundary, not only input.nowMs", async () => {
  const spy = new Spy(new MockProvider("mock-a", returned));
  // input.nowMs (NOW) says valid, but the clock at the boundary is past the lease.
  const outcome = await dispatchAttempt(spy, input(), control(), { clock: () => NOW + 100 });
  assert.equal(outcome.kind === "rejected" && outcome.reason, "lease-expired");
  assert.equal(spy.requests.length, 0);
});

test("the prepared grant is rechecked at the call boundary", async () => {
  const base = input();
  const longLease = { ...base, attempt: { ...base.attempt, lease: { ...base.attempt.lease, expiresAtMs: NOW + 10_000 } } };
  const spy = new Spy(new MockProvider("mock-a", returned));
  const outcome = await dispatchAttempt(spy, longLease, control(), { clock: () => NOW + 500 });
  assert.equal(outcome.kind === "rejected" && outcome.reason, "authorization-expired");
  assert.equal(spy.requests.length, 0);
});

test("a non-finite clock at the boundary prevents the call", async () => {
  const spy = new Spy(new MockProvider("mock-a", returned));
  const outcome = await dispatchAttempt(spy, input(), control(), { clock: () => Number.NaN });
  assert.equal(outcome.kind === "rejected" && outcome.reason, "lease-expired");
  assert.equal(spy.requests.length, 0);
});

test("sparse evidence lists cannot stand in for real evidence", async () => {
  const cases: [string, (r: Record<string, any>) => unknown][] = [
    ["known effect with a hole as evidence", r => ({
      ...r, effects: [{ actionRef: "action-next", outcome: { state: "known", value: "verified", origin }, evidenceRefs: new Array(1) }],
    })],
    ["known effect with a hole after a real ref", r => {
      const refs = [r.evidence[0].id]; refs.length = 2;
      return { ...r, effects: [{ actionRef: "action-next", outcome: { state: "known", value: "verified", origin }, evidenceRefs: refs }] };
    }],
    ["failure evidence with a hole", r => ({
      ...r, status: "failed", failure: { kind: "limit", code: "X", retryAfterMs: unknown(), evidenceRefs: new Array(1) },
    })],
    ["evidence list with a hole", r => { const ev = [...r.evidence]; ev.length = 2; return { ...r, evidence: ev }; }],
  ];
  for (const [name, mutate] of cases) {
    const outcome = await dispatchAttempt(tampering(mutate), input(), control(), opts);
    assert.equal(outcome.kind === "discarded" && outcome.classification, "malformed", name);
  }
});

test("sparse continuation lists or allowlists are rejected before dispatch", async () => {
  const base = input();
  const sparse = (): string[] => new Array(1);
  const cases: [string, DispatchInput, string][] = [
    ["context", { ...base, continuation: { ...base.continuation, contextRefs: sparse() } }, "invalid-continuation"],
    ["uncertain actions", { ...base, continuation: { ...base.continuation, uncertainActionRefs: sparse() } }, "invalid-continuation"],
    ["pending actions", { ...base, continuation: { ...base.continuation, pendingActionRefs: ["action-next", ...sparse()] } }, "invalid-continuation"],
    ["context allowlist", { ...base, authorization: authorization({ allowedContextRefs: sparse() }) }, "invalid-authorization"],
    ["action allowlist", { ...base, authorization: authorization({ allowedActionRefs: ["action-done", "action-next", ...sparse()] }) }, "invalid-authorization"],
  ];
  for (const [name, candidate, reason] of cases) {
    const spy = new Spy(new MockProvider("mock-a", returned));
    const outcome = await dispatchAttempt(spy, candidate, control(), opts);
    assert.equal(outcome.kind === "rejected" && outcome.reason, reason, name);
    assert.equal(spy.requests.length, 0, name);
  }
});

test("authorizationCovers refuses a decision for another ref even with identical fields", () => {
  const prepared = prepareDispatch(input(), "mock-a");
  if (prepared.kind !== "prepared") return assert.fail("expected prepared");
  assert.equal(authorizationCovers(authorization(), snapshot(), prepared.request, NOW), null);
  assert.equal(authorizationCovers(authorization({ ref: "grant-B" }), snapshot(), prepared.request, NOW), "authorization-mismatch");
  assert.equal(authorizationCovers(authorization({ allowedContextRefs: new Array(1) }), snapshot(), prepared.request, NOW), "invalid-authorization");
});
