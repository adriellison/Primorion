import type { AgentDefinition, ProviderBinding, ProviderHealth } from "../execution/providers/contract.ts";

export type FixtureProfiles = Readonly<{
  schemaVersion: 1;
  profiles: readonly Readonly<{
    definition: AgentDefinition;
    bindings: readonly ProviderBinding[];
  }>[];
  health: readonly ProviderHealth[];
}>;

// Candidate configuration only. Project/stage authorization belongs to the caller.
function binding(role: string, providerId: string, priority: number): ProviderBinding {
  return {
    id: role + "-" + providerId,
    providerId,
    account: { id: "account-" + providerId, quotaGroupRef: null },
    configuredModel: "model-" + providerId,
    environmentRef: "synthetic",
    destinationRef: providerId,
    overrideRef: null,
    priority,
  };
}

function health({ id }: ProviderBinding): ProviderHealth {
  return {
    bindingId: id,
    availability: { state: "unknown" },
    capabilities: {},
    remainingQuota: { state: "unknown" },
    quotaResetAtMs: { state: "unknown" },
    concurrencyCapacity: { state: "unknown" },
  };
}

/** Each call returns independent synthetic data, without credentials or live probes. */
export function createFixtureProfiles(): FixtureProfiles {
  const definitions: AgentDefinition[] = [
    {
      id: "developer", role: "developer", revision: "1",
      instructionRefs: ["fixture-implementation"], skillRefs: ["typescript"], mcpRefs: [],
      scopeRef: "fixture-development", requiredCapabilities: ["read", "write"],
    },
    {
      id: "reviewer", role: "reviewer", revision: "1",
      instructionRefs: ["fixture-review"], skillRefs: ["code-review"], mcpRefs: [],
      scopeRef: "fixture-read-only", requiredCapabilities: ["read", "review"],
    },
  ];
  const profiles = definitions.map(definition => ({
    definition,
    bindings: [binding(definition.role, "mock-a", 1), binding(definition.role, "mock-b", 2)],
  }));
  return {
    schemaVersion: 1,
    profiles,
    health: profiles.flatMap(profile => profile.bindings.map(health)),
  };
}
