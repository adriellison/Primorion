import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_WORKFLOW, activeWorkflow, type Workflow, type WorkflowEdge, validateWorkflow } from "./definition.ts";

const agents = new Set(["planejamento", "engenharia", "qualidade", "revisao"]);
const problems = (workflow: Workflow) => validateWorkflow(workflow, agents).map(p => p.message).join(" ");
const edges = (map: (e: WorkflowEdge) => WorkflowEdge | null): Workflow =>
  ({ ...DEFAULT_WORKFLOW, edges: DEFAULT_WORKFLOW.edges.flatMap(e => { const n = map(e); return n ? [n] : []; }) });

test("the default workflow is valid", () => assert.deepEqual(validateWorkflow(DEFAULT_WORKFLOW, agents), []));

test("unsafe or broken graphs are refused", () => {
  assert.match(problems(edges(e => e.from === "testes" && e.on === "failure" ? null : e)), /saída para falha/);
  assert.match(problems(edges(e => e.from === "testes" && e.on === "success" ? { ...e, to: "concluir" } : e)), /não passa por a revisão|revisão independente/);
  assert.match(problems(edges(e => e.from === "implementar" ? { ...e, to: "revisao" } : e)), /gate de validação/);
  assert.match(problems(edges(e => e.from === "testes" && e.on === "failure" ? { ...e, to: "implementar" } : e)), /ciclo sem nó de retry/);
  assert.match(problems(edges(e => e.from === "plano" ? { ...e, to: "fantasma" } : e)), /nó inexistente/);
  assert.match(problems({ ...DEFAULT_WORKFLOW, start: "x" }), /inicial/);
  assert.match(problems({ ...DEFAULT_WORKFLOW, nodes: DEFAULT_WORKFLOW.nodes.map(n => n.id === "revisao" ? { ...n, agentId: "engenharia" } : n) }), /revisor não pode/);
  assert.match(problems({ ...DEFAULT_WORKFLOW, nodes: DEFAULT_WORKFLOW.nodes.map(n => n.id === "retry" ? { ...n, retries: 0 } : n) }), /entre 1 e 5/);
});

test("switched-off steps are bypassed and their leftovers disappear", () => {
  const off = (...ids: string[]) => ({ ...DEFAULT_WORKFLOW, nodes: DEFAULT_WORKFLOW.nodes.map(n => ids.includes(n.id) ? { ...n, off: true } : n) });
  const ids = (w: typeof DEFAULT_WORKFLOW) => w.nodes.map(n => n.id).sort().join();
  const go = (w: typeof DEFAULT_WORKFLOW, from: string, on: "success" | "failure" | "human") => w.edges.find(e => e.from === from && e.on === on)?.to;
  const agents = new Set(["planejamento", "engenharia", "qualidade", "revisao"]);
  for (const list of [["retry"], ["revisao"], ["testes"], ["plano"], ["aprovacao"], ["plano", "testes", "retry", "revisao", "aprovacao"]]) assert.deepEqual(validateWorkflow(off(...list), agents), []);
  assert.equal(go(activeWorkflow(off("retry")), "testes", "failure"), "pausar");
  assert.equal(go(activeWorkflow(off("revisao")), "testes", "success"), "aprovacao", "a person still decides");
  const noTests = activeWorkflow(off("testes"));
  assert.equal(go(noTests, "implementar", "success"), "revisao");
  assert.ok(!noTests.nodes.some(n => n.id === "retry"), "retry only made sense after a failed test");
  assert.equal(activeWorkflow(off("plano")).start, "implementar");
  assert.equal(ids(activeWorkflow(off("plano", "testes", "retry", "revisao", "aprovacao"))), "concluir,implementar");
  assert.ok(validateWorkflow(off("concluir"), agents).length && validateWorkflow(off("plano", "implementar"), agents).length);
  assert.equal(activeWorkflow(DEFAULT_WORKFLOW), DEFAULT_WORKFLOW);
});
