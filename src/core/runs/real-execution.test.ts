import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { SECURITY_AGENT } from "../../catalog/templates.ts";
import { Catalog } from "../../catalog/registry.ts";
import { claudeArguments, interpretReply } from "../../execution/claude-code/claude-cli.ts";
import { initializeRepository, inspectRepository } from "../../integrations/git/workspace.ts";
import { Incidents } from "../../learning/incidents.ts";
import { fakeFigcraft } from "../../integrations/figcraft/fake.ts";
import { openDatabase } from "../../persistence/database.ts";
import { ModuleAdvisor } from "./module-advisor.ts";
import { codexDigest, programIdentity, PROOFS, RealExecutor, supervisorDigest } from "./real-executor.ts";
import { RunService } from "./run-service.ts";

// The stand-in for Claude Code is a script, which Windows cannot start as a program.
const options = { skip: process.platform === "win32" };
const root = realpathSync.native(mkdtempSync(path.join(tmpdir(), "harness-real-")));
after(() => rmSync(root, { recursive: true, force: true }));
let n = 0;

const proof = (kind: keyof typeof PROOFS) => PROOFS[kind].map(name => ({ name, passed: true, detail: "" }));
/** `behavior` is JavaScript with `task`, `prompt`, `round` and `answer(body)` in scope; cwd is the workspace. */
async function setup(behavior: string, checks = ["node teste.mjs"], plain = false, codexBehavior: string | null = null) {
  const dir = path.join(root, String(++n));
  const project = path.join(dir, "projeto");
  mkdirSync(project, { recursive: true });
  writeFileSync(path.join(project, "README.md"), "# Soma\n");
  const claude = path.join(dir, "claude");
  writeFileSync(claude, `#!${process.execPath}
const fs = require("fs"); const prompt = fs.readFileSync(0, "utf8"); const args = process.argv.slice(2);
const schema = JSON.parse(args[args.indexOf("--json-schema") + 1]);
const task = schema.properties.passos ? "plan" : schema.properties.decisao ? "review" : "work";
const log = ${JSON.stringify(path.join(dir, "chamadas.jsonl"))};
fs.appendFileSync(log, JSON.stringify({ task, args, prompt }) + "\\n");
const round = fs.readFileSync(log, "utf8").trim().split("\\n").filter(l => JSON.parse(l).task === task).length;
const reply = extra => { console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, total_cost_usd: 0.1, usage: { input_tokens: 10, output_tokens: 5 }, modelUsage: { "modelo-x": {} }, permission_denials: [], ...extra })); process.exit(extra.is_error ? 1 : 0); };
const answer = body => reply({ structured_output: body });
const defaults = () => answer(task === "plan" ? { resumo: "plano", passos: ["criar soma"], riscos: [], pendencias: [] } : task === "review" ? { decisao: "aprovado", resumo: "ok", achados: [] } : { resumo: "feito", pendencias: ["publicar"] });
${behavior}
defaults();
`);
  chmodSync(claude, 0o755);
  const codex = path.join(dir, "codex");
  writeFileSync(codex, `#!${process.execPath}
const fs = require("fs"); const prompt = fs.readFileSync(0, "utf8"); const args = process.argv.slice(2);
const schema = JSON.parse(fs.readFileSync(args[args.indexOf("--output-schema") + 1], "utf8"));
const task = schema.properties.passos ? "plan" : schema.properties.decisao ? "review" : "work";
fs.appendFileSync(${JSON.stringify(path.join(dir, "codex.jsonl"))}, JSON.stringify({ task, args, prompt }) + "\\n");
const event = e => console.log(JSON.stringify(e));
const fail = message => { event({ type: "turn.failed", error: { message } }); process.exit(1); };
const answer = body => { event({ type: "thread.started", thread_id: "x" }); event({ type: "item.completed", item: { type: "agent_message", text: "pensando" } }); event({ type: "item.completed", item: { type: "agent_message", text: JSON.stringify(body) } }); event({ type: "turn.completed", usage: { input_tokens: 7, output_tokens: 3 } }); process.exit(0); };
${codexBehavior ?? ""}
answer(task === "plan" ? { resumo: "plano", passos: ["x"], riscos: [], pendencias: [] } : task === "review" ? { decisao: "aprovado", resumo: "ok", achados: [] } : { resumo: "feito pelo codex", pendencias: [] });
`);
  chmodSync(codex, 0o755);
  const figcraft: { file: string | null } = { file: fakeFigcraft(dir) };
  const evidencePath = path.join(dir, "evidencia.json");
  if (codexBehavior !== null) writeFileSync(path.join(dir, "verificacao-codex.json"), JSON.stringify({ schema: 1, host: hostname(), platform: process.platform, checkedAt: 1, supervisor: codexDigest(), claudeVersion: "codex-cli 0.172.0", program: programIdentity(codex), cases: proof("codex") }));
  const evidence = { schema: 1, host: hostname(), platform: process.platform, checkedAt: 1, supervisor: supervisorDigest(), claudeVersion: "teste", program: programIdentity(claude), cases: proof("claude") };
  writeFileSync(evidencePath, JSON.stringify(evidence));
  const db = openDatabase(":memory:");
  let now = Date.now();
  const clock = () => (now = Math.max(now + 1, Date.now()));
  const catalog = new Catalog(db, clock);
  catalog.seed();
  const real = new RealExecutor({ workspacesPath: path.join(dir, "trabalho"), evidencePath, claude: () => claude, codex: () => codex, figcraft: () => figcraft.file });
  const runs = new RunService(db, catalog, new Incidents(db, clock), clock, real);
  if (!plain) await initializeRepository(project);
  const saved = catalog.saveProject(null, { name: "Soma", description: "", rootPath: project, workflowId: "implementacao", team: catalog.list("agent").map(a => a.id), allowAgents: true, checks });
  const input = { projectId: saved.id, title: "Criar soma", objective: "Somar", criteria: "2+2=4", scenario: "success", requireApproval: false, mode: "real", budgetUsd: 2 };
  const calls = () => readFileSync(path.join(dir, "chamadas.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l));
  const approve = (id: string) => runs.decide(id, { decision: "approved", reason: "ok", fingerprint: runs.fingerprint(runs.get(id)) });
  return { figcraft, dir, project, catalog, runs, saved, input, calls, approve, evidencePath, evidence, real };
}
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const WRITE = (test: string) => `if (task === "work") { fs.writeFileSync("soma.mjs", "export const soma = (a, b) => a + b;"); fs.writeFileSync("teste.mjs", ${JSON.stringify(test)}); }`;
const GOOD = 'import { soma } from "./soma.mjs"; if (soma(2, 2) !== 4) process.exit(1); console.log("ok");';

/** With the pace “fim” the run goes alone up to the approval of the result, which is always of a person. */
const toTheEnd = async (s: Awaited<ReturnType<typeof setup>>, id: string) => {
  const waiting = await s.runs.advance(id);
  if (waiting.state !== "AWAITING_APPROVAL") return waiting;
  assert.equal(waiting.node, "aprovacao");
  return s.approve(id);
};
test("real run: isolated branch, checks only after approval, human decision, nothing merged", options, async () => {
  const { project, runs, input, calls, approve } = await setup(WRITE(GOOD));
  const base = git(project, "rev-parse", "HEAD");
  const { id } = runs.create(input);
  assert.equal(runs.get(id).requireApproval, true);
  let run = await runs.advance(id, true);
  assert.deepEqual([run.state, run.node], ["AWAITING_APPROVAL", "testes"]);
  assert.equal(runs.outputs(id).filter(o => o.kind === "checks").length, 0, "nothing the agent wrote ran yet");
  assert.deepEqual((await runs.diff(id)).files, ["A\tsoma.mjs", "A\tteste.mjs"]);
  await approve(id);
  run = await runs.advance(id, true);
  assert.deepEqual([run.state, run.node], ["AWAITING_APPROVAL", "aprovacao"]);
  await approve(id);
  run = runs.get(id);
  assert.equal(run.state, "COMPLETED");
  assert.equal(git(project, "rev-parse", "HEAD"), base);
  assert.equal(git(project, "status", "--porcelain"), "");
  assert.equal(git(project, "rev-parse", run.branch!), run.candidate);
  assert.ok(!existsSync(path.join(project, "soma.mjs")));
  const [plan, work, review] = calls();
  for (const call of [plan, work, review]) for (const flag of ["--restricted", "--safe-mode", "--strict-mcp-config"]) assert.ok(call.args.includes(flag));
  const tools = (call: any) => call.args[call.args.indexOf("--tools") + 1];
  assert.deepEqual([tools(plan), tools(work), tools(review)], ["Read,Glob,Grep", "Read,Glob,Grep,Edit,Write", "Read,Glob,Grep"]);
  assert.ok(work.prompt.includes("criar soma") && review.prompt.includes("+export const soma"));
  assert.match(runs.report(id), /Passou: `node teste\.mjs`/);
  assert.match(runs.report(id), /- publicar/);
});

test("failed check feeds the correction and the new version needs a new approval", options, async () => {
  const { runs, input, calls, approve } = await setup(`if (task === "work") { fs.writeFileSync("teste.mjs", round === 1 ? "console.log('faltou zero'); process.exit(2)" : "process.exit(0)"); }`);
  const { id } = runs.create(input);
  const first = (await runs.advance(id, true)).candidate;
  await approve(id);
  const run = await runs.advance(id, true);
  assert.deepEqual([run.state, run.node], ["AWAITING_APPROVAL", "testes"]);
  assert.notEqual(run.candidate, first);
  assert.match(calls().filter(c => c.task === "work")[1].prompt, /faltou zero/);
  await approve(id);
  assert.equal((await runs.advance(id, true)).node, "aprovacao");
});

test("a blocking finding stops the run even if the reviewer says approved", options, async () => {
  const { runs, input, approve } = await setup(`${WRITE(GOOD)} if (task === "review") answer({ decisao: "aprovado", resumo: "x", achados: [{ gravidade: "bloqueante", arquivo: "soma.mjs", descricao: "y" }] });`);
  const { id } = runs.create(input);
  await runs.advance(id, true);
  await approve(id);
  const run = await runs.advance(id, true);
  assert.deepEqual([run.state, run.resumeNode], ["BLOCKED", "implementar"]);
});

test("failures undo partial work: usage limit, no change, unreadable answer", options, async () => {
  for (const [behavior, message] of [
    [`fs.writeFileSync("lixo.txt", "x"); reply({ is_error: true, result: "You've hit your session limit" });`, /limite de uso/],
    ["", /sem alterar nenhum arquivo/],
    [`fs.writeFileSync("lixo.txt", "x"); console.log("quebrou"); process.exit(1);`, /sem um resultado legível/],
  ] as const) {
    const { runs, input } = await setup(`if (task === "work") { ${behavior} }`);
    const { id } = runs.create(input);
    const run = await runs.advance(id, true);
    assert.equal(run.state, "BLOCKED");
    assert.equal(run.uncertain, false);
    assert.match(run.blockedReason!, message);
    assert.ok(!existsSync(path.join(run.workspace!, "lixo.txt")));
    assert.equal(run.resumeNode, "implementar");
  }
});

test("stopping ends the program, undoes the stage and allows resuming", options, async () => {
  const { runs, input } = await setup(`if (task === "work" && round === 1) { fs.writeFileSync("lixo.txt", "x"); while (true) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000); } ${WRITE(GOOD)}`);
  const { id } = runs.create(input);
  const work = runs.advance(id, true);
  while (!runs.get(id).workspace || !existsSync(path.join(runs.get(id).workspace!, "lixo.txt"))) await new Promise(r => setTimeout(r, 20));
  assert.ok(runs.isWorking(id));
  runs.stop(id);
  const run = await work;
  assert.deepEqual([run.state, run.uncertain, runs.isWorking(id)], ["BLOCKED", false, false]);
  assert.ok(!existsSync(path.join(run.workspace!, "lixo.txt")));
  await runs.resume(id, { reason: "de novo" });
  assert.equal((await runs.advance(id, true)).node, "testes");
});

test("a workspace redirected to another repository is never used", options, async () => {
  const { runs, input, dir } = await setup(`if (task === "work") { fs.writeFileSync("a.txt", "x"); fs.writeFileSync(".git", "gitdir: /tmp"); }`);
  const { id } = runs.create(input);
  runs.advanceInBackground(id, true);
  await runs.shutdownWhenIdle();
  const run = runs.get(id);
  assert.deepEqual([run.state, run.uncertain], ["BLOCKED", true]);
  assert.ok(dir);
});

test("real mode needs evidence from this computer and version, consent, checks and a Git repository", options, async () => {
  const { runs, input, catalog, saved, evidencePath, evidence, real, dir } = await setup("");
  const write = (patch: object) => writeFileSync(evidencePath, JSON.stringify({ ...evidence, ...patch }));
  for (const patch of [{ host: "outro" }, { supervisor: "antigo" }, { cases: [{ name: "x", passed: false, detail: "" }] }, { cases: [] }]) {
    write(patch);
    assert.equal(real.availability().ready, false);
    assert.throws(() => runs.create(input));
  }
  write({});
  const base = { name: "Soma", description: "", rootPath: saved.rootPath, workflowId: saved.workflowId, team: saved.team };
  catalog.saveProject(saved.id, { ...base, allowAgents: false, checks: ["x"] });
  assert.throws(() => runs.create(input), /Permita agentes/);
  const plain = path.join(dir, "sem-git");
  mkdirSync(plain);
  assert.equal((await inspectRepository(plain)).status, "not-a-repository");
  const other = catalog.saveProject(null, { ...base, name: "Sem git", rootPath: plain, allowAgents: true, checks: ["x"] });
  assert.ok(runs.create({ ...input, projectId: other.id }).snapshot.repository, "a plain folder needs no Git");
});

test("Claude replies are classified without leaking raw output", () => {
  const process = { status: "exited", exitCode: 0, stdout: "", stderr: "", treeEnded: true, leftovers: 0, elapsedMs: 1 } as const;
  const reply = (body: object, exitCode = 1) => interpretReply({ ...process, exitCode, stdout: `aviso\n${JSON.stringify({ type: "result", subtype: "success", ...body })}\n` });
  assert.equal(reply({ is_error: true, result: "Authentication error · isn't signed in" }).outcome, "credential");
  assert.equal(reply({ is_error: true, subtype: "error_max_budget_usd" }).outcome, "budget");
  assert.equal(reply({ is_error: true, api_error_status: 529, result: "Overloaded" }).outcome, "transient");
  assert.equal(reply({ is_error: false, structured_output: { a: 1 } }, 0).outcome, "answered");
  assert.equal(reply({ is_error: false, result: "texto" }, 0).outcome, "invalid");
  assert.equal(interpretReply({ ...process, status: "timeout" }).outcome, "stopped");
  assert.ok(!claudeArguments({ schema: {}, writes: false, model: null, budgetUsd: 1 }).includes("--model"));
});

const finishRun = async (s: Awaited<ReturnType<typeof setup>>, id: string) => {
  let run = s.runs.get(id);
  if (run.state === "PENDING") run = await s.runs.advance(id, true);
  while (run.state === "AWAITING_APPROVAL") { await s.approve(id); run = s.runs.get(id); if (run.state !== "COMPLETED") run = await s.runs.advance(id, true); }
  return run;
};

test("plain folder inside another repository: work on a copy, applied only on request", options, async () => {
  const s = await setup(`if (task === "work") { fs.writeFileSync("README.md", "# Soma\\r\\n[nota](docs/n%C3%B3s.md)\\r\\n"); fs.mkdirSync("docs", { recursive: true }); fs.writeFileSync("docs/nós.md", "[[README]] ação"); fs.rmSync("velho", { recursive: true }); }`, [], true);
  git(s.dir, "init", "-q");
  mkdirSync(path.join(s.project, "velho"));
  writeFileSync(path.join(s.project, "velho", "a.md"), "x");
  writeFileSync(path.join(s.project, ".env"), "SENHA=1");
  writeFileSync(path.join(s.project, ".gitattributes"), "*.md text eol=crlf filter=mal\n");
  const before = git(s.dir, "status", "--porcelain", "-uall", "projeto");
  const { id } = s.runs.create(s.input);
  let run = await s.runs.advance(id, true);
  assert.deepEqual([run.state, run.node], ["AWAITING_APPROVAL", "aprovacao"], "the document check runs no project code and needs no authorization");
  assert.ok(!existsSync(path.join(run.workspace!, ".env")), "local secrets are never copied");
  await assert.rejects(s.runs.apply(id, { fingerprint: s.runs.fingerprint(run) }), /aprovado/);
  run = await finishRun(s, id);
  assert.equal(run.state, "COMPLETED");
  assert.equal(git(s.dir, "status", "--porcelain", "-uall", "projeto"), before);
  assert.ok(!existsSync(path.join(s.project, ".git")));
  const token = () => ({ fingerprint: s.runs.fingerprint(s.runs.get(id)) });
  writeFileSync(path.join(s.project, "README.md"), "mudei");
  await assert.rejects(s.runs.apply(id, token()), /README\.md/);
  assert.ok(!existsSync(path.join(s.project, "docs")), "a conflict writes nothing");
  writeFileSync(path.join(s.project, "README.md"), "# Soma\n");
  await s.runs.apply(id, token());
  assert.equal(readFileSync(path.join(s.project, "README.md"), "utf8"), "# Soma\r\n[nota](docs/n%C3%B3s.md)\r\n");
  assert.equal(readFileSync(path.join(s.project, "docs", "nós.md"), "utf8"), "[[README]] ação");
  assert.ok(!existsSync(path.join(s.project, "velho")) && existsSync(path.join(s.project, ".env")));
  await assert.rejects(s.runs.apply(id, token()), /já foi aplicado/);
  const next = await s.runs.advance(s.runs.create(s.input).id, false);
  assert.ok(existsSync(path.join(next.workspace!, "docs", "nós.md")), "the next run starts from the folder as it is");
});

test("without a project command, code and broken links fail the document check", options, async () => {
  const s = await setup(`if (task === "work") { if (round === 1) { fs.writeFileSync("a.md", "[[nada]]"); fs.writeFileSync("b.cs", "x"); } else { fs.writeFileSync("a.md", "[[README]]"); fs.rmSync("b.cs"); } }`, [], true);
  const run = await s.runs.advance(s.runs.create(s.input).id, true);
  assert.equal(run.node, "aprovacao");
  const fix = s.calls().filter(c => c.task === "work")[1].prompt;
  assert.match(fix, /b\.cs: não é um documento/);
  assert.match(fix, /“nada”/);
});

test("applying never follows a link out of the folder; nested repositories are refused", options, async () => {
  const s = await setup(`if (task === "work") { fs.mkdirSync("docs"); fs.writeFileSync("docs/a.md", "x"); }`, [], true);
  const { id } = s.runs.create(s.input);
  await finishRun(s, id);
  mkdirSync(path.join(s.dir, "fora"));
  symlinkSync(path.join(s.dir, "fora"), path.join(s.project, "docs"));
  await assert.rejects(s.runs.apply(id, { fingerprint: s.runs.fingerprint(s.runs.get(id)) }), /docs\/a\.md/);
  assert.ok(!existsSync(path.join(s.dir, "fora", "a.md")));
  mkdirSync(path.join(s.project, "interno"));
  await initializeRepository(path.join(s.project, "interno"));
  const run = await s.runs.advance(s.runs.create(s.input).id, true);
  assert.match(run.blockedReason!, /outros repositórios Git: interno/);
});

const teamOf = (s: Awaited<ReturnType<typeof setup>>) => ({ name: "Soma", description: "", rootPath: s.saved.rootPath, workflowId: s.saved.workflowId, team: s.saved.team, allowAgents: true });

test("module in separate folders: reads the project, changes only its own folders, applies them together", options, async () => {
  const s = await setup(`if (task === "work") {
    fs.writeFileSync("api-novo/servidor.mjs", "export const ok = true;"); fs.writeFileSync("api-novo/teste.mjs", 'import { ok } from "./servidor.mjs"; if (!ok) process.exit(1)');
    fs.writeFileSync("tela-novo/README.md", "# Tela"); fs.writeFileSync("projeto/README.md", "invadido"); fs.writeFileSync("solto.txt", "x"); }`);
  const before = git(s.project, "rev-parse", "HEAD") + git(s.project, "branch", "--list");
  const module = s.catalog.createModule(s.saved.id, { name: "Pedidos", description: "Cadastro de pedidos", targets: [
    { kind: "back", path: path.join(s.dir, "api-novo"), checks: ["node teste.mjs"] }, { kind: "front", path: path.join(s.dir, "tela-novo") }] });
  assert.ok(existsSync(path.join(s.dir, "api-novo")));
  const { id } = s.runs.create({ ...s.input, moduleId: module.id });
  let run = await s.runs.advance(id, true);
  assert.deepEqual([run.state, run.node], ["AWAITING_APPROVAL", "testes"], "one folder runs project commands, so the operator authorizes");
  assert.deepEqual((await s.runs.diff(id)).files, ["A\tapi-novo/servidor.mjs", "A\tapi-novo/teste.mjs", "A\ttela-novo/README.md"]);
  assert.match((await s.runs.diff(id)).patch, /\+\+\+ b\/api-novo\/servidor\.mjs/);
  assert.equal(readFileSync(path.join(run.workspace!, "projeto", "README.md"), "utf8"), "# Soma\n");
  assert.ok(!existsSync(path.join(run.workspace!, "solto.txt")));
  const work = s.runs.outputs(id).find(o => o.kind === "work")!.body;
  assert.match(work.pendencias.at(-1), /solto\.txt, projeto\/ \(só leitura\)/);
  const prompt = s.calls()[0].prompt;
  assert.match(prompt, /projeto\/ \(Front e back\): só leitura/);
  assert.match(prompt, /api-novo\/ \(Back\): você pode alterar/);
  assert.match(prompt, /contrato-api\.md/);
  assert.match(prompt, /Cadastro de pedidos/);
  run = await finishRun(s, id);
  assert.equal(run.state, "COMPLETED");
  const checks = s.runs.outputs(id).findLast(o => o.kind === "checks")!.body.checks;
  assert.deepEqual(checks.map((c: any) => [c.command, c.passed]), [["api-novo: node teste.mjs", true], ["tela-novo: harness:documentos", true]]);
  assert.equal(git(s.project, "rev-parse", "HEAD") + git(s.project, "branch", "--list"), before, "the existing project gets no commit and no branch");
  const token = () => ({ fingerprint: s.runs.fingerprint(s.runs.get(id)) });
  writeFileSync(path.join(s.dir, "tela-novo", "README.md"), "meu");
  await assert.rejects(s.runs.apply(id, token()), /README\.md/);
  assert.ok(!existsSync(path.join(s.dir, "api-novo", "servidor.mjs")), "a conflict in one folder stops every folder");
  rmSync(path.join(s.dir, "tela-novo", "README.md"));
  await s.runs.apply(id, token());
  assert.ok(existsSync(path.join(s.dir, "api-novo", "servidor.mjs")) && existsSync(path.join(s.dir, "tela-novo", "README.md")));
  assert.match(s.runs.report(id), /Módulo: Pedidos/);
});

test("one run changes the existing front and back, each on its own branch", options, async () => {
  const s = await setup(`if (task === "work") { fs.writeFileSync("projeto/a.md", "a"); fs.writeFileSync("Tela/b.md", "b"); }`.replace("Tela", "tela"), []);
  const front = path.join(s.dir, "web");
  mkdirSync(front);
  writeFileSync(path.join(front, "README.md"), "# Web");
  await initializeRepository(front);
  const project = s.catalog.saveProject(s.saved.id, { ...teamOf(s), mainKind: "back", checks: [], parts: [{ name: "Tela", kind: "front", path: front, checks: [] }] });
  const { id } = s.runs.create({ ...s.input, partIds: ["principal", project.parts[0]!.id] });
  const run = await finishRun(s, id);
  assert.equal(run.state, "COMPLETED");
  assert.equal(git(front, "show", `${run.branch}:b.md`), "b");
  assert.equal(git(s.project, "show", `${run.branch}:a.md`), "a");
  assert.equal(git(front, "status", "--porcelain"), "");
  await assert.rejects(s.runs.apply(id, { fingerprint: s.runs.fingerprint(run) }), /sem Git/);
  assert.throws(() => s.runs.create({ ...s.input, partIds: [] }), /Escolha as pastas/);
  assert.throws(() => s.runs.create({ ...s.input, partIds: ["outra"] }), /Escolha as pastas/);
});

test("a failed preparation leaves nothing behind and can be resumed", options, async () => {
  const s = await setup(`if (task === "work") fs.writeFileSync("projeto/a.md", "a");`, []);
  const extra = path.join(s.dir, "extra");
  mkdirSync(extra);
  git(extra, "init", "-q");
  s.catalog.saveProject(s.saved.id, { ...teamOf(s), checks: [], parts: [{ name: "extra", kind: "outro", path: extra, checks: [] }] });
  const { id } = s.runs.create(s.input);
  let run = await s.runs.advance(id, true);
  assert.deepEqual([run.state, run.workspace], ["BLOCKED", null]);
  assert.match(git(s.project, "branch", "--list"), /^\* main$/);
  rmSync(path.join(extra, ".git"), { recursive: true });
  await initializeRepository(extra);
  await s.runs.resume(id, { reason: "commit criado" });
  run = await s.runs.advance(id, true);
  assert.equal(run.node, "aprovacao");
});

test("modules and folders: overlaps, names and used folders are refused without leaving folders", options, async () => {
  const s = await setup("");
  const make = (targets: unknown, name = "M") => () => s.catalog.createModule(s.saved.id, { name, description: "d", targets });
  assert.throws(make([{ kind: "back", path: path.join(s.project, "dentro") }]), /fica dentro de/);
  assert.ok(!existsSync(path.join(s.project, "dentro")));
  assert.throws(make([{ kind: "back", path: path.join(s.dir, "x") }, { kind: "front", path: path.join(s.dir, "nao", "existe") }]), /pasta acima existe/);
  assert.ok(!existsSync(path.join(s.dir, "x")), "the first folder is removed when the second fails");
  assert.throws(make([{ kind: "back", path: "relativo" }]), /caminho completo/);
  assert.throws(make([{ kind: "back", path: path.join(s.dir, "trabalho", "..", "projeto") }]), /mesma pasta/);
  assert.throws(make([]), /onde o módulo/);
  const module = make([{ kind: "back", path: path.join(s.dir, "y") }])();
  assert.throws(make([{ kind: "back", partId: "principal" }]), /Já existe/);
  assert.throws(() => s.catalog.saveProject(s.saved.id, { ...teamOf(s), parts: [] }), /usada pelo módulo/);
  assert.equal(s.catalog.saveProject(s.saved.id, teamOf(s)).parts.length, 1, "older pages keep the extra folders");
  assert.throws(() => s.catalog.saveProject(null, { ...teamOf(s), rootPath: path.join(s.dir, "y") }), /já está vinculada/);
  s.catalog.removeModule(module.id);
  assert.ok(existsSync(path.join(s.dir, "y")));
});

test("module advice reads copies, keeps nothing and needs consent", options, async () => {
  const s = await setup(`if (schema.properties.opcao) { if (prompt.includes("Lento")) while (true) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000); if (!fs.existsSync("projeto/README.md")) process.exit(3); fs.writeFileSync("projeto/x", "x"); answer({ opcao: "separado", motivo: "Projeto pequeno", riscos: [] }); }`);
  const advisor = new ModuleAdvisor(s.catalog, s.real);
  const quiet = new AbortController().signal;
  assert.equal((await advisor.advise(s.saved.id, { name: "M", description: "d" }, quiet)).opcao, "separado");
  assert.deepEqual(readdirSync(path.join(s.dir, "trabalho")), []);
  assert.equal(git(s.project, "worktree", "list").split("\n").length, 1);
  const stop = new AbortController();
  const slow = advisor.advise(s.saved.id, { name: "Lento", description: "d" }, stop.signal);
  await assert.rejects(advisor.advise(s.saved.id, { name: "M", description: "d" }, quiet), /em andamento/);
  setTimeout(() => stop.abort(), 700);
  await assert.rejects(slow, /Interrompido/);
  s.catalog.saveProject(s.saved.id, { ...teamOf(s), allowAgents: false });
  await assert.rejects(advisor.advise(s.saved.id, { name: "M", description: "d" }, quiet), /Permita agentes/);
});

const codexCalls = (s: Awaited<ReturnType<typeof setup>>) => existsSync(path.join(s.dir, "codex.jsonl")) ? readFileSync(path.join(s.dir, "codex.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l)) : [];

test("with both providers, Codex writes and Claude reviews", options, async () => {
  const s = await setup("", undefined, false, WRITE(GOOD));
  const { id } = s.runs.create(s.input);
  const run = await finishRun(s, id);
  assert.equal(run.state, "COMPLETED");
  assert.deepEqual(s.runs.stages(id).filter(x => x.kind !== "gate" && x.kind !== "approval").map(x => x.provider), ["claude-code", "codex", "claude-code"]);
  const [work] = codexCalls(s);
  assert.match(work.prompt, /terminal isolado/);
  assert.match(s.calls()[0].prompt, /não tem terminal/);
  assert.match(s.runs.report(id), /com Claude Code e Codex/);
  assert.match(s.runs.report(id), /Uma IA escreveu e outra revisou/);
});

test("a provider at its limit hands the stage to the other, from a clean folder", options, async () => {
  const s = await setup(WRITE(GOOD), undefined, false, `fs.writeFileSync("lixo.txt", "x"); fail("You've hit your usage limit. Try again later.");`);
  const { id } = s.runs.create(s.input);
  const run = await s.runs.advance(id, true);
  assert.deepEqual([run.state, run.node], ["AWAITING_APPROVAL", "testes"]);
  assert.deepEqual((await s.runs.diff(id)).files, ["A\tsoma.mjs", "A\tteste.mjs"]);
  assert.equal(s.runs.stages(id).find(x => x.nodeId === "implementar")!.provider, "claude-code");
  assert.ok(s.runs.events({ runId: id }).some(e => /Codex: O limite de uso/.test(e.message)));
  assert.ok(s.runs.events({ runId: id }).some(e => e.kind === "TROCA" && /Claude Code assumiu a etapa/.test(e.message)));
});

test("Codex stays off without its own proof, and never blocks Claude", options, async () => {
  const s = await setup(WRITE(GOOD));
  assert.deepEqual(s.real.engines(), ["claude-code"]);
  assert.match(s.real.codexAvailability().reason, /verificar:codex/);
  const { id } = s.runs.create(s.input);
  await s.runs.advance(id, true);
  assert.deepEqual(codexCalls(s), []);
  const both = await setup("", undefined, false, "");
  assert.deepEqual(both.real.engines(), ["claude-code", "codex"]);
  // Codex does not need Claude Code, only the proof that this computer ends what the Primorion starts.
  const cases = both.evidence.cases.map(c => c.name === "Claude Code conectado à sua conta" ? { ...c, passed: false } : c);
  writeFileSync(both.evidencePath, JSON.stringify({ ...both.evidence, cases }));
  assert.deepEqual([both.real.engines(), both.real.availability().ready], [["codex"], true]);
  for (const wrong of [{ host: "outro" }, { supervisor: "x" }, { cases: cases.slice(1) }, { cases: cases.map((c, i) => i ? c : { ...c, passed: false }) }]) {
    writeFileSync(both.evidencePath, JSON.stringify({ ...both.evidence, cases, ...wrong }));
    assert.deepEqual(both.real.engines(), []);
    assert.match(both.real.codexAvailability().reason, /parar um programa/);
  }
  const alone = path.join(both.dir, "verificacao-codex.json"), own = JSON.parse(readFileSync(alone, "utf8"));
  writeFileSync(alone, JSON.stringify({ ...own, cases: [...cases.filter(c => (PROOFS.processes as readonly string[]).includes(c.name)), ...own.cases] }));
  assert.deepEqual(both.real.engines(), ["codex"], "a computer without Claude Code works");
});
test("a ready AI that was not approved talks, but never works on a project", options, async () => {
  const s = await setup(WRITE(GOOD), ["node teste.mjs"], false, WRITE(GOOD));
  s.real.isApproved = e => s.catalog.isApproved(e);
  const { id } = s.runs.create(s.input);
  await s.runs.advance(id, false);
  s.catalog.setPreference({ ai: "claude-code", approved: false });
  assert.deepEqual([s.real.ready(), s.real.engines()], [["claude-code", "codex"], ["codex"]]);
  await s.runs.advance(id, false);
  assert.equal(s.runs.stages(id).find(x => x.nodeId === "implementar")!.provider, "codex", "the choice reaches a run in progress");
  s.catalog.setPreference({ ai: "codex", approved: false });
  assert.match(s.real.availability().reason, /Aprove uma em Configurações/);
  assert.throws(() => s.runs.create(s.input), /Aprove uma/);
  s.runs.ask(id, { body: "Falta algo?", ai: "codex" });
  for (let i = 0; i < 200 && s.runs.isWorking(id); i++) await new Promise(r => setTimeout(r, 50));
  assert.equal(s.runs.outputs(id).at(-1)!.body.provider, "codex");
  assert.throws(() => s.runs.ask(id, { body: "oi", ai: "outra" }), /IA inválido/);
  assert.ok(!s.catalog.isApproved("codex"));
  s.catalog.restoreSettings({ ...s.catalog.settings(), approved: "claude-code,codex" });
  assert.ok(!s.catalog.isApproved("codex"), "a backup never approves an AI");
});

test("pace: goes to the end alone, and can be changed while an agent works", options, async () => {
  const s = await setup(`if (task === "work") Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 700);\n${WRITE(GOOD)}`);
  const a = s.runs.create({ ...s.input, pace: "fim", budgetUsd: 0 });
  const waiting = await s.runs.advance(a.id);
  assert.deepEqual([waiting.state, waiting.node], ["AWAITING_APPROVAL", "aprovacao"], "the result is always approved by a person");
  assert.deepEqual(s.runs.decisions(a.id).map(d => d.kind), ["checks-auto"]);
  await assert.rejects(s.runs.advance(a.id), /não avança/);
  await assert.rejects(s.runs.advance(a.id, true), /não avança/);
  const done = await s.approve(a.id);
  assert.equal(done.state, "COMPLETED");
  assert.deepEqual(s.runs.decisions(a.id).map(d => d.kind), ["checks-auto", "approval"]);
  assert.doesNotMatch(s.runs.report(a.id), /ninguém aprovou o resultado/);
  assert.ok(s.calls()[0].args.includes("1000"), "no money limit unless asked");
  // The project is untouched until someone brings the result in.
  assert.ok(!existsSync(path.join(s.project, "soma.mjs")));

  const b = s.runs.create({ ...s.input, pace: "fim" });
  const walking = s.runs.advance(b.id);
  while (s.runs.get(b.id).node !== "implementar") await new Promise(r => setTimeout(r, 20));
  s.runs.control(b.id, { pace: "etapa" });
  let run = await walking;
  assert.deepEqual([run.state, run.node], ["AWAITING_APPROVAL", "testes"], "stopped at the next checkpoint");
  await assert.rejects(s.runs.advance(b.id), /não avança/);
  s.runs.control(b.id, { pace: "fim" });
  run = await toTheEnd(s, b.id);
  assert.equal(run.state, "COMPLETED");
  assert.throws(() => s.runs.control(b.id, { pace: "etapa" }), /já terminou/);
});

test("pace: one step at a time, and approval closes the run without another click", options, async () => {
  const s = await setup(WRITE(GOOD));
  const { id } = s.runs.create({ ...s.input, pace: "etapa" });
  assert.equal((await s.runs.advance(id)).node, "implementar");
  assert.equal((await s.runs.advance(id)).node, "testes");
  await s.approve(id);
  assert.equal((await s.runs.advance(id)).node, "revisao");
  assert.equal((await s.runs.advance(id)).node, "aprovacao");
  await s.approve(id);
  assert.equal(s.runs.get(id).state, "COMPLETED");
  assert.equal(s.runs.history()!.runs, 1);
});

test("token limit stops at a checkpoint and lets the operator raise it", options, async () => {
  const s = await setup(WRITE(GOOD));
  assert.throws(() => s.runs.create({ ...s.input, maxTokens: 0 }), /Limite de tokens/);
  const { id } = s.runs.create({ ...s.input, maxTokens: 1, pace: "fim" });
  let run = await s.runs.advance(id);
  assert.deepEqual([run.state, run.resumeNode], ["BLOCKED", "implementar"]);
  assert.match(run.blockedReason!, /Aumente o limite/);
  s.runs.control(id, { maxTokens: null });
  await s.runs.resume(id, { reason: "limite retirado" });
  run = await toTheEnd(s, id);
  assert.equal(run.state, "COMPLETED");
});

test("a run without tests and review still needs the copy to the project", options, async () => {
  const s = await setup(WRITE(GOOD), [], true);
  const flow = s.catalog.get("workflow", "implementacao");
  s.catalog.save("workflow", "implementacao", flow.version, { ...flow.body, nodes: flow.body.nodes.map(n => ["testes", "revisao", "aprovacao", "retry"].includes(n.id) ? { ...n, off: true } : n) });
  const { id } = s.runs.create(s.input);
  const run = await s.runs.advance(id);
  assert.equal(run.state, "COMPLETED");
  assert.deepEqual(s.runs.stages(id).map(x => x.nodeId), ["plano", "implementar"]);
  assert.match(s.runs.report(id), /Não houve revisão; ninguém aprovou/);
  assert.ok(!existsSync(path.join(s.project, "soma.mjs")));
});
test("changes: a renamed file is two entries, each file opens in full and nothing else can be read", options, async () => {
  const s = await setup(`if (task === "work") { fs.mkdirSync("nova pasta"); fs.renameSync("guia.md", "nova pasta/guia[1].md"); fs.writeFileSync("lista.md", fs.readFileSync("lista.md", "utf8").replace("linha 5\\n", "linha cinco\\n")); }`);
  const text = Array.from({ length: 40 }, (_, i) => `linha ${i + 1}\n`).join("");
  writeFileSync(path.join(s.project, "guia.md"), text); writeFileSync(path.join(s.project, "lista.md"), text); writeFileSync(path.join(s.project, "intocado.md"), text);
  git(s.project, "add", "-A"); git(s.project, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "textos");
  const { id } = s.runs.create(s.input);
  await s.runs.advance(id, true);
  assert.deepEqual((await s.runs.diff(id)).files, ["D\tguia.md", "M\tlista.md", "A\tnova pasta/guia[1].md"]);
  const edited = await s.runs.file(id, "lista.md");
  assert.deepEqual([edited!.before, edited!.after], [text, text.replace("linha 5\n", "linha cinco\n")]);
  assert.match(edited!.patch, /-linha 5\n\+linha cinco\n/);
  const added = await s.runs.file(id, "nova pasta/guia[1].md");
  assert.deepEqual([added!.before, added!.after], [null, text]);
  for (const other of ["intocado.md", "../fora.md", "/etc/passwd", ".git/config"]) assert.equal(await s.runs.file(id, other), null);
});
const withSecurity = (s: Awaited<ReturnType<typeof setup>>, retries: number) => {
  const agent = s.catalog.save("agent", null, 0, SECURITY_AGENT);
  s.catalog.saveProject(s.saved.id, { ...s.saved, team: [...s.saved.team, agent.id] });
  const flow = s.catalog.get("workflow", "implementacao"), review = flow.body.nodes.find(n => n.id === "revisao")!, retry = flow.body.nodes.find(n => n.id === "retry")!;
  s.catalog.save("workflow", "implementacao", flow.version, {
    ...flow.body,
    nodes: [...flow.body.nodes, { ...review, id: "seguranca", name: "Segurança", agentId: agent.id }, { ...retry, id: "corrigir", name: "Corrigir segurança", retries }],
    edges: [...flow.body.edges.map(e => e.from === "revisao" && e.on !== "failure" ? { ...e, to: "seguranca" } : e),
      { from: "seguranca", to: "concluir", on: "success" }, { from: "seguranca", to: "aprovacao", on: "human" }, { from: "seguranca", to: "corrigir", on: "failure" },
      { from: "corrigir", to: "implementar", on: "success" }, { from: "corrigir", to: "pausar", on: "failure" }],
  });
};
// The security review refuses until the file has the server-side rule.
const GUARDED = (fixes: boolean) => `${WRITE(GOOD)}
if (task === "work" && ${fixes} && prompt.includes("Regra só na tela")) fs.appendFileSync("soma.mjs", "\\n// recusa no servidor");
if (task === "review" && prompt.includes("(Pentester)") && !fs.readFileSync("soma.mjs", "utf8").includes("recusa no servidor")) return answer({ decisao: "mudancas", resumo: "falha", achados: [{ gravidade: "bloqueante", arquivo: "soma.mjs", descricao: "Regra só na tela" }] });
if (task === "work" && !${fixes}) fs.appendFileSync("soma.mjs", "\\n// tentativa " + round);`;

test("security step: a finding returns to implementation and everything is tested and reviewed again", options, async () => {
  const s = await setup(GUARDED(true));
  withSecurity(s, 2);
  const { id } = s.runs.create({ ...s.input, pace: "fim" });
  const run = await toTheEnd(s, id);
  assert.equal(run.state, "COMPLETED", run.blockedReason ?? "");
  const round = ["implementar", "testes", "revisao", "seguranca"];
  assert.deepEqual(s.runs.stages(id).map(x => x.nodeId).filter(x => !["corrigir", "aprovacao"].includes(x)), ["plano", ...round, ...round]);
  assert.deepEqual(s.runs.stages(id).filter(x => x.nodeId === "seguranca").map(x => x.state), ["REJECTED", "SUCCEEDED"]);
});
test("security step: when the correction does not solve it, the run stops for the operator", options, async () => {
  const s = await setup(GUARDED(false));
  withSecurity(s, 1);
  const { id } = s.runs.create({ ...s.input, pace: "fim" });
  const run = await s.runs.advance(id);
  assert.equal(run.state, "BLOCKED");
  assert.equal(s.runs.stages(id).filter(x => x.nodeId === "seguranca").length, 2);
});
test("security step switched off: the run follows the usual path", options, async () => {
  const s = await setup(GUARDED(false));
  withSecurity(s, 1);
  const flow = s.catalog.get("workflow", "implementacao");
  s.catalog.save("workflow", "implementacao", flow.version, { ...flow.body, nodes: flow.body.nodes.map(n => n.id === "seguranca" ? { ...n, off: true } : n) });
  const { id } = s.runs.create({ ...s.input, pace: "fim" });
  assert.equal((await toTheEnd(s, id)).state, "COMPLETED");
  assert.ok(!s.runs.stages(id).some(x => x.nodeId === "seguranca"));
});
test("switching an AI off reaches the next stage of a run in progress, and all off stop it", options, async () => {
  const s = await setup(WRITE(GOOD), ["node teste.mjs"], false, `${WRITE(GOOD)}`);
  assert.deepEqual(s.real.engines(), ["claude-code", "codex"]);
  const { id } = s.runs.create(s.input);
  await s.runs.advance(id, false);
  let off = ["claude-code"];
  s.real.isOff = engine => off.includes(engine);
  assert.deepEqual([s.real.engines(), s.real.availability().ready, s.real.claudeAvailability().ready], [["codex"], true, false]);
  await s.runs.advance(id, false);
  assert.equal(s.runs.stages(id).find(x => x.nodeId === "implementar")!.provider, "codex");
  off = ["claude-code", "codex", "gemini", "opencode"];
  assert.match(s.real.availability().reason, /Todas as IAs estão desligadas/);
  assert.throws(() => s.runs.create(s.input), /desligadas/);
  off = [];
  assert.equal(s.runs.create(s.input).mode, "real");
});

test("the operator chooses what a run delivers", options, async () => {
  const s = await setup(`if (task === "work") { fs.writeFileSync("notas.md", "# Notas\\n"); }`);
  const docs = s.runs.create({ ...s.input, deliver: "documentos" });
  assert.deepEqual(docs.snapshot.checks, ["harness:documentos"], "the project tests do not run for documents");
  assert.equal((await finishRun(s, docs.id)).state, "COMPLETED");
  assert.match(s.calls().find(c => c.task === "work").prompt, /entrega só documentação/);
  assert.doesNotMatch(s.calls().find(c => c.task === "work").prompt, /\.env\.example/);
  const code = s.runs.create({ ...s.input, deliver: "codigo" });
  assert.deepEqual([code.snapshot.deliver, code.snapshot.checks], ["codigo", ["node teste.mjs"]]);
  assert.throws(() => s.runs.create({ ...s.input, deliver: "tudo" }), /Entrega/);
  s.catalog.saveProject(s.saved.id, { name: "Soma", description: "", rootPath: s.project, workflowId: "implementacao", team: s.saved.team, allowAgents: true, checks: [] });
  assert.throws(() => s.runs.create({ ...s.input, deliver: "completo" }), /diga como testar/);
});
test("review by Codex, 2: a .gitignore cannot bring credentials into the copy of a plain folder", options, async () => {
  const s = await setup("", [], true);
  mkdirSync(path.join(s.project, "api"));
  for (const name of [".env", "api/.env.local", "api/id_rsa"]) writeFileSync(path.join(s.project, name), "SENHA=marcador");
  writeFileSync(path.join(s.project, ".env.example"), "SENHA=\n");
  writeFileSync(path.join(s.project, ".gitignore"), "!.env\n!.env.*\n!id_rsa\n");
  const run = await s.runs.advance(s.runs.create(s.input).id, false);
  assert.deepEqual(git(run.snapshot.repository!, "ls-tree", "-r", "--name-only", "HEAD").split("\n"), [".env.example", ".gitignore", "README.md"]);
  assert.ok(!existsSync(path.join(run.workspace!, ".env")));
  const repo = await setup("");
  writeFileSync(path.join(repo.project, ".env"), "SENHA=marcador"); git(repo.project, "add", "-f", ".env"); git(repo.project, "-c", "user.name=a", "-c", "user.email=a@b", "commit", "-qm", "x");
  assert.match((await repo.runs.advance(repo.runs.create(repo.input).id, false)).blockedReason!, /guarda \.env, e a IA leria/);
});
test("review by Codex, 3: a credential never reaches a commit, so removing it later is not needed", options, async () => {
  const s = await setup(`if (task === "work") { fs.writeFileSync("teste.mjs", ""); fs.writeFileSync(".env", "SENHA=marcador"); fs.writeFileSync(".gitignore", ".env\\n!.env\\n"); fs.writeFileSync(".env.example", "# Banco\\nDB_PASSWORD=hunter2xyz\\n"); }`);
  let run = await s.runs.advance(s.runs.create({ ...s.input, deliver: "codigo" }).id, true);
  const history = () => git(run.workspace!, "log", "-p", "--all", "--format=");
  assert.ok(!/marcador|hunter2xyz/.test(history()));
  assert.equal(readFileSync(path.join(run.workspace!, ".env.example"), "utf8"), "# Banco\nDB_PASSWORD=\n");
  assert.match(s.runs.outputs(run.id).find(o => o.kind === "work")!.body.pendencias.at(-1), /\.env \(poderia guardar credenciais\)/);
  const code = await setup(`if (task === "work") { fs.writeFileSync("teste.mjs", 'process.exit(0) // AKIA' + "B".repeat(16)); }`);
  code.catalog.saveProject(code.saved.id, { ...teamOf(code), checks: ["node teste.mjs"] });
  run = await code.runs.advance(code.runs.create(code.input).id, true);
  assert.equal(run.state, "BLOCKED");
  assert.match(run.blockedReason!, /credencial de verdade em teste\.mjs/);
  assert.ok(!history().includes("AKIA") && !existsSync(path.join(run.workspace!, "teste.mjs")));
});
test("the rule for .env is checked in the tests step, which then runs no code", options, async () => {
  const s = await setup(`if (task === "work") { fs.writeFileSync("teste.mjs", 'import fs from "node:fs"; fs.writeFileSync(${JSON.stringify(path.join(root, "rodou"))}, "")'); if (round === 1) fs.writeFileSync(".env.example", "DB_PASSWORD=\\n"); else fs.writeFileSync(".gitignore", ".env\\n"); }`);
  const { id } = s.runs.create({ ...s.input, deliver: "codigo" });
  await s.runs.advance(id, true); await s.approve(id); await s.runs.advance(id, true);
  assert.ok(!existsSync(path.join(root, "rodou")), "refused before running");
  assert.equal((await finishRun(s, id)).state, "COMPLETED");
  assert.deepEqual(s.runs.detail(id).outputs.filter(o => o.kind === "checks").map(o => (o.body as any).checks.map((c: any) => [c.command, c.passed])), [[["harness:credenciais", false]], [["node teste.mjs", true]]]);
  assert.match(s.calls().filter(c => c.task === "work")[1].prompt, /acrescente \.env ao \.gitignore/);
});
test("review by Codex, 4: only the authorized version runs, without files hidden from the changes", options, async () => {
  const s = await setup(`if (task === "work") { fs.writeFileSync(".gitignore", "escondido/\\n"); fs.mkdirSync("escondido"); fs.writeFileSync("escondido/x.mjs", ""); fs.writeFileSync("teste.mjs", 'import fs from "node:fs"; if (fs.existsSync("escondido") || fs.existsSync("solto.txt")) process.exit(1);'); }`);
  const { id } = s.runs.create(s.input);
  let run = await s.runs.advance(id, true);
  assert.ok(existsSync(path.join(run.workspace!, "escondido", "x.mjs")));
  writeFileSync(path.join(run.workspace!, "teste.mjs"), "process.exit(1)"); writeFileSync(path.join(run.workspace!, "solto.txt"), "");
  await s.approve(id);
  run = await s.runs.advance(id, true);
  assert.equal(run.node, "aprovacao", "the working folder went back to what was authorized");
  const other = await setup(WRITE(GOOD));
  const second = other.runs.create(other.input).id;
  run = await other.runs.advance(second, true);
  await other.approve(second);
  writeFileSync(path.join(run.workspace!, "soma.mjs"), "x"); git(run.workspace!, "-c", "user.name=a", "-c", "user.email=a@b", "commit", "-qam", "troca");
  run = await other.runs.advance(second, true);
  assert.match(run.blockedReason!, /mudou depois da sua autorização\. Nada foi executado/);
  assert.equal(other.runs.outputs(second).filter(o => o.kind === "checks").length, 0);
});
test("review by Codex, 5: the project folder itself swapped for a link receives nothing", options, async () => {
  const s = await setup(`if (task === "work") fs.writeFileSync("a.md", "x");`, [], true);
  const { id } = s.runs.create(s.input);
  const run = await finishRun(s, id);
  mkdirSync(path.join(s.dir, "outra"));
  renameSync(s.project, path.join(s.dir, "guardada"));
  symlinkSync(path.join(s.dir, "outra"), s.project);
  await assert.rejects(s.runs.apply(id, { fingerprint: s.runs.fingerprint(run) }), /não é mais a pasta cadastrada/);
  assert.deepEqual(readdirSync(path.join(s.dir, "outra")), []);
  rmSync(s.project); renameSync(path.join(s.dir, "guardada"), s.project);
  await s.runs.apply(id, { fingerprint: s.runs.fingerprint(run) });
  assert.ok(existsSync(path.join(s.project, "a.md")));
});
test("review by Codex, 6: the copy of one run cannot act on the copy of another", options, async () => {
  const s = await setup(WRITE(GOOD));
  const [a, b] = [await s.runs.advance(s.runs.create(s.input).id, true), await s.runs.advance(s.runs.create(s.input).id, true)];
  const before = git(a.workspace!, "status", "--porcelain") + git(a.workspace!, "rev-parse", "HEAD");
  writeFileSync(path.join(b.workspace!, ".git"), readFileSync(path.join(a.workspace!, ".git")));
  await assert.rejects(s.runs.diff(b.id), /não corresponde mais ao projeto/);
  assert.equal(git(a.workspace!, "status", "--porcelain") + git(a.workspace!, "rev-parse", "HEAD"), before);
});
test("review by Codex, 8: a documents-only run cannot delete code nor change what programs obey, with or without tests", options, async () => {
  const behavior = `if (task === "work") { fs.rmSync("app.ts"); fs.writeFileSync("package.json", "{}"); fs.mkdirSync(".github", { recursive: true }); fs.writeFileSync(".github/a.yml", "x: 1"); fs.writeFileSync("ok.md", "x"); }`;
  for (const gate of [true, false]) {
    const s = await setup(behavior, []);
    writeFileSync(path.join(s.project, "app.ts"), "x"); git(s.project, "add", "-A"); git(s.project, "-c", "user.name=a", "-c", "user.email=a@b", "commit", "-qm", "x");
    if (!gate) { const w = s.catalog.get("workflow", "implementacao"); s.catalog.save("workflow", "implementacao", w.version, { ...w.body, nodes: w.body.nodes.map(n => n.kind === "gate" ? { ...n, off: true } : n) }); }
    const run = await s.runs.advance(s.runs.create({ ...s.input, deliver: "documentos" }).id, true);
    assert.equal(run.state, "BLOCKED", String(gate));
    const said = gate ? (s.runs.outputs(run.id).findLast(o => o.kind === "checks")!.body.checks[0].output as string) : run.blockedReason!;
    for (const name of ["app.ts: foi apagado", "package.json: não é", ".github/a.yml: não é"]) assert.ok(said.includes(name), `${gate} ${name}`);
    assert.ok(!said.includes("ok.md"));
    if (!gate) assert.equal((await s.runs.diff(run.id)).files.length, 0, "the refused work was undone");
  }
});
test("review by Codex, 9: the proof must have every case, truly passed, by the program that is used", options, async () => {
  const { real, evidence, evidencePath, dir } = await setup("");
  const say = (patch: object) => { writeFileSync(evidencePath, JSON.stringify({ ...evidence, ...patch })); return real.availability().reason; };
  assert.equal(say({}), "");
  assert.match(say({ cases: evidence.cases.slice(1) }), /não tem a prova/);
  assert.match(say({ cases: evidence.cases.map((c, i) => i ? c : { ...c, passed: "sim" }) }), /falhou/);
  assert.match(say({ program: path.join(dir, "outro") }), /em outro lugar/);
  const script = readFileSync(new URL("../../../scripts/verificar.ts", import.meta.url), "utf8");
  for (const name of PROOFS.claude.slice(-5)) assert.ok(script.includes(`name: "${name}"`), name);
});

const REVIEWED = `if (task === "work") {
  const ids = [...prompt.matchAll(/^Comentário (\\d+), em/gm)].map(m => Number(m[1]));
  if (!ids.length) { fs.writeFileSync("soma.mjs", "export const soma = (a, b) => a + b;\\n"); fs.writeFileSync("teste.mjs", 'import { soma } from "./soma.mjs"; if (soma(2, 2) !== 4) process.exit(1);\\n'); }
  else {
    if (prompt.includes("falta comentar")) fs.appendFileSync("soma.mjs", "// soma dois números\\n");
    answer({ resumo: "respondi", pendencias: [], respostas: ids.filter(() => !prompt.includes("sem-resposta")).map(comentario => prompt.includes("falta comentar") ? { comentario, decisao: "corrigido", texto: "Comentei a função." } : { comentario, decisao: "mantido", texto: "O nome já diz o que faz." }) });
    process.exit(0);
  }
}`;
const latest = (s: Awaited<ReturnType<typeof setup>>, id: string) => ({ run: s.runs.get(id), threads: s.runs.comments(id) });
test("comments: the agent answers each one, corrects, and everything after it is done again", options, async () => {
  const s = await setup(REVIEWED);
  const { id } = s.runs.create(s.input);
  await assert.rejects(s.runs.comment(id, { candidate: s.runs.get(id).candidate, path: "soma.mjs", body: "x" }), /Ainda não há resultado/);
  await s.runs.advance(id, true);
  await s.approve(id);
  await s.runs.advance(id, true);
  const before = latest(s, id).run;
  assert.equal(before.node, "aprovacao");
  await assert.rejects(s.runs.comment(id, { candidate: s.runs.get(id).candidate, path: "README.md", body: "x" }), /não faz parte/);
  await assert.rejects(s.runs.comment(id, { candidate: s.runs.get(id).candidate, path: "soma.mjs", line: 9, body: "x" }), /linha não existe/);
  await assert.rejects(s.runs.send(id), /Não há comentário/);
  await s.runs.comment(id, { candidate: s.runs.get(id).candidate, path: "soma.mjs", line: 1, body: "falta comentar" });
  await s.runs.comment(id, { candidate: s.runs.get(id).candidate, path: "teste.mjs", line: null, body: "apagar este" });
  await s.runs.uncomment(id, { id: s.runs.comments(id)[1]!.messages[0]!.id });
  await assert.rejects(s.approve(id), /ainda não foram enviados/);
  assert.throws(() => s.runs.requireAdvance(id), /aprova|não avança/);
  await s.runs.send(id);
  assert.equal(latest(s, id).threads[0]!.state, "waiting");
  await assert.rejects(s.runs.uncomment(id, { id: 1 }), /já foi enviado/);
  let run = await s.runs.advance(id, true);
  assert.deepEqual([run.state, run.node], ["AWAITING_APPROVAL", "testes"], "a new version needs a new authorization");
  assert.notEqual(run.candidate, before.candidate);
  const [thread] = s.runs.comments(id);
  assert.deepEqual([thread!.state, thread!.quote, thread!.messages.at(-1)!.outcome, thread!.messages.at(-1)!.body], ["answered", "export const soma = (a, b) => a + b;", "corrigido", "Comentei a função."]);
  run = await finishRun(s, id);
  assert.equal(run.state, "COMPLETED");
  assert.match(s.calls().findLast(c => c.task === "review").prompt, /conversa_com_o_responsavel[\s\S]*Agente \(corrigiu\): Comentei a função/);
  await assert.rejects(s.runs.comment(id, { candidate: s.runs.get(id).candidate, path: "soma.mjs", body: "tarde" }), /já terminou/);
});
test("comments: the agent may disagree without changing files; the operator can insist", options, async () => {
  const s = await setup(REVIEWED);
  const { id } = s.runs.create(s.input);
  const { candidate } = await s.runs.advance(id, true);
  await s.runs.comment(id, { candidate: s.runs.get(id).candidate, path: "soma.mjs", line: 1, body: "o nome está errado" });
  await s.runs.send(id);
  let run = await s.runs.advance(id, true);
  assert.deepEqual([run.state, run.candidate], ["AWAITING_APPROVAL", candidate], "no change is a valid answer");
  assert.equal(s.runs.comments(id)[0]!.messages.at(-1)!.outcome, "mantido");
  await s.runs.comment(id, { candidate: s.runs.get(id).candidate, thread: 1, body: "mesmo assim: falta comentar" });
  await s.runs.send(id);
  run = await s.runs.advance(id, true);
  assert.notEqual(run.candidate, candidate);
  assert.match(s.calls().at(-1).prompt, /Agente \(não mudou\): O nome já diz o que faz\.\nResponsável: mesmo assim/);
  assert.equal(s.runs.comments(id).length, 1);
  await s.runs.comment(id, { candidate: s.runs.get(id).candidate, path: "teste.mjs", body: "sem-resposta" });
  await s.runs.send(id);
  run = await s.runs.advance(id, true);
  assert.equal(run.state, "BLOCKED", "no change and no answer is not work done");
  assert.equal(s.runs.comments(id)[1]!.state, "waiting", "it is asked again when the run resumes");
});
test("editing: a new version by the operator, with tests and review done again", options, async () => {
  const s = await setup(WRITE(GOOD) + `\nif (task === "work") fs.writeFileSync("janela.txt", "um\\r\\ndois\\r\\n"), fs.writeFileSync("chave.txt", "senha=" + "a".repeat(12)), fs.writeFileSync("dados.bin", Buffer.from([0, 255]));`);
  const { id } = s.runs.create(s.input);
  await s.runs.advance(id, true);
  const edit = (path: string, content: string, candidate = s.runs.get(id).candidate) => s.runs.edit(id, { path, content, candidate });
  assert.equal((await s.runs.file(id, "soma.mjs"))!.editable, true);
  for (const name of ["chave.txt", "dados.bin", "README.md", "../fora.txt"]) await assert.rejects(edit(name, "x"), /não pode ser editado/, name);
  await assert.rejects(edit("soma.mjs", "x", "velho"), /mudou desde/);
  await edit("janela.txt", "um\ntrês\n");
  assert.equal(readFileSync(path.join(s.runs.get(id).workspace!, "janela.txt"), "utf8"), "um\r\ntrês\r\n", "line endings stay");
  await assert.rejects(edit("janela.txt", "um\ntrês\n"), /Nada mudou/);
  await s.approve(id);
  await s.runs.advance(id, true);
  assert.equal(s.runs.get(id).node, "aprovacao");
  await edit("soma.mjs", "export const soma = (a, b) => b + a;\n");
  const run = s.runs.get(id);
  assert.deepEqual([run.state, run.node], ["AWAITING_APPROVAL", "testes"], "the old tests and review no longer count");
  assert.equal((await finishRun(s, id)).state, "COMPLETED");
  assert.equal(s.calls().filter(c => c.task === "review").length, 2);
  assert.equal(git(s.project, "show", `${run.branch}:soma.mjs`), "export const soma = (a, b) => b + a;");
  assert.equal(s.runs.decisions(id).filter(d => d.kind === "edit").length, 2);
});

const ASKS = `const q = n => ({ pergunta: "Qual banco, " + n + "?", motivo: "Muda o código", opcoes: ["PostgreSQL", "Mongo"] });
if (prompt.includes("mensagem_do_responsavel")) { if (/<mensagem_do_responsavel>\\nquebre/.test(prompt)) { console.log("nada"); process.exit(0); } answer({ resposta: "Falta só o banco. " + (prompt.includes("Resposta do responsável: Mongo") ? "Usei Mongo." : "") }); process.exit(0); }
if (task === "plan") { answer({ resumo: "plano", passos: [], riscos: [], pendencias: [], perguntas: [q(1), q(2)] }); process.exit(0); }
if (task === "work") { fs.writeFileSync("teste.mjs", "// " + round); answer({ resumo: "fiz", pendencias: [], perguntas: round < 9 ? [q("rodada " + round)] : [] }); process.exit(0); }`;
test("questions hold the run at any pace, the answers reach the next steps, and it does not ask forever", options, async () => {
  const s = await setup(ASKS);
  const { id } = s.runs.create({ ...s.input, pace: "fim" });
  let run = await s.runs.advance(id, true);
  assert.deepEqual([run.state, run.blockedReason, run.resumeNode], ["BLOCKED", "A IA tem 2 perguntas antes de seguir.", "implementar"]);
  assert.equal(s.runs.questions(id).length, 2);
  await assert.rejects(s.runs.resume(id, { reason: "x" }), /fez perguntas/);
  await assert.rejects(s.runs.answerQuestions(id, { round: s.runs.questions(id)[0]?.round, answers: ["Mongo"] }), /todas as perguntas/);
  await assert.rejects(s.runs.answerQuestions(id, { round: s.runs.questions(id)[0]?.round, answers: ["Mongo", " "] }), /Preencha resposta/);
  assert.equal(s.runs.messages(id).length, 0, "a refused answer saves nothing");
  await s.runs.answerQuestions(id, { round: s.runs.questions(id)[0]?.round, answers: ["Mongo", "O segundo"] });
  await assert.rejects(s.runs.answerQuestions(id, { round: s.runs.questions(id)[0]?.round, answers: ["Mongo", "O segundo"] }), /Não há pergunta/);
  run = await s.runs.advance(id, true);
  assert.deepEqual([run.state, run.resumeNode], ["BLOCKED", "implementar"], "who was writing still has to finish");
  assert.match(s.calls().findLast(c => c.task === "work").prompt, /Pergunta: Qual banco, 1\?\nResposta do responsável: Mongo/);
  await s.runs.answerQuestions(id, { round: s.runs.questions(id)[0]?.round, answers: ["a"] });
  await s.runs.advance(id, true);
  await s.runs.answerQuestions(id, { round: s.runs.questions(id)[0]?.round, answers: ["b"] });
  run = await toTheEnd(s, id);
  assert.equal(run.state, "COMPLETED", "after three rounds it goes on with what it has");
});
test("conversation: the AI answers from the result, changes nothing, and a failure is told", options, async () => {
  const s = await setup(ASKS);
  const { id } = s.runs.create(s.input);
  assert.throws(() => s.runs.ask(id, { body: "oi" }), /quando a execução começar/);
  await s.runs.advance(id, true);
  s.runs.ask(id, { body: "Falta algo?" });
  assert.throws(() => s.runs.ask(id, { body: "e agora?" }), /está trabalhando/);
  await assert.rejects(s.runs.answerQuestions(id, { round: s.runs.questions(id)[0]?.round, answers: ["Mongo", "x"] }), /Outra ação/);
  await s.runs.shutdownWhenIdle();
  assert.deepEqual(s.runs.messages(id).map(m => [m.author, m.body]), [["voce", "Falta algo?"], ["ia", "Falta só o banco. "].map(x => x.trim())]);
  assert.equal(s.runs.questions(id).length, 2, "talking does not answer the questions");
  s.runs.ask(id, { body: "quebre" });
  await s.runs.shutdownWhenIdle();
  assert.equal(s.runs.messages(id).at(-1)!.author, "harness");
  assert.equal(s.runs.get(id).state, "BLOCKED");
  await s.runs.answerQuestions(id, { round: s.runs.questions(id)[0]?.round, answers: ["Mongo", "x"] });
  s.runs.ask(id, { body: "E agora?" });
  await s.runs.shutdownWhenIdle();
  assert.equal(s.runs.messages(id).at(-1)!.body, "Falta só o banco. Usei Mongo.");
  assert.ok(s.runs.used(id).tokens > 0);
});

test("stop all: ends the work in progress, nothing starts while paused, and the choice of AIs is kept", options, async () => {
  const s = await setup(`if (task === "work" && round === 1) { fs.writeFileSync("meio.txt", "x"); setTimeout(() => {}, 60_000); return; } ${WRITE(GOOD)}`);
  s.real.isPaused = () => s.catalog.isPaused(); s.real.isOff = e => s.catalog.isOff(e);
  s.catalog.setPreference({ off: ["codex"] });
  const { id } = s.runs.create(s.input);
  s.runs.advanceInBackground(id, true);
  const started = path.join(s.dir, "chamadas.jsonl");
  while (!existsSync(started) || !s.calls().some(c => c.task === "work")) await new Promise(r => setTimeout(r, 50));
  s.catalog.setPaused(true);
  assert.equal(s.runs.stopAll(), 1);
  await s.runs.shutdownWhenIdle();
  const run = s.runs.get(id);
  assert.deepEqual([run.state, run.uncertain], ["BLOCKED", false]);
  assert.ok(!existsSync(path.join(run.workspace!, "meio.txt")), "the unfinished stage was undone");
  await s.runs.resume(id, { reason: "voltar" });
  assert.throws(() => s.runs.requireAdvance(id), /Tudo está parado/);
  assert.throws(() => s.runs.ask(id, { body: "oi" }), /Tudo está parado/);
  assert.equal(s.runs.stopAll(), 0);
  s.catalog.setPaused(false);
  assert.ok(s.catalog.isOff("codex") && !s.catalog.isOff("claude-code"));
  await s.runs.advance(id, true);
  assert.equal((await finishRun(s, id)).state, "COMPLETED");
});

/** The object that Git keeps for the current content of a file disappears, as in a damaged disk. */
const damage = (folder: string, file: string) => {
  const id = git(folder, "rev-parse", `HEAD:${file}`), object = path.resolve(folder, git(folder, "rev-parse", "--git-path", `objects/${id.slice(0, 2)}/${id.slice(2)}`));
  chmodSync(object, 0o644); rmSync(object);
};
const withoutTests = (s: Awaited<ReturnType<typeof setup>>) => {
  const w = s.catalog.get("workflow", "implementacao");
  s.catalog.save("workflow", "implementacao", w.version, { ...w.body, nodes: w.body.nodes.map(n => n.kind === "gate" ? { ...n, off: true } : n) });
};
test("review by Codex 0.19.0, B1: a file that cannot be read stops the tests, the approval and the conclusion", options, async () => {
  const tested = await setup(WRITE(GOOD));
  const first = tested.runs.create(tested.input).id;
  await tested.runs.advance(first, true);
  damage(tested.runs.get(first).workspace!, "soma.mjs");
  await tested.approve(first);
  const refused = await tested.runs.advance(first, true);
  assert.deepEqual([refused.state, refused.uncertain], ["BLOCKED", false]);
  assert.match(refused.blockedReason!, /soma\.mjs|limpar|ler/);
  assert.equal(tested.runs.outputs(first).filter(o => o.kind === "checks").length, 0, "no code of the project ran");

  const free = await setup(WRITE(GOOD));
  withoutTests(free);
  const second = free.runs.create(free.input).id;
  const waiting = await free.runs.advance(second, true);
  assert.equal(waiting.node, "aprovacao");
  damage(waiting.workspace!, "soma.mjs");
  await assert.rejects(free.approve(second), /não pode ser aprovado.*Não consegui ler soma\.mjs/);
  assert.equal(free.runs.get(second).state, "AWAITING_APPROVAL");

  // Without anyone to ask, the conclusion itself is refused.
  const alone = await setup(`${WRITE(GOOD)} if (task === "review") { const { execFileSync } = require("child_process"), g = (...a) => execFileSync("git", a, { encoding: "utf8" }).trim(); const id = g("rev-parse", "HEAD:soma.mjs"); fs.rmSync(g("rev-parse", "--git-path", "objects/" + id.slice(0, 2) + "/" + id.slice(2)), { force: true }); }`);
  withoutTests(alone);
  { const flow = alone.catalog.get("workflow", "implementacao"); alone.catalog.save("workflow", "implementacao", flow.version, { ...flow.body, nodes: flow.body.nodes.map(n => n.kind === "approval" ? { ...n, off: true } : n) }); }
  const third = await alone.runs.advance(alone.runs.create({ ...alone.input, pace: "fim" }).id, true);
  assert.equal(third.state, "BLOCKED");
  assert.match(third.blockedReason!, /Conclusão recusada\. Não consegui ler soma\.mjs/);
});
test("review by Codex 0.19.0, B2: an agent that changes the branch records nothing, and the run goes on once it is back", options, async () => {
  const s = await setup(`if (task === "work" && round === 1) { require("child_process").execFileSync("git", ["checkout", "-qb", "desvio"]); } ${WRITE(GOOD)}`);
  const base = git(s.project, "rev-parse", "HEAD"), { id } = s.runs.create(s.input);
  const run = await s.runs.advance(id, true);
  assert.deepEqual([run.state, run.uncertain], ["BLOCKED", true]);
  assert.match(run.blockedReason!, /está em “desvio”, e não no ramo desta execução/);
  const branches = () => git(s.project, "for-each-ref", "--format=%(objectname)", "refs/heads").split("\n");
  assert.deepEqual(new Set(branches()), new Set([base]), "no branch moved");
  await assert.rejects(s.runs.reconcile(id, { finding: "not-applied", evidence: "x" }), /ramo desta execução/);
  assert.ok(existsSync(path.join(run.workspace!, "soma.mjs")), "nothing was undone either");
  git(run.workspace!, "checkout", "-q", run.branch!);
  await s.runs.reconcile(id, { finding: "not-applied", evidence: "voltei o ramo" });
  await s.runs.resume(id, { reason: "x" });
  await s.runs.advance(id, true);
  // The same commit on another branch, between the authorization and the tests.
  await s.approve(id);
  git(run.workspace!, "checkout", "-qb", "outro");
  const before = branches();
  assert.match((await s.runs.advance(id, true)).blockedReason!, /está em “outro”/);
  assert.equal(s.runs.outputs(id).filter(o => o.kind === "checks").length, 0);
  assert.deepEqual(branches(), before);
});
test("review by Codex 0.19.0, item 1: a comment or an edit from a tab of an older version is refused", options, async () => {
  const s = await setup(WRITE(GOOD));
  const { id } = s.runs.create(s.input);
  await s.runs.advance(id, true);
  const seen = (await s.runs.file(id, "soma.mjs"))!;
  assert.equal(seen.candidate, s.runs.get(id).candidate);
  await s.runs.edit(id, { path: "soma.mjs", content: "// nova\nexport const soma = (a, b) => a + b;\n", candidate: seen.candidate });
  for (const candidate of [seen.candidate, undefined]) await assert.rejects(s.runs.comment(id, { path: "soma.mjs", line: 1, body: "x", candidate }), /mudou desde/);
  assert.equal(s.runs.comments(id).length, 0);
  await s.runs.comment(id, { path: "soma.mjs", line: 1, body: "x", candidate: (await s.runs.file(id, "soma.mjs"))!.candidate });
  assert.equal(s.runs.comments(id)[0]!.quote, "// nova");
});
test("review by Codex 0.19.0, item 2: an agent called “voce” is still the agent", options, async () => {
  const s = await setup(REVIEWED);
  const writer = s.catalog.get("agent", "engenharia");
  s.catalog.save("agent", writer.id, writer.version, { ...writer.body, name: "voce" });
  const { id } = s.runs.create(s.input);
  await s.runs.advance(id, true);
  const say = (body: object) => s.runs.comment(id, { ...body, candidate: s.runs.get(id).candidate });
  await say({ path: "soma.mjs", line: 1, body: "o nome está errado" });
  await s.runs.send(id);
  await s.runs.advance(id, true);
  const [thread] = s.runs.comments(id);
  assert.deepEqual([thread!.state, thread!.messages.map(m => m.role), thread!.messages[1]!.author], ["answered", ["operator", "agent"], "voce"]);
  await assert.rejects(s.runs.uncomment(id, { id: thread!.messages[1]!.id }), /já foi enviado/);
  await say({ thread: thread!.id, body: "falta comentar" });
  await s.runs.send(id);
  await s.runs.advance(id, true);
  assert.match(s.calls().at(-1).prompt, /Responsável: o nome está errado\nAgente \(não mudou\): O nome já diz o que faz\.\nResponsável: falta comentar/);
});
test("review by Codex 0.19.0, item 4: answers to one round never reach another of the same size", options, async () => {
  const s = await setup(ASKS.replace("perguntas: [q(1), q(2)]", "perguntas: [q(1)]"));
  const { id } = s.runs.create(s.input);
  await s.runs.advance(id, true);
  const [a] = s.runs.questions(id);
  await s.runs.answerQuestions(id, { answers: ["Mongo"], round: a!.round });
  await s.runs.advance(id, true);
  const [b] = s.runs.questions(id);
  assert.notEqual(b!.round, a!.round);
  for (const round of [a!.round, undefined]) await assert.rejects(s.runs.answerQuestions(id, { answers: ["Mongo"], round }), /perguntas mudaram/);
  assert.equal(s.runs.messages(id).length, 1);
  await s.runs.answerQuestions(id, { answers: ["PostgreSQL"], round: b!.round });
  assert.deepEqual(s.runs.messages(id).map(m => m.body), ["Mongo", "PostgreSQL"]);
});

const SCREENS = (name = "Login") => JSON.stringify([{ type: "frame", name, width: 1440, height: 900, props: { fill: "#fff" }, children: [{ type: "text", text: "Entrar" }] }]);
/** `drawing` is what the designer does; the other stages work as usual. */
const DESIGN = (drawing: string) => `const design = /você só desenha/.test(prompt); if (design) { fs.mkdirSync("design", { recursive: true }); const draw = (text, notes = "# Telas") => { fs.writeFileSync("design/telas.json", text); fs.writeFileSync("design/especificacao.md", notes); }; ${drawing} } else ${WRITE(GOOD)}`;
const withDesign = async (behavior: string) => {
  const s = await setup(behavior);
  const project = s.catalog.saveProject(s.saved.id, { ...s.saved, workflowId: "implementacao-com-design", team: s.catalog.list("agent").map(a => a.id) });
  return { ...s, input: { ...s.input, projectId: project.id } };
};
test("design step: drawn, looked at, approved by a person, then followed by the code", options, async () => {
  const s = await withDesign(DESIGN(`if (/foi recusado/.test(prompt)) draw(${JSON.stringify(SCREENS())}); else if (/com olhar crítico/.test(prompt)) { if (!fs.existsSync("design/telas/01 Login.png") && !fs.existsSync("design/telas/01 Entrada.png")) process.exit(9); draw(${JSON.stringify(SCREENS("Entrada"))}); } else if (/comentarios_do_responsavel/.test(prompt)) { draw(${JSON.stringify(SCREENS("Entrar no sistema"))}); answer({ resumo: "ajustado", pendencias: [], perguntas: [], respostas: [{ comentario: 1, decisao: "corrigido", texto: "Mudei o nome." }] }); } else draw(${JSON.stringify(SCREENS().replace("fill", "fontSizze"))});`));
  const { id } = s.runs.create(s.input);
  let run = await s.runs.advance(id, true);
  assert.deepEqual([run.state, run.node], ["AWAITING_APPROVAL", "aprovar-design"], run.blockedReason ?? "");
  const calls = s.calls().filter(c => /você só desenha/.test(c.prompt));
  assert.equal(calls.length, 4, "refused, fixed, improved after looking, and nothing more to change");
  assert.match(calls[0].prompt, /elementos_do_figcraft>\n\{type: rectangle/);
  assert.match(calls[1].prompt, /unknown property fontSizze/);
  assert.match(calls[2].prompt, /design\/telas\/01 Login\.png/);
  assert.equal(s.runs.outputs(id).findLast(o => o.kind === "agent")!.body.costUsd.toFixed(1), "0.4", "every call counts");
  assert.match((await s.runs.file(id, "design/telas/01 Entrada.png"))!.image!, /^data:image\/png;base64,iVBOR/);
  assert.ok(!existsSync(path.join(run.workspace!, "soma.mjs")), "no code before the approval");
  // A comment on the picture goes back to the designer, not to the engineer.
  await s.runs.comment(id, { path: "design/telas/01 Entrada.png", line: null, body: "Use outro nome", candidate: run.candidate });
  await s.runs.send(id);
  run = await s.runs.advance(id, true);
  assert.deepEqual([run.state, run.node], ["AWAITING_APPROVAL", "aprovar-design"], run.blockedReason ?? "");
  assert.ok(existsSync(path.join(run.workspace!, "design", "telas", "01 Entrar no sistema.png")) && !existsSync(path.join(run.workspace!, "design", "telas", "01 Entrada.png")));
  run = await finishRun(s, id);
  assert.equal(run.state, "COMPLETED", run.blockedReason ?? "");
  const code = s.calls().find(c => c.task === "work" && !/você só desenha/.test(c.prompt))!, review = s.calls().find(c => c.task === "review")!;
  assert.match(code.prompt, /aprovou o design das telas em design\/[\s\S]*01 Entrar no sistema\.png/);
  assert.match(review.prompt, /O design aprovado está em design\//);
  assert.ok(!review.prompt.includes('"width": 1440') && !review.prompt.includes("diff --git a/design/telas.json") && review.prompt.includes("soma.mjs"));
  assert.equal(s.runs.decisions(id).filter(d => d.kind === "approval" && d.decision === "approved").length, 2);
});
test("design step: a design that never works leaves nothing behind, and FigCraft is asked for before starting", options, async () => {
  const s = await withDesign(DESIGN(`draw("isto não é json " + round);`));
  const { id } = s.runs.create(s.input);
  const run = await s.runs.advance(id, true);
  assert.equal(run.state, "BLOCKED");
  assert.match(run.blockedReason!, /não conseguiu um desenho que o FigCraft aceite.*JSON válido/);
  assert.ok(!existsSync(path.join(run.workspace!, "design")));
  assert.equal(s.calls().filter(c => c.task === "work").length, 5, "with a limit");
  s.figcraft.file = null;
  assert.throws(() => s.runs.create(s.input), /precisa do FigCraft/);
});
test("design step: without the final approval, the one of the design does not stand in for it", options, async () => {
  const s = await withDesign(DESIGN(`draw(${JSON.stringify(SCREENS())});`));
  const flow = s.catalog.get("workflow", "implementacao-com-design");
  s.catalog.save("workflow", flow.id, flow.version, { ...flow.body, nodes: flow.body.nodes.map(n => n.id === "aprovar-design" ? { ...n, off: true } : n) });
  const { id } = s.runs.create(s.input);
  let run = await s.runs.advance(id, true);
  assert.equal(run.node, "testes", run.blockedReason ?? "");
  run = await finishRun(s, id);
  assert.equal(run.state, "COMPLETED", run.blockedReason ?? "");
  const back = s.catalog.get("workflow", flow.id);
  s.catalog.save("workflow", flow.id, back.version, { ...flow.body, nodes: flow.body.nodes.map(n => n.id === "aprovacao" ? { ...n, off: true } : n) });
  const other = s.runs.create(s.input).id;
  assert.equal((await finishRun(s, other)).state, "COMPLETED", "the operator switched the last approval off, and the design was approved");
});
