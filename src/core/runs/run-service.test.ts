import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { DatabaseSync } from "node:sqlite";
import { Catalog } from "../../catalog/registry.ts";
import { Incidents } from "../../learning/incidents.ts";
import { openDatabase } from "../../persistence/database.ts";
import type { Scenario } from "./simulation.ts";
import { RunService } from "./run-service.ts";

function setup(db: DatabaseSync = openDatabase(":memory:")) {
  let now = 1_000;
  const clock = () => ++now;
  const catalog = new Catalog(db, clock);
  catalog.seed();
  const incidents = new Incidents(db, clock);
  const runs = new RunService(db, catalog, incidents, clock);
  const project = catalog.projects()[0] ?? catalog.saveProject(null, { name: "Fixture", description: "", rootPath: "", workflowId: "implementacao", team: catalog.list("agent").map(a => a.id) });
  const start = (scenario: Scenario, requireApproval = false) =>
    runs.create({ projectId: project.id, title: "T", objective: "O", criteria: "C", scenario, requireApproval });
  return { db, catalog, incidents, runs, project, start };
}
const visits = (runs: RunService, id: string) => runs.stages(id).map(s => `${s.nodeId}:${s.state}`);

test("success goes through every gate and finishes with evidence", async () => {
  const { runs, start } = setup();
  const run = await runs.advance(start("success").id, true);
  assert.equal(run.state, "COMPLETED");
  assert.deepEqual(visits(runs, run.id), ["plano:SUCCEEDED", "implementar:SUCCEEDED", "testes:SUCCEEDED", "revisao:SUCCEEDED"]);
  const detail = runs.detail(run.id);
  assert.ok(detail.attempts.every(a => a.state === "stage-accepted" && a.evidence.length === 2));
  assert.notEqual(detail.stages[1]!.provider, detail.stages[3]!.provider, "reviewer uses another provider");
  await assert.rejects(runs.advance(run.id, true), /não avança/);
  assert.match(runs.report(run.id), /Execução simulada/);
});

test("step by step advances one node at a time", async () => {
  const { runs, start } = setup();
  const { id } = start("success");
  assert.equal((await runs.advance(id, false)).state, "EXECUTING");
  assert.equal((await runs.advance(id, false)).state, "VALIDATING");
});

test("a failed test is corrected within the limit and re-tested", async () => {
  const { runs, start, incidents } = setup();
  const run = await runs.advance(start("tests-fail-once").id, true);
  assert.equal(run.state, "COMPLETED");
  assert.deepEqual(visits(runs, run.id).slice(1, 5), ["implementar:SUCCEEDED", "testes:FAILED", "implementar:SUCCEEDED", "testes:SUCCEEDED"]);
  assert.equal(incidents.list().length, 1);
});

test("persistent failure stops at the limit; a resume grants exactly one more round", async () => {
  const { runs, start, incidents } = setup();
  const { id } = start("tests-fail-always");
  let run = await runs.advance(id, true);
  assert.equal(run.state, "BLOCKED");
  assert.equal(runs.stages(id).filter(s => s.nodeId === "testes").length, 3);
  assert.equal(incidents.list()[0]!.occurrences, 3);
  await runs.resume(id, { reason: "nova hipótese" });
  run = await runs.advance(id, true);
  assert.equal(run.state, "BLOCKED");
  // Resuming redoes the stage once, then uses the one extra correction.
  assert.equal(runs.stages(id).filter(s => s.nodeId === "testes").length, 5);
});

test("provider limit fails over inside the same stage; the author cannot review", async () => {
  const { runs, start, incidents } = setup();
  const { id } = start("provider-limit");
  const run = await runs.advance(id, true);
  assert.deepEqual(incidents.list().map(i => i.state), ["resolved"], "nothing is left open: the other AI finished the step");
  const detail = runs.detail(id);
  const attempts = detail.attempts.filter(a => a.stageId === `${id}-implementar-1`);
  assert.deepEqual(attempts.map(a => [a.ordinal, a.bindingId, a.state]), [[1, "engenharia-codex", "failed"], [2, "engenharia-claude-code", "stage-accepted"]]);
  assert.equal(detail.stages.find(s => s.nodeId === "revisao")!.provider, "codex");
  assert.equal(run.state, "COMPLETED");
});

