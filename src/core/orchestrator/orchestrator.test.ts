import assert from "node:assert/strict";
import { test } from "node:test";
import {
  captureExecutionSnapshot,
  unknown,
  type ExecutionControl,
  type ExecutionProvider,
  type ExecutionResult,
  type ProviderExecutionRequest,
} from "../../execution/providers/contract.ts";
import { MockProvider, type MockScenario } from "../../execution/providers/mock-provider.ts";
import type { AuthorizationDecision } from "./dispatch.ts";
import {
  InMemorySyntheticStore,
  Orchestrator,
  type AttemptRequest,
  type AuthorizationSource,
  type StageGates,
} from "./orchestrator.ts";

const NOW = 1_000;
const origin = { kind: "synthetic", sourceRef: "fixture-health", observedAtMs: NOW } as const;

function snapshot() {
  return captureExecutionSnapshot({
    id: "snapshot-1", runId: "run-1", stageId: "stage-1", projectRef: "fixture-project", agentInstanceId: "agent-1",
    definition: {
      id: "developer", revision: "rev-1", role: "developer", instructionRefs: [], skillRefs: [], mcpRefs: [],
      scopeRef: "fixture-scope", requiredCapabilities: ["write"],
    },
    routingPolicyRevision: "policy-1",
    eligibleBindings: [{
      id: "mock-a-binding", providerId: "mock-a", account: { id: "mock-a-account", quotaGroupRef: null },
      configuredModel: null, environmentRef: "environment-1", destinationRef: "fixture-destination",
      overrideRef: null, priority: 1,
    }],
  });
}

const grant: AuthorizationDecision = {
  ref: "grant-1", state: "granted", runId: "run-1", stageId: "stage-1", snapshotId: "snapshot-1",
  agentInstanceId: "agent-1", bindingId: "mock-a-binding", scopeRef: "fixture-scope",
  allowedContextRefs: ["context-1"], allowedActionRefs: ["action-1", "action-done", "action-u"],
  expiresAtMs: NOW + 1_000,
};

/**
 * Mutable test double. `script` can change the live decision on the N-th read
 * (1 = prepare, 2 = revalidation after reservation, 3 = arrival).
 */
class Grants implements AuthorizationSource {
  decision: AuthorizationDecision | null = grant;
  /** When set, returned for ANY queried ref (a misbehaving source). */
  substitute: AuthorizationDecision | null = null;
  reads = 0;
  script: (read: number, self: Grants) => void = () => {};
  current(ref: string): AuthorizationDecision | null {
    this.reads += 1;
    this.script(this.reads, this);
    if (this.substitute) return this.substitute;
    return this.decision && this.decision.ref === ref ? this.decision : null;
  }
}

function request(attemptId = "attempt-1", ordinal = 1, continuation: Partial<AttemptRequest["continuation"]> = {}): AttemptRequest {
  return {
    snapshotId: "snapshot-1",
    attempt: {
      id: attemptId, runId: "run-1", stageId: "stage-1", snapshotId: "snapshot-1", bindingId: "mock-a-binding",
      ordinal, lease: { id: `lease-${attemptId}`, fencingToken: `fence-${attemptId}`, expiresAtMs: NOW + 100 },
    },
    agent: { instanceId: "agent-1", definitionId: "developer", definitionRevision: "rev-1", role: "developer" },
    selectedBindingId: "mock-a-binding",
    authorizationRef: "grant-1",
    health: {
      bindingId: "mock-a-binding",
      availability: { state: "known", value: "available", origin },
      capabilities: { write: { state: "known", value: "supported", origin } },
      remainingQuota: unknown(), quotaResetAtMs: unknown(), concurrencyCapacity: unknown(),
    },
    continuation: {
      scopeRef: "fixture-scope", checkpointRef: null, planRef: null, contextRefs: ["context-1"], evidenceRefs: [],
      verifiedActionRefs: [], pendingActionRefs: ["action-1"], uncertainActionRefs: [],
      ...continuation,
    },
    limits: {
      attempts: { allocated: ordinal, maximum: 3 },
      wallTimeMs: { kind: "bounded", remaining: 100 },
      usage: { unit: "synthetic-unit", limit: { kind: "bounded", remaining: 10 } },
    },
  };
}

