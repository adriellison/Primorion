import type { EvidenceReference } from "../execution/providers/contract.ts";

/** Trusted synthetic correlation is separate from arbitrary, potentially sensitive data. */
export type FixtureCorrelation = Readonly<{
  runId: string;
  stageId: string;
  attemptId: string;
  evidenceId: string;
  observedAtMs: number;
}>;

export type FixtureRecord = Readonly<{
  kind: "event" | "diagnostic";
  payload: unknown;
}>;

// Never inspect, stringify or spread payload. Only fixture-generated IDs may leave.
export function redactFixtureRecord(correlation: FixtureCorrelation, record: FixtureRecord) {
  const { runId, stageId, attemptId, evidenceId, observedAtMs } = correlation;
  const { kind } = record;
  if (typeof runId !== "string" || !/^run-[1-9][0-9]{0,8}$/.test(runId) ||
      typeof stageId !== "string" || !/^stage-[1-9][0-9]{0,8}$/.test(stageId) ||
      typeof attemptId !== "string" || !/^attempt-[1-9][0-9]{0,8}$/.test(attemptId) ||
      typeof evidenceId !== "string" || !/^evidence-[1-9][0-9]{0,8}$/.test(evidenceId) ||
      !Number.isSafeInteger(observedAtMs) || observedAtMs < 0 ||
      (kind !== "event" && kind !== "diagnostic")) {
    throw new Error("Invalid synthetic telemetry metadata");
  }
  const evidence: EvidenceReference = {
    id: evidenceId,
    attemptId,
    kind: kind === "event" ? "structured-output" : "diagnostic",
    origin: { kind: "synthetic", sourceRef: "fixture-redaction", observedAtMs },
  };
  return { runId, stageId, kind, evidence, payload: "[REDACTED]" } as const;
}
