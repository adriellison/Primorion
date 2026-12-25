import assert from "node:assert/strict";
import { test } from "node:test";
import { createFixtureProfiles } from "./agents.ts";

test("versioned logical roles have two mock candidates each and no provider dependency", () => {
  const { schemaVersion, profiles } = createFixtureProfiles();
  assert.equal(schemaVersion, 1);
  assert.deepEqual(profiles.map(p => p.definition.role), ["developer", "reviewer"]);
  for (const { definition, bindings } of profiles) {
    assert.equal(definition.revision, "1");
    assert.doesNotMatch(JSON.stringify(definition), /mock-[ab]/);
    assert.deepEqual(bindings.map(b => [b.providerId, b.priority]), [["mock-a", 1], ["mock-b", 2]]);
    for (const b of bindings) {
      assert.deepEqual(b.account, { id: "account-" + b.providerId, quotaGroupRef: null });
    }
  }
  assert.deepEqual(profiles[1].definition.requiredCapabilities, ["read", "review"]);
});

test("distinct bindings share opaque accounts without implying availability or capability", () => {
  const { profiles, health } = createFixtureProfiles();
  const ids = profiles.flatMap(p => p.bindings.map(b => b.id));
  assert.equal(new Set(ids).size, 4);
  assert.deepEqual(health.map(h => h.bindingId), ids);
  assert.deepEqual(profiles[0].bindings[0].account, profiles[1].bindings[0].account);
  for (const h of health) {
    assert.equal(h.availability.state, "unknown");
    assert.deepEqual(h.capabilities, {});
    assert.equal(h.remainingQuota.state, "unknown");
    assert.equal(h.concurrencyCapacity.state, "unknown");
  }
});