/** Clean synthetic return: termination observed and every open action reconciled with evidence. */
const clean: MockScenario = {
  id: "fixture", observedAtMs: NOW, status: "returned", effectiveModel: null, providerVersion: null,
  termination: "stopped", elapsedMs: 2, usageAmount: 1,
  evidence: [{ id: "output", kind: "stdout" }, { id: "effect", kind: "effect" }],
  effects: [{ actionRef: "action-1", outcome: "verified", evidenceIds: ["effect"] }],
};

const control = (): ExecutionControl => ({ signal: new AbortController().signal });

function setup(clock: () => number = () => NOW) {
  const store = new InMemorySyntheticStore();
  store.putSnapshot(snapshot());
  const grants = new Grants();
  return { store, grants, orchestrator: new Orchestrator(store, grants, clock) };
}

class Counting implements ExecutionProvider {
  readonly providerId = "mock-a";
  calls = 0;
  sent: ProviderExecutionRequest[] = [];
  private readonly scenario: MockScenario;
  constructor(scenario: MockScenario = clean) { this.scenario = scenario; }
  execute(req: ProviderExecutionRequest, ctl: ExecutionControl): Promise<ExecutionResult> {
    this.calls += 1;
    this.sent.push(req);
    return new MockProvider("mock-a", this.scenario).execute(req, ctl);
  }
}

/** Provider that rewrites a valid mock result. */
function rewriting(mutate: (r: Record<string, any>) => unknown, scenario: MockScenario = clean): ExecutionProvider {
  return {
    providerId: "mock-a",
    async execute(req, ctl) {
      const result = structuredClone(await new MockProvider("mock-a", scenario).execute(req, ctl)) as Record<string, any>;
      return mutate(result) as ExecutionResult;
    },
  };
}

async function assertSecondWriterRefused(orchestrator: Orchestrator, label: string): Promise<void> {
  const next = await orchestrator.runAttempt(new Counting(), request("attempt-2", 2), control());
  assert.equal(next.kind === "rejected" && next.reason, "stage-held", label);
}

function blockedReason(report: Awaited<ReturnType<Orchestrator["runAttempt"]>>): string | null | false {
  return report.kind === "settled" && report.state === "blocked" && report.blockedReason;
}

// --- Happy path and lifecycle ---

test("clean synthetic return waits for validation and review; it never completes the stage", async () => {
  const { store, orchestrator } = setup();
  const report = await orchestrator.runAttempt(new MockProvider("mock-a", clean), request(), control());
  assert.equal(report.kind === "settled" && report.state, "awaiting-validation");
  assert.deepEqual(store.events("run-1").map(e => e.type), [
    "attempt.reserved", "attempt.dispatched", "result.observed", "attempt.awaiting-validation",
  ]);
  for (const event of store.events("run-1")) {
    assert.equal(event.origin.kind, "synthetic");
    assert.deepEqual(event.correlation, {
      runId: "run-1", stageId: "stage-1", attemptId: "attempt-1", leaseId: "lease-attempt-1",
    });
  }
  assert.ok(store.synthetic);
  await assertSecondWriterRefused(orchestrator, "awaiting-validation holds the stage");
});

// --- Finding 6: synthetic stage gates bound to attempt/snapshot/evidence ---

const gateOrigin = { kind: "synthetic", sourceRef: "fixture-gate", observedAtMs: NOW } as const;
const bound = { attemptId: "attempt-1", snapshotId: "snapshot-1", evidenceRefs: ["attempt-1:effect"], origin: gateOrigin };
function gates(overrides: Partial<{ [K in keyof StageGates]: unknown }> = {}): StageGates {
  return {
    reconciliation: { ...bound, state: "reconciled" },
    fencing: { ...bound, leaseId: "lease-attempt-1", fencingToken: "fence-attempt-1", state: "verified" },
    validation: { ...bound, outcome: "passed" },
    review: { ...bound, evidenceRefs: ["attempt-1:output"], reviewerInstanceId: "reviewer-1", decision: "approved" },
    ...overrides,
  } as StageGates;
}

