import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { decisionName, decisionResult } from "./decision-names.ts";

test("every decision the service records has a plain name", () => {
  const source = readFileSync(new URL("./run-service.ts", import.meta.url), "utf8");
  const kinds = [...source.matchAll(/this\.recordDecision\([^"`]*["`]([a-z]+)/g)].map(m => m[1]!);
  assert.ok(kinds.length >= 9);
  for (const kind of kinds) assert.notEqual(decisionName(kind), "Outra decisão", kind);
  assert.equal(decisionName("answers"), "Resposta à IA");
  assert.equal(decisionName("approval-auto"), "Aprovação (automática)");
  assert.equal(decisionResult("rejected"), " · recusada");
});