test("uncertain effect blocks everything until the operator reconciles", async () => {
  const { runs, start, incidents } = setup();
  const { id } = start("uncertain-effect");
  const run = await runs.advance(id, true);
  assert.deepEqual([run.state, run.uncertain], ["BLOCKED", true]);
  assert.equal(incidents.list()[0]!.severity, "critical");
  await assert.rejects(runs.resume(id, { reason: "x" }), /Reconcilie/);
  await assert.rejects(runs.cancel(id, { reason: "x" }), /Reconcilie/);
  await runs.reconcile(id, { finding: "not-applied", evidence: "diff vazio" });
  await runs.resume(id, { reason: "ok" });
  assert.equal((await runs.advance(id, true)).state, "COMPLETED");
});

test("an effect confirmed by the operator is not repeated and its provider still cannot review", async () => {
  const { runs, start } = setup();
  const { id } = start("uncertain-effect");
  await runs.advance(id, true);
  await runs.reconcile(id, { finding: "applied", evidence: "diff conferido" });
  await runs.resume(id, { reason: "ok" });
  assert.equal((await runs.advance(id, true)).state, "COMPLETED");
  const stages = runs.stages(id);
  assert.equal(stages.filter(s => s.nodeId === "implementar").length, 1);
  assert.notEqual(stages.find(s => s.nodeId === "revisao")!.provider, stages.find(s => s.nodeId === "implementar")!.provider);
});

test("human approval: stale screen refused, denial pauses, approval completes", async () => {
  const { runs, start } = setup();
  const denied = await runs.advance(start("success", true).id, true);
  assert.equal(denied.state, "AWAITING_APPROVAL");
  await assert.rejects(runs.decide(denied.id, { decision: "approved", reason: "x", fingerprint: "old" }), /mudou/);
  assert.equal((await runs.decide(denied.id, { decision: "rejected", reason: "faltou", fingerprint: runs.fingerprint(denied) })).state, "BLOCKED");
  const ok = await runs.advance(start("success", true).id, true);
  assert.equal((await runs.decide(ok.id, { decision: "approved", reason: "ok", fingerprint: runs.fingerprint(ok) })).state, "COMPLETED");
});

test("rejected review pauses and a new round needs new tests and review", async () => {
  const { runs, start } = setup();
  const { id } = start("review-rejects");
  const run = await runs.advance(id, true);
  assert.deepEqual([run.state, run.resumeNode], ["BLOCKED", "implementar"]);
  await runs.resume(id, { reason: "corrigir" });
  assert.equal((await runs.advance(id, true)).state, "COMPLETED");
  assert.equal(runs.stages(id).filter(s => s.nodeId === "testes").length, 2);
});

test("a run keeps the versions it started with", async () => {
  const { runs, start, catalog } = setup();
  const { id } = start("success");
  const agent = catalog.get("agent", "engenharia");
  catalog.save("agent", agent.id, 1, { ...agent.body, instructions: "outra" });
  await runs.advance(id, true);
  assert.equal(runs.get(id).snapshot.agents.find(a => a.id === "engenharia")!.version, 1);
  assert.throws(() => catalog.save("agent", agent.id, 1, agent.body), /outra janela/);
});