test("stage acceptance refuses missing, stale, unbound or non-independent synthetic gates", async () => {
  const { orchestrator } = setup();
  await orchestrator.runAttempt(new MockProvider("mock-a", clean), request(), control());
  const g = gates();
  const cases: [string, StageGates][] = [
    ["reconciliation-missing", gates({ reconciliation: null })],
    ["fencing-missing", gates({ fencing: null })],
    ["validation-missing", gates({ validation: null })],
    ["review-missing", gates({ review: null })],
    ["reconciliation-origin-invalid", gates({ reconciliation: { ...g.reconciliation, origin: { ...gateOrigin, kind: "observed" } } })],
    ["validation-origin-invalid", gates({ validation: { ...g.validation, origin: { ...gateOrigin, sourceRef: "" } } })],
    ["validation-stale", gates({ validation: { ...g.validation, attemptId: "attempt-0" } })],
    ["review-stale", gates({ review: { ...g.review, snapshotId: "snapshot-0" } })],
    ["fencing-evidence-missing", gates({ fencing: { ...g.fencing, evidenceRefs: [] } })],
    ["validation-evidence-stale", gates({ validation: { ...g.validation, evidenceRefs: ["attempt-0:output"] } })],
    ["reconciliation-unreconciled", gates({ reconciliation: { ...g.reconciliation, state: "unreconciled" } })],
    ["fencing-stale", gates({ fencing: { ...g.fencing, fencingToken: "fence-old" } })],
    ["fencing-lost", gates({ fencing: { ...g.fencing, state: "lost" } })],
    ["validation-inconclusive", gates({ validation: { ...g.validation, outcome: "inconclusive" } })],
    ["validation-failed", gates({ validation: { ...g.validation, outcome: "failed" } })],
    ["review-identity-missing", gates({ review: { ...g.review, reviewerInstanceId: "" } })],
    ["review-not-independent", gates({ review: { ...g.review, reviewerInstanceId: "agent-1" } })],
    ["review-changes-requested", gates({ review: { ...g.review, decision: "changes-requested" } })],
  ];
  for (const [reason, candidate] of cases) {
    assert.deepEqual(orchestrator.requestStageAcceptance("attempt-1", candidate),
      { accepted: false, reason, synthetic: true }, reason);
  }
  assert.deepEqual(orchestrator.requestStageAcceptance("attempt-1", gates()),
    { accepted: true, reason: "synthetic-gates-satisfied", synthetic: true });
  assert.deepEqual(orchestrator.requestStageAcceptance("attempt-1", gates()),
    { accepted: false, reason: "invalid-transition-from-stage-accepted", synthetic: true });
});

test("stage acceptance is refused for blocked attempts and unknown attempts", async () => {
  const { orchestrator } = setup();
  await orchestrator.runAttempt(new MockProvider("mock-a", { ...clean, termination: null }), request(), control());
  assert.equal(orchestrator.requestStageAcceptance("attempt-1", gates()).reason, "invalid-transition-from-blocked");
  assert.equal(orchestrator.requestStageAcceptance("attempt-x", gates()).reason, "unknown-attempt");
});

// --- Finding 2/3: revalidation immediately before dispatch ---

test("revocation before preparation prevents the attempt and nothing is reserved", async () => {
  const { store, grants, orchestrator } = setup();
  grants.decision = { ...grant, state: "revoked" };
  const report = await orchestrator.runAttempt(new Counting(), request(), control());
  assert.equal(report.kind === "rejected" && report.reason, "authorization-denied");
  assert.equal(store.getAttempt("attempt-1"), null);
  assert.equal(store.events("run-1").length, 0);
});

