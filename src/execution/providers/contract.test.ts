import assert from "node:assert/strict";
import { test } from "node:test";
import {
  captureExecutionSnapshot,
  unknown,
  type ExecutionSnapshot,
  type FailureKind,
  type ProviderBinding,
  type ProviderExecutionRequest,
  type ProviderHealth,
} from "./contract.ts";
import { MockProvider, type MockScenario } from "./mock-provider.ts";

function binding(providerId = "mock-a"): ProviderBinding {
  return {
    id: `${providerId}-binding`,
    providerId,
    account: { id: "opaque-account", quotaGroupRef: null },
    configuredModel: "configured-model",
    environmentRef: "environment-1",
    destinationRef: "fixture-destination",
    overrideRef: null,
    priority: 1,
  };
}

function request(providerId = "mock-a", ordinal = 1): ProviderExecutionRequest {
  const selected = binding(providerId);
  return {
    attempt: {
      id: `attempt-${ordinal}`,
      runId: "run-1",
      stageId: "stage-1",
      snapshotId: "snapshot-1",
      bindingId: selected.id,
      ordinal,
      lease: { id: `lease-${ordinal}`, fencingToken: `fence-${ordinal}`, expiresAtMs: 100 },
    },
    agent: { instanceId: "agent-1", definitionId: "developer", definitionRevision: "rev-1", role: "developer" },
    binding: selected,
    authorizationDecisionRef: "synthetic-grant-ref",
    continuation: {
      scopeRef: "fixture-scope",
      checkpointRef: null,
      planRef: null,
      contextRefs: ["context-1"],
      evidenceRefs: [],
      verifiedActionRefs: [],
      pendingActionRefs: ["action-1"],
      uncertainActionRefs: [],
    },
    limits: {
      attempts: { allocated: ordinal, maximum: 3 },
      wallTimeMs: { kind: "bounded", remaining: 100 },
      usage: { unit: "synthetic-unit", limit: { kind: "bounded", remaining: 10 } },
    },
  };
}

const scenario: MockScenario = {
  id: "fixture",
  observedAtMs: 42,
  status: "returned",
  effectiveModel: null,
  providerVersion: null,
  termination: null,
  elapsedMs: 2,
  usageAmount: null,
  evidence: [{ id: "output", kind: "stdout" }],
  effects: [],
};

function control(): { signal: AbortSignal } {
  return { signal: new AbortController().signal };
}

test("snapshot is a deep immutable copy of its configured agent, policy and bindings", () => {
  const configured = [binding()];
  const skills = ["skill-1"];
  const draft: ExecutionSnapshot = {
    id: "snapshot-1",
    runId: "run-1",
    stageId: "stage-1",
    projectRef: "fixture-project",
    agentInstanceId: "agent-1",
    definition: {
      id: "developer", role: "developer", revision: "rev-1", instructionRefs: ["instructions-1"],
      skillRefs: skills, mcpRefs: [], scopeRef: "fixture-scope", requiredCapabilities: ["write"],
    },
    eligibleBindings: configured,
    routingPolicyRevision: "policy-1",
  };
  const captured = captureExecutionSnapshot(draft);
  skills.push("new-skill");
  configured.push(binding("mock-b"));
  assert.deepEqual(captured.definition.skillRefs, ["skill-1"]);
  assert.deepEqual(captured.eligibleBindings.map(b => b.providerId), ["mock-a"]);
  assert.ok(Object.isFrozen(captured));
  assert.ok(Object.isFrozen(captured.eligibleBindings));
  assert.ok(Object.isFrozen(captured.eligibleBindings[0].account));
  assert.ok(Object.isFrozen(captured.definition.requiredCapabilities));
  assert.throws(() => captureExecutionSnapshot({ ...draft, eligibleBindings: [binding(), binding()] }), /Duplicate binding/);
});

test("configuration does not assert health, capabilities, capacity or independent quota", () => {
  const selected = binding();
  const health: ProviderHealth = {
    bindingId: selected.id,
    availability: unknown(),
    capabilities: {},
    remainingQuota: unknown(),
    quotaResetAtMs: unknown(),
    concurrencyCapacity: unknown(),
  };
  assert.equal(health.availability.state, "unknown");
  assert.equal(health.capabilities.write, undefined);
  assert.equal(health.remainingQuota.state, "unknown");
  assert.equal(health.concurrencyCapacity.state, "unknown");
  assert.equal(selected.account.quotaGroupRef, null);
});

