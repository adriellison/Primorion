import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_WORKFLOW } from "./definition.ts";
import { LangGraphEngine } from "./engine.ts";

test("LangGraph walks loops, starts anywhere, stops on request and refuses transitions outside the definition", async () => {
  const engine = new LangGraphEngine();
  const walk = async (start: string, path: (string | null)[]) => {
    const seen: string[] = [];
    await engine.walk(DEFAULT_WORKFLOW, start, async id => { seen.push(id); return path[seen.length - 1]!; });
    return seen.join(" ");
  };
  assert.equal(await walk("plano", ["implementar", "testes", "retry", "implementar", "testes", null]), "plano implementar testes retry implementar testes");
  assert.equal(await walk("aprovacao", ["concluir", null]), "aprovacao concluir");
  await assert.rejects(walk("plano", ["concluir"]), /not an edge/);
  await assert.rejects(walk("nada", []), /Unknown start/);
});