test("changes between reservation and dispatch block with zero provider calls", async () => {
  const changes: [string, (self: Grants) => void, string][] = [
    ["revoked", s => { s.decision = { ...grant, state: "revoked" }; }, "revalidation-authorization-denied"],
    ["removed", s => { s.decision = null; }, "revalidation-authorization-missing"],
    ["expired", s => { s.decision = { ...grant, expiresAtMs: NOW }; }, "revalidation-authorization-expired"],
    ["scope changed under same ref", s => { s.decision = { ...grant, scopeRef: "other-scope" }; }, "revalidation-authorization-mismatch"],
    ["snapshot changed under same ref", s => { s.decision = { ...grant, snapshotId: "snapshot-2" }; }, "revalidation-authorization-mismatch"],
    ["action allowlist narrowed", s => { s.decision = { ...grant, allowedActionRefs: [] }; }, "revalidation-action-ref-unauthorized"],
  ];
  for (const [name, change, reason] of changes) {
    const { store, grants, orchestrator } = setup();
    grants.script = (read, self) => { if (read === 2) change(self); };
    const provider = new Counting();
    const report = await orchestrator.runAttempt(provider, request(), control());
    assert.equal(provider.calls, 0, name);
    assert.equal(blockedReason(report), reason, name);
    assert.equal(store.getAttempt("attempt-1")?.state, "blocked", name);
  }
});

test("context allowlist narrowed before dispatch rebuilds the packet from the live decision", async () => {
  const { grants, orchestrator } = setup();
  grants.script = (read, self) => { if (read === 2) self.decision = { ...grant, allowedContextRefs: [] }; };
  const provider = new Counting();
  const report = await orchestrator.runAttempt(provider, request(), control());
  assert.equal(provider.calls, 1);
  assert.deepEqual(provider.sent[0].continuation.contextRefs, []);
  assert.equal(report.kind === "settled" && report.state, "awaiting-validation");
});

test("lease expiring between reservation and dispatch prevents the call", async () => {
  let now = NOW;
  const { grants, orchestrator } = setup(() => now);
  grants.script = read => { if (read === 2) now = NOW + 100; };
  const provider = new Counting();
  const report = await orchestrator.runAttempt(provider, request(), control());
  assert.equal(provider.calls, 0);
  assert.equal(blockedReason(report), "revalidation-lease-expired");
});

// --- Finding 2: revalidation on arrival against the frozen request actually sent ---

test("revocation, narrowing or expiry during the attempt blocks acceptance", async () => {
  const changes: [string, (self: Grants) => void, string][] = [
    ["revoked", s => { s.decision = { ...grant, state: "revoked" }; }, "arrival-authorization-denied"],
    ["context narrowed", s => { s.decision = { ...grant, allowedContextRefs: [] }; }, "arrival-authorization-narrowed"],
    ["actions narrowed", s => { s.decision = { ...grant, allowedActionRefs: ["action-done"] }; }, "arrival-action-ref-unauthorized"],
    ["scope changed", s => { s.decision = { ...grant, scopeRef: "other-scope" }; }, "arrival-authorization-mismatch"],
  ];
  for (const [name, change, reason] of changes) {
    const { grants, orchestrator } = setup();
    grants.script = (read, self) => { if (read === 3) change(self); };
    const report = await orchestrator.runAttempt(new Counting(), request(), control());
    assert.equal(blockedReason(report), reason, name);
    // Restore a valid grant: the second writer must be refused by the stage, not by authorization.
    grants.script = () => {};
    grants.decision = grant;
    await assertSecondWriterRefused(orchestrator, name);
  }
});

test("mutating the caller's request after dispatch does not change what is revalidated", async () => {
  const { orchestrator } = setup();
  const original = request() as { -readonly [K in keyof AttemptRequest]: any };
  const provider: ExecutionProvider = {
    providerId: "mock-a",
    async execute(req, ctl) {
      original.attempt.lease.fencingToken = "forged";
      original.authorizationRef = "grant-other";
      original.continuation.contextRefs.push("context-secret");
      return new MockProvider("mock-a", clean).execute(req, ctl);
    },
  };
  const report = await orchestrator.runAttempt(provider, original as AttemptRequest, control());
  assert.equal(report.kind === "settled" && report.state, "awaiting-validation");
});

// --- Finding 4: malformed known observations never release the stage ---