test("returned fixture output does not imply model, usage, cost, termination or completed workflow", async () => {
  const adapter = new MockProvider("mock-a", scenario);
  const dispatch = request();
  const result = await adapter.execute(dispatch, control());
  assert.equal(result.status, "returned");
  assert.deepEqual(result.attempt, dispatch.attempt);
  assert.deepEqual(result.agent, dispatch.agent);
  assert.equal(result.effectiveModel.state, "unknown");
  assert.equal(result.providerVersion.state, "unknown");
  assert.equal(result.termination.state, "unknown");
  assert.equal(result.usage.state, "unknown");
  assert.equal(result.cost.state, "unknown");
  assert.equal(result.evidence[0].attemptId, dispatch.attempt.id);
  assert.equal(result.evidence[0].origin.kind, "synthetic");
  assert.equal(result.evidence[0].origin.observedAtMs, 42);
  assert.equal("completed" in result, false);
  assert.equal("authorizationDecisionRef" in result, false);
});

test("one mock cannot impersonate another or a real provider", async () => {
  const adapter = new MockProvider("mock-a", scenario);
  assert.throws(() => new MockProvider("codex", scenario), /synthetic provider ID/);
  await assert.rejects(adapter.execute(request("mock-b"), control()), /dispatch identity/);
  const dispatch = request();
  await assert.rejects(adapter.execute({ ...dispatch, authorizationDecisionRef: "" }, control()), /dispatch identity/);
  await assert.rejects(adapter.execute({
    ...dispatch, attempt: { ...dispatch.attempt, bindingId: "other-binding" },
  }, control()), /dispatch identity/);
});

test("two explicitly dispatched fixtures retain logical identity but have distinct leases and attempt IDs", async () => {
  const first = request();
  const second = request("mock-b", 2);
  const a = await new MockProvider("mock-a", scenario).execute(first, control());
  const b = await new MockProvider("mock-b", scenario).execute(second, control());
  assert.deepEqual(a.agent, b.agent);
  assert.equal(a.attempt.runId, b.attempt.runId);
  assert.equal(a.attempt.stageId, b.attempt.stageId);
  assert.equal(a.attempt.snapshotId, b.attempt.snapshotId);
  assert.notEqual(a.attempt.lease.id, b.attempt.lease.id);
  assert.notEqual(a.attempt.lease.fencingToken, b.attempt.lease.fencingToken);
  assert.notEqual(a.attempt.id, b.attempt.id);
  assert.notEqual(a.evidence[0].id, b.evidence[0].id);
  assert.equal(a.accountRef, b.accountRef); // fixtures need not imply independent credentials
});

test("typed failures preserve category with no fabricated retry hint", async () => {
  const kinds: FailureKind[] = ["limit", "transient", "credential", "quality", "policy", "budget", "unknown"];
  for (const failureKind of kinds) {
    const adapter = new MockProvider("mock-a", {
      ...scenario, status: "failed", failureKind, retryAfterMs: null,
    });
    const result = await adapter.execute(request(), control());
    assert.equal(result.status, "failed");
    assert.equal(result.failure.kind, failureKind);
    assert.equal(result.failure.retryAfterMs.state, "unknown");
    assert.deepEqual(result.failure.evidenceRefs, [result.evidence[0].id]);
    assert.equal("nextProvider" in result, false);
  }
});

test("unknown effect and unknown termination remain unknown after an indeterminate response", async () => {
  const adapter = new MockProvider("mock-a", {
    ...scenario, status: "indeterminate", failureKind: "unknown", retryAfterMs: null,
    effects: [{ actionRef: "action-1", outcome: null, evidenceIds: [] }],
  });
  const result = await adapter.execute(request(), control());
  assert.equal(result.status, "indeterminate");
  assert.equal(result.termination.state, "unknown");
  assert.deepEqual(result.effects[0].outcome, { state: "unknown" });
});

