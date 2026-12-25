import assert from "node:assert/strict";
import { test } from "node:test";
import { redactFixtureRecord, type FixtureRecord } from "./redaction.ts";

const correlation = {
  runId: "run-1", stageId: "stage-2", attemptId: "attempt-3",
  evidenceId: "evidence-4", observedAtMs: 100,
};

for (const kind of ["event", "diagnostic"] as const) {
  test(kind + " discards raw data and preserves synthetic evidence correlation", () => {
    const secret = "FAKE-SECRET-FOR-TEST";
    const input = {
      kind, message: secret,
      payload: { headers: { authorization: secret }, errors: [new Error(secret)], [secret]: secret },
    };
    const output = redactFixtureRecord({ ...correlation, ...{ extra: secret } }, input);
    assert.ok(!JSON.stringify(output).includes(secret));
    assert.deepEqual(output, {
      runId: "run-1", stageId: "stage-2", kind, payload: "[REDACTED]",
      evidence: {
        id: "evidence-4", attemptId: "attempt-3",
        kind: kind === "event" ? "structured-output" : "diagnostic",
        origin: { kind: "synthetic", sourceRef: "fixture-redaction", observedAtMs: 100 },
      },
    });
    assert.equal(input.payload.headers.authorization, secret);
  });
}

test("invalid correlation and event kinds fail without echoing raw values", () => {
  const secret = "FAKE-SECRET-FOR-TEST";
  const event = { kind: "event", payload: secret } as const;
  const error = { message: "Invalid synthetic telemetry metadata" };
  for (const key of Object.keys(correlation)) {
    assert.throws(() => redactFixtureRecord({ ...correlation, [key]: secret }, event), error);
  }
  assert.throws(() => redactFixtureRecord(correlation, {
    kind: secret as FixtureRecord["kind"], payload: null,
  }), error);
});