test("invalid known observations block and keep the stage held", async () => {
  const cases: [string, (r: Record<string, any>) => unknown][] = [
    ["termination outside enum", r => ({ ...r, termination: { state: "known", value: "finished", origin } })],
    ["effect outcome outside enum", r => { r.effects[0].outcome.value = "done"; return r; }],
    ["origin without timestamp", r => { r.termination.origin = { kind: "synthetic", sourceRef: "x" }; return r; }],
    ["evidence of another attempt", r => { r.evidence[1].attemptId = "attempt-0"; return r; }],
    ["non-cloneable result", r => ({ ...r, hook: () => 1 })],
  ];
  for (const [name, mutate] of cases) {
    const { store, orchestrator } = setup();
    const report = await orchestrator.runAttempt(rewriting(mutate), request(), control());
    assert.equal(blockedReason(report), "result-malformed", name);
    assert.notEqual(store.getAttempt("attempt-1")?.state, "dispatched", name);
    await assertSecondWriterRefused(orchestrator, name);
  }
});

test("internal failure while processing a result blocks instead of leaving the attempt dispatched", async () => {
  const { store, grants, orchestrator } = setup();
  grants.script = read => { if (read === 3) throw new Error("authorization backend down"); };
  const report = await orchestrator.runAttempt(new Counting(), request(), control());
  assert.equal(blockedReason(report), "result-processing-failed");
  assert.equal(store.getAttempt("attempt-1")?.state, "blocked");
  await assertSecondWriterRefused(orchestrator, "processing failure");
});

// --- Finding 5: effects must be reconciled with explicit, attempt-bound evidence ---

test("absent, ambiguous or out-of-scope effects block and keep the stage held", async () => {
  const notPerformed = { actionRef: "action-1", outcome: "not-performed", evidenceIds: ["effect"] } as const;
  const cases: [string, ExecutionProvider, AttemptRequest, string][] = [
    ["empty effect list on return", new Counting({ ...clean, effects: [] }), request(), "effects-unreconciled"],
    ["empty effect list on failure",
      new Counting({ ...clean, status: "failed", failureKind: "transient", retryAfterMs: null, effects: [] }),
      request(), "effects-unreconciled"],
    ["cancel after stop without effects", new Counting({ ...clean, status: "cancelled", effects: [] }), request(), "effects-unreconciled"],
    ["uncertain action not reconciled", new Counting(), request("attempt-1", 1, { uncertainActionRefs: ["action-u"] }), "effects-unreconciled"],
    ["effect outcome unknown", new Counting({ ...clean, effects: [{ actionRef: "action-1", outcome: null, evidenceIds: [] }] }), request(), "effects-unknown"],
    ["duplicate effect for one action", new Counting({ ...clean, effects: [clean.effects[0], notPerformed] }), request(), "effects-ambiguous"],
    ["effect on verified action", new Counting({ ...clean, effects: [clean.effects[0], { ...notPerformed, actionRef: "action-done" }] }),
      request("attempt-1", 1, { verifiedActionRefs: ["action-done"] }), "verified-action-repeated"],
    ["effect on unscoped action", new Counting({ ...clean, effects: [clean.effects[0], { ...notPerformed, actionRef: "action-other" }] }),
      request(), "effect-unscoped"],
    ["termination unknown", new Counting({ ...clean, termination: null }), request(), "termination-unknown"],
    ["indeterminate", new Counting({ ...clean, status: "indeterminate", failureKind: "unknown", retryAfterMs: null }), request(), "result-indeterminate"],
    ["not-started yet reporting effects", rewriting(r => ({ ...r, termination: { ...r.termination, value: "not-started" } })),
      request(), "effects-contradict-not-started"],
    ["returned without starting", rewriting(r => ({ ...r, effects: [], termination: { ...r.termination, value: "not-started" } })),
      request(), "returned-without-start"],
  ];
  for (const [name, provider, req, reason] of cases) {
    const { orchestrator } = setup();
    const report = await orchestrator.runAttempt(provider, req, control());
    assert.equal(blockedReason(report), reason, name);
    await assertSecondWriterRefused(orchestrator, name);
  }
});