test("evidence references for known fixture effects are attempt-scoped; bad references are rejected", async () => {
  const effects = [{ actionRef: "action-1", outcome: "verified" as const, evidenceIds: ["output"] }];
  const adapter = new MockProvider("mock-a", { ...scenario, effects });
  const result = await adapter.execute(request(), control());
  assert.deepEqual(result.effects[0].evidenceRefs, [result.evidence[0].id]);
  assert.equal(result.effects[0].outcome.state, "known");
  if (result.effects[0].outcome.state === "known") {
    assert.equal(result.effects[0].outcome.origin.kind, "synthetic");
  }
  for (const evidenceIds of [[], ["missing"]]) {
    assert.throws(() => new MockProvider("mock-a", {
      ...scenario, effects: [{ ...effects[0], evidenceIds }],
    }), /evidence reference/);
  }
});

test("pre-abort or abort before synthetic observations returns cancellation rather than fixture outcome", async () => {
  for (const preAbort of [true, false]) {
    const controller = new AbortController();
    if (preAbort) controller.abort("do not leak arbitrary cancellation reason");
    const pending = new MockProvider("mock-a", scenario).execute(request(), { signal: controller.signal });
    if (!preAbort) controller.abort("do not leak arbitrary cancellation reason");
    const result = await pending;
    assert.equal(result.status, "cancelled");
    assert.deepEqual(result.evidence, []);
    assert.deepEqual(result.effects, []);
    assert.equal(result.termination.state, "known");
    if (result.termination.state === "known") {
      assert.equal(result.termination.value, "not-started");
      assert.equal(result.termination.origin.kind, "synthetic");
    }
    assert.ok(!JSON.stringify(result).includes("do not leak"));
  }
});

test("a cancellation fixture with uncertain termination is not converted to confirmed shutdown", async () => {
  const result = await new MockProvider("mock-a", { ...scenario, status: "cancelled" }).execute(request(), control());
  assert.equal(result.status, "cancelled");
  assert.equal(result.termination.state, "unknown");
});

test("exhausted shared allowance blocks fixture outcome; unknown is not fabricated zero", async () => {
  const dispatch = request();
  const adapter = new MockProvider("mock-a", scenario);
  const limits = dispatch.limits;
  for (const variant of [
    { ...limits, attempts: { allocated: 1, maximum: 0 } },
    { ...limits, wallTimeMs: { kind: "bounded", remaining: 0 } as const },
    { ...limits, usage: { unit: "synthetic-unit", limit: { kind: "bounded", remaining: 0 } as const } },
  ]) {
    const result = await adapter.execute({ ...dispatch, limits: variant }, control());
    assert.equal(result.status, "failed");
    assert.equal(result.failure.kind, "budget");
    assert.deepEqual(result.evidence, []);
  }
  const unknownLimits = {
    ...limits,
    wallTimeMs: { kind: "unknown" } as const,
    usage: { unit: "synthetic-unit", limit: { kind: "unknown" } as const },
  };
  const result = await adapter.execute({ ...dispatch, limits: unknownLimits }, control());
  assert.equal(result.status, "returned"); // fixture only; not an eligibility determination
  assert.equal(result.usage.state, "unknown");
});

test("observed over-budget fixture cannot report return, nor obscure explicit policy failure", async () => {
  const dispatch = request();
  const over = { ...scenario, elapsedMs: 101, usageAmount: 11 };
  const result = await new MockProvider("mock-a", over).execute(dispatch, control());
  assert.equal(result.status, "failed");
  assert.equal(result.failure.kind, "budget");
  assert.equal(result.termination.state, "unknown");
  const denied = await new MockProvider("mock-a", {
    ...over, status: "failed", failureKind: "policy", retryAfterMs: null,
  }).execute(dispatch, control());
  assert.equal(denied.status, "failed");
  assert.equal(denied.failure.kind, "policy");
});

test("repeated same fixture and dispatch are deterministic and results do not alias the dispatch", async () => {
  const adapter = new MockProvider("mock-a", scenario);
  const dispatch = request();
  const first = await adapter.execute(dispatch, control());
  const second = await adapter.execute(dispatch, control());
  assert.deepEqual(first, second);
  assert.notEqual(first.attempt, dispatch.attempt);
  assert.notEqual(first.attempt.lease, dispatch.attempt.lease);
  assert.notEqual(first.evidence, second.evidence);
});