test("restart in the middle of a stage blocks as uncertain and never replays", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "harness-"));
  try {
    const file = path.join(dir, "t.sqlite");
    const first = setup(openDatabase(file));
    const { id } = first.start("success");
    await first.runs.advance(id, false);
    // The process dies inside the provider call: the promise is abandoned.
    const pending = first.runs.advance(id, false);
    pending.catch(() => {});
    while (!first.runs.detail(id).attempts.some(a => a.state === "dispatched")) await Promise.resolve();
    first.db.close();
    await assert.rejects(pending);
    const second = setup(openDatabase(file));
    assert.equal(second.runs.recover(), 1);
    const run = second.runs.get(id);
    assert.deepEqual([run.state, run.uncertain, run.node], ["BLOCKED", true, "implementar"]);
    assert.equal(second.runs.recover(), 0);
    second.db.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("tampered checkpoint blocks resume; concurrent commands on one run are refused", async () => {
  const { runs, start, db } = setup();
  const { id } = start("review-rejects");
  const running = runs.advance(id, true);
  await assert.rejects(runs.advance(id, true), /em andamento/);
  await running;
  db.exec("DROP TRIGGER checkpoints_no_update; UPDATE checkpoints SET body=body||' ' WHERE sequence=1");
  await assert.rejects(runs.resume(id, { reason: "x" }), /alterado fora/);
});

test("project folder is read-only, stays inside its root and hides credentials", () => {
  const { catalog } = setup();
  const dir = realpathSync.native(mkdtempSync(path.join(tmpdir(), "projeto-")));
  try {
    mkdirSync(path.join(dir, "api", ".git"), { recursive: true });
    writeFileSync(path.join(dir, "api", ".git", "HEAD"), "ref: refs/heads/develop\n");
    writeFileSync(path.join(dir, "README.md"), "# Oi\nsenha: segredo-muito-grande\n");
    // Windows only lets privileged users create file links; the refusal is still covered elsewhere.
    let linked = true;
    try { symlinkSync(import.meta.filename, path.join(dir, "AGENTS.md")); } catch { linked = false; }
    const before = readdirSync(dir);
    const project = catalog.saveProject(null, { name: "P", description: "", rootPath: dir, workflowId: "implementacao", team: [] });
    return import("../../context/project-reader.ts").then(({ readProjectContext }) => {
      const context = readProjectContext(project.rootPath, 1);
      assert.deepEqual(context.documents.map(d => d.status), ["loaded", linked ? "refused" : "missing", "missing"]);
      assert.match(context.documents[0]!.text, /\[REDIGIDO\]/);
      assert.deepEqual(context.repositories, [{ name: "api", branch: "develop" }]);
      assert.deepEqual(readdirSync(dir), before);
      assert.throws(() => catalog.saveProject(null, { name: "Q", description: "", rootPath: dir, workflowId: "implementacao", team: [] }), /já está vinculada/);
      assert.throws(() => catalog.saveProject(null, { name: "Q", description: "", rootPath: path.parse(dir).root, workflowId: "implementacao", team: [] }), /raiz do disco/);
    }).finally(() => rmSync(dir, { recursive: true, force: true }));
  } catch (error) { rmSync(dir, { recursive: true, force: true }); throw error; }
});

test("catalog refuses credentials; a rule needs passing regression evidence before approval", () => {
  const { catalog, incidents } = setup();
  assert.throws(() => catalog.save("mcp", null, 0, { name: "x", transport: "stdio", target: `run ghp_${"a".repeat(30)}`, scope: "", enabled: false, tools: [] }), /credencial/);
  assert.throws(() => catalog.save("mcp", null, 0, { name: "x", transport: "http", target: "https://u:p@h/", scope: "", enabled: false, tools: [] }), /credenciais/);
  const { id } = incidents.report({ title: "Erro", detail: "d", severity: "high", projectId: "" });
  incidents.act(id, { action: "propose", name: "regra", rule: "r", plan: "p" });
  incidents.act(id, { action: "submit" });
  assert.throws(() => incidents.act(id, { action: "approve", reason: "x" }), /teste de regressão/);
  incidents.act(id, { action: "regression", result: "passed", evidence: "log" });
  incidents.act(id, { action: "submit" });
  assert.equal(incidents.act(id, { action: "approve", reason: "ok" }).proposal!.state, "approved");
});

test("what the run got over by itself is closed, comes back as the same record, and what a person touched stays", async () => {
  const { runs, start, incidents } = setup();
  const first = await runs.advance(start("tests-fail-once").id, true);
  assert.equal(first.state, "COMPLETED");
  const [closed] = incidents.list();
  assert.equal(closed!.state, "resolved");
  assert.match(closed!.resolution, /^Resolvido na própria execução/);
  // Still wrong at the end: the same record is open again and counts on.
  assert.equal((await runs.advance(start("tests-fail-always").id, true)).state, "BLOCKED");
  assert.equal(incidents.list().length, 1);
  assert.deepEqual([incidents.list()[0]!.id, incidents.list()[0]!.state], [closed!.id, "open"]);
  assert.equal(incidents.list()[0]!.occurrences, 4);
  incidents.act(closed!.id, { action: "triage", hypothesis: "h", severity: "high" });
  assert.equal((await runs.advance(start("tests-fail-once").id, true)).state, "COMPLETED");
  assert.equal(incidents.list()[0]!.state, "triage");
});

test("opening the Primorion closes what an earlier concluded run got over, but not what a person reopened", async () => {
  const { db, runs, start, incidents } = setup();
  await runs.advance(start("tests-fail-once").id, true);
  const { id } = incidents.list()[0]!;
  db.prepare("UPDATE incidents SET state='open', resolution='' WHERE id=?").run(id); // As an earlier version left it.
  runs.recover();
  assert.equal(incidents.get(id).state, "resolved");
  incidents.act(id, { action: "reopen", reason: "quero olhar" });
  runs.recover();
  assert.equal(incidents.get(id).state, "open");
});