test("failure with every open action reconciled settles as failed, once, without failover", async () => {
  for (const kind of ["credential", "policy"] as const) {
    const { store, orchestrator } = setup();
    const provider = new Counting({
      ...clean, status: "failed", failureKind: kind, retryAfterMs: null,
      effects: [{ actionRef: "action-1", outcome: "not-performed", evidenceIds: ["effect"] }],
    });
    const report = await orchestrator.runAttempt(provider, request(), control());
    assert.equal(report.kind === "settled" && report.state, "failed");
    assert.equal(provider.calls, 1);
    assert.equal(store.events("run-1").filter(e => e.type === "attempt.dispatched").length, 1);
    if (report.kind === "settled" && report.outcome?.kind === "observed") {
      assert.equal(report.outcome.authorizesFailover, false);
    }
  }
});

test("cancellation observed before start settles as cancelled and releases the stage", async () => {
  const { orchestrator } = setup();
  const aborted = new AbortController();
  aborted.abort();
  const report = await orchestrator.runAttempt(new Counting(), request(), { signal: aborted.signal });
  assert.equal(report.kind === "settled" && report.state, "cancelled");
  const next = await orchestrator.runAttempt(new Counting(), request("attempt-2", 2), control());
  assert.equal(next.kind, "settled");
});

// --- Single writer, stale results, store invariants ---

test("a live attempt holds the stage: a second writer is refused until it settles", async () => {
  const { store, orchestrator } = setup();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const slow: ExecutionProvider = {
    providerId: "mock-a",
    async execute(req, ctl) { await gate; return new MockProvider("mock-a", clean).execute(req, ctl); },
  };
  const first = orchestrator.runAttempt(slow, request("attempt-1", 1), control());
  const second = await orchestrator.runAttempt(new Counting(), request("attempt-2", 2), control());
  assert.equal(second.kind === "rejected" && second.reason, "stage-held");
  release();
  assert.equal((await first).kind, "settled");
  assert.equal(store.getAttempt("attempt-2"), null);
  const duplicate = await orchestrator.runAttempt(new Counting(), request("attempt-1", 1), control());
  assert.equal(duplicate.kind === "rejected" && duplicate.reason, "duplicate-attempt");
});

test("a late result after lease expiry is stale and blocks", async () => {
  let now = NOW;
  const { orchestrator } = setup(() => now);
  const late: ExecutionProvider = {
    providerId: "mock-a",
    async execute(req, ctl) { now = NOW + 100; return new MockProvider("mock-a", clean).execute(req, ctl); },
  };
  assert.equal(blockedReason(await orchestrator.runAttempt(late, request(), control())), "result-stale");
});

test("result with mismatched lease identity is not accepted", async () => {
  const { orchestrator } = setup();
  const report = await orchestrator.runAttempt(
    rewriting(r => { r.attempt.lease.fencingToken = "fence-old"; return r; }), request(), control());
  assert.equal(blockedReason(report), "result-stale");
});

test("store rejects uncorrelated events, uncaptured snapshots and invalid transitions", () => {
  const store = new InMemorySyntheticStore();
  assert.throws(() => store.putSnapshot(structuredClone(snapshot())), /captured/);
  store.putSnapshot(snapshot());
  assert.throws(() => store.putSnapshot(snapshot()), /immutable/);
  assert.throws(() => store.appendEvent({
    type: "x", state: null, reason: null,
    correlation: { runId: "run-1", stageId: "", attemptId: "a", leaseId: "l" },
    origin: { kind: "synthetic", sourceRef: "t", observedAtMs: 0 },
  }), /Uncorrelated/);
  assert.equal(store.reserveAttempt({
    attempt: request().attempt, agentInstanceId: "agent-1", authorizationRef: "grant-1",
    state: "reserved", outcome: null, blockedReason: null,
  }), "reserved");
  assert.equal(store.transition("attempt-1", "reserved", "stage-accepted"), false);
  assert.equal(store.transition("attempt-1", "dispatched", "failed"), false);
  assert.equal(store.getAttempt("attempt-1")?.state, "reserved");
});

