/** Synthetic scenarios for the operational simulation. No agent, process or network is involved. */
import { MockProvider, type MockScenario } from "../../execution/providers/mock-provider.ts";

export const SCENARIOS = {
  success: "Tudo passa",
  "tests-fail-once": "Testes falham uma vez e a correção resolve",
  "tests-fail-always": "Testes falham sempre, até o limite",
  "provider-limit": "Provedor atinge o limite e outro assume",
  "uncertain-effect": "Resultado incerto na implementação",
  "review-rejects": "Revisor reprova",
} as const;
export type Scenario = keyof typeof SCENARIOS;
export type TestTotals = Readonly<{ total: number; passed: number; failed: number; pending: number }>;

export type SimulatedStage = Readonly<{
  scenario: Scenario; kind: "agent" | "gate" | "review"; writes: boolean; visit: number; priorAttempts: number;
}>;

export function simulatedProvider(providerId: string, actionRef: string, stage: SimulatedStage, observedAtMs: number): MockProvider {
  const base = {
    id: `simulation-${stage.scenario}`, observedAtMs, effectiveModel: null, providerVersion: null, elapsedMs: 0, usageAmount: 1,
  };
  const first = stage.writes && stage.visit === 1 && stage.priorAttempts === 0;
  let scenario: MockScenario;
  if (stage.scenario === "provider-limit" && first) {
    scenario = { ...base, status: "failed", failureKind: "limit", retryAfterMs: null, termination: "not-started", usageAmount: 0, evidence: [{ id: "limite", kind: "diagnostic" }], effects: [] };
  } else if (stage.scenario === "uncertain-effect" && first) {
    scenario = { ...base, status: "indeterminate", failureKind: "unknown", retryAfterMs: null, termination: null, evidence: [{ id: "diagnostico", kind: "diagnostic" }], effects: [{ actionRef, outcome: null, evidenceIds: [] }] };
  } else {
    scenario = {
      ...base, status: "returned", termination: "stopped",
      evidence: [{ id: "resultado", kind: "structured-output" }, { id: "efeito", kind: stage.writes ? "diff" : "effect" }],
      effects: [{ actionRef, outcome: "verified", evidenceIds: ["efeito"] }],
    };
  }
  return new MockProvider(providerId, scenario);
}

export function simulatedTests(scenario: Scenario, visit: number): TestTotals {
  const failed = scenario === "tests-fail-always" || (scenario === "tests-fail-once" && visit === 1) ? 2 : 0;
  return { total: 12, passed: 12 - failed, failed, pending: 0 };
}
export const simulatedReviewApproves = (scenario: Scenario, visit: number): boolean => !(scenario === "review-rejects" && visit === 1);