test("missing snapshot or non-plain request is rejected before authorization lookup", async () => {
  const store = new InMemorySyntheticStore();
  const grants = new Grants();
  const orchestrator = new Orchestrator(store, grants, () => NOW);
  const report = await orchestrator.runAttempt(new Counting(), request(), control());
  assert.equal(report.kind === "rejected" && report.reason, "snapshot-missing");
  const weird = { ...request(), hook: () => 1 } as unknown as AttemptRequest;
  const second = await orchestrator.runAttempt(new Counting(), weird, control());
  assert.equal(second.kind === "rejected" && second.reason, "invalid-request");
  assert.equal(grants.reads, 0);
});

// --- Second review AH-101: residual groups 1–4 ---

/** Store that lets a test run code while an event is being recorded (e.g. advance the clock). */
class HookStore extends InMemorySyntheticStore {
  onEvent: (type: string) => void = () => {};
  override appendEvent(event: Parameters<InMemorySyntheticStore["appendEvent"]>[0]) {
    this.onEvent(event.type);
    return super.appendEvent(event);
  }
}

test("group 1: time passing while recording the dispatch blocks at the call boundary, zero calls", async () => {
  for (const [label, advanceTo, reason] of [
    ["lease", NOW + 100, "boundary-lease-expired"],
  ] as const) {
    let now = NOW;
    const store = new HookStore();
    store.putSnapshot(snapshot());
    store.onEvent = type => { if (type === "attempt.dispatched") now = advanceTo; };
    const orchestrator = new Orchestrator(store, new Grants(), () => now);
    const provider = new Counting();
    const report = await orchestrator.runAttempt(provider, request(), control());
    assert.equal(provider.calls, 0, label);
    assert.equal(blockedReason(report), reason, label);
    assert.equal(store.getAttempt("attempt-1")?.state, "blocked", label);
    now = NOW;
    store.onEvent = () => {};
    await assertSecondWriterRefused(orchestrator, label);
  }
});

test("group 1: prepared grant expiring while recording the dispatch blocks, zero calls", async () => {
  let now = NOW;
  const store = new HookStore();
  store.putSnapshot(snapshot());
  const grants = new Grants();
  grants.decision = { ...grant, expiresAtMs: NOW + 50 };
  store.onEvent = type => { if (type === "attempt.dispatched") now = NOW + 50; };
  const orchestrator = new Orchestrator(store, grants, () => now);
  const provider = new Counting();
  const report = await orchestrator.runAttempt(provider, request(), control());
  assert.equal(provider.calls, 0);
  assert.equal(blockedReason(report), "boundary-authorization-expired");
  assert.notEqual(store.getAttempt("attempt-1")?.state, "dispatched");
});

test("group 2: time passing during the arrival lookup is observed (grant and lease)", async () => {
  const cases: [string, number, string][] = [
    ["past the lease", NOW + 100, "arrival-lease-expired"],
    ["past the grant", NOW + 1_000, "arrival-authorization-expired"],
  ];
  for (const [label, advanceTo, reason] of cases) {
    let now = NOW;
    const { grants, orchestrator } = setup(() => now);
    grants.script = read => { if (read === 3) now = advanceTo; };
    const report = await orchestrator.runAttempt(new Counting(), request(), control());
    assert.equal(blockedReason(report), reason, label);
    now = NOW;
    grants.script = () => {};
    await assertSecondWriterRefused(orchestrator, label);
  }
});

test("group 2: a decision for another ref never substitutes the requested one", async () => {
  const other = { ...grant, ref: "grant-B" };
  // First lookup: rejected, nothing reserved, provider not called.
  {
    const { store, grants, orchestrator } = setup();
    grants.substitute = other;
    const provider = new Counting();
    const report = await orchestrator.runAttempt(provider, request(), control());
    assert.equal(report.kind === "rejected" && report.reason, "authorization-mismatch");
    assert.equal(provider.calls, 0);
    assert.equal(store.getAttempt("attempt-1"), null);
  }
  // Second lookup (after reservation): blocked, provider not called.
  {
    const { grants, orchestrator } = setup();
    grants.script = (read, self) => { if (read === 2) self.substitute = other; };
    const provider = new Counting();
    const report = await orchestrator.runAttempt(provider, request(), control());
    assert.equal(provider.calls, 0);
    assert.equal(blockedReason(report), "revalidation-authorization-mismatch");
  }
  // Arrival lookup: blocked and the stage stays held.
  {
    const { grants, orchestrator } = setup();
    grants.script = (read, self) => { if (read === 3) self.substitute = other; };
    const report = await orchestrator.runAttempt(new Counting(), request(), control());
    assert.equal(blockedReason(report), "arrival-authorization-mismatch");
    grants.script = () => {};
    grants.substitute = null;
    await assertSecondWriterRefused(orchestrator, "arrival substitute");
  }
});

test("group 3: a known effect whose evidence list is sparse is malformed and keeps the stage held", async () => {
  const { orchestrator } = setup();
  const report = await orchestrator.runAttempt(rewriting(r => {
    r.effects[0].evidenceRefs = new Array(1);
    return r;
  }), request(), control());
  assert.equal(blockedReason(report), "result-malformed");
  await assertSecondWriterRefused(orchestrator, "sparse effect evidence");
});

test("group 3: each gate with a sparse evidence list is refused", async () => {
  const { orchestrator } = setup();
  await orchestrator.runAttempt(new MockProvider("mock-a", clean), request(), control());
  const g = gates();
  const holeOnly = (): string[] => new Array(1);
  const realThenHole = (): string[] => { const refs = ["attempt-1:effect"]; refs.length = 2; return refs; };
  for (const name of ["reconciliation", "fencing", "validation", "review"] as const) {
    for (const refs of [holeOnly(), realThenHole()]) {
      const candidate = gates({ [name]: { ...g[name], evidenceRefs: refs } });
      assert.deepEqual(orchestrator.requestStageAcceptance("attempt-1", candidate),
        { accepted: false, reason: `${name}-evidence-missing`, synthetic: true }, `${name} ${refs.length}`);
    }
  }
  assert.equal(orchestrator.requestStageAcceptance("attempt-1", gates()).accepted, true);
});

test("group 4: stopped with no open action cannot prove absence of effects", async () => {
  const noOpen = { pendingActionRefs: [], uncertainActionRefs: [] };
  const cases: [string, MockScenario][] = [
    ["returned", { ...clean, effects: [] }],
    ["failed", { ...clean, status: "failed", failureKind: "transient", retryAfterMs: null, effects: [] }],
    ["cancelled", { ...clean, status: "cancelled", effects: [] }],
  ];
  for (const [label, scenario] of cases) {
    const { orchestrator } = setup();
    const report = await orchestrator.runAttempt(new Counting(scenario), request("attempt-1", 1, noOpen), control());
    assert.equal(blockedReason(report), "effects-unproven", label);
    await assertSecondWriterRefused(orchestrator, label);
  }
});

test("group 4: not-started does not reconcile uncertain actions from earlier attempts", async () => {
  const { orchestrator } = setup();
  const aborted = new AbortController();
  aborted.abort();
  const report = await orchestrator.runAttempt(new Counting(),
    request("attempt-1", 1, { uncertainActionRefs: ["action-u"] }), { signal: aborted.signal });
  assert.equal(blockedReason(report), "uncertain-actions-unreconciled");
  await assertSecondWriterRefused(orchestrator, "not-started with uncertain");
});

test("group 4: explicitly proven uncertain action is still accepted (positive case preserved)", async () => {
  const { orchestrator } = setup();
  const scenario: MockScenario = {
    ...clean,
    effects: [
      { actionRef: "action-1", outcome: "verified", evidenceIds: ["effect"] },
      { actionRef: "action-u", outcome: "not-performed", evidenceIds: ["effect"] },
    ],
  };
  const report = await orchestrator.runAttempt(new Counting(scenario),
    request("attempt-1", 1, { uncertainActionRefs: ["action-u"] }), control());
  assert.equal(report.kind === "settled" && report.state, "awaiting-validation");
});
