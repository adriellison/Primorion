import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { openDatabase } from "../persistence/database.ts";
import { createBackup, restoreBackup } from "./backup.ts";
import { Catalog } from "./registry.ts";
import { AGENT_MODELS, SECURITY_AGENT } from "./templates.ts";

const computer = () => { const db = openDatabase(":memory:"); const catalog = new Catalog(db, () => 1); catalog.seed(); return { db, catalog }; };
const copy = (value: unknown) => JSON.parse(JSON.stringify(value));

test("backup: a new computer gets everything back, twice changes nothing", t => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "harness-backup-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const name of ["um", "dois", "some"]) mkdirSync(path.join(dir, name));
  const a = computer();
  const agent = a.catalog.save("agent", null, 0, SECURITY_AGENT);
  const flow = a.catalog.get("workflow", "implementacao");
  a.catalog.save("workflow", "implementacao", 1, { ...flow.body, name: "Meu fluxo" });
  const project = a.catalog.saveProject(null, { name: "Um", rootPath: path.join(dir, "um"), workflowId: "implementacao", team: [agent.id], allowAgents: true, checks: ["node -v"], parts: [{ name: "API", kind: "back", path: path.join(dir, "dois"), checks: [] }] });
  a.catalog.createModule(project.id, { name: "Conta", description: "x", targets: [{ kind: "back", partId: project.parts[0]!.id }] });
  a.catalog.archiveProject(a.catalog.saveProject(null, { name: "Sem pasta", rootPath: path.join(dir, "some"), workflowId: "implementacao", team: [] }).id, true);
  a.catalog.setPreference({ off: ["codex"], closed: ["diag-agent"] });
  const file = copy(createBackup(a.catalog, "1.0.0", 5));
  rmSync(path.join(dir, "some"), { recursive: true });

  const b = computer();
  const first = restoreBackup(b.db, b.catalog, file);
  assert.deepEqual([first.added, first.updated, first.skipped.length], [2, 1, 1]);
  assert.match(first.skipped[0]!, /Projeto “Sem pasta”/);
  const back = b.catalog.project(project.id);
  assert.deepEqual([back.name, back.team, back.checks, back.parts[0]!.id, back.allowAgents], ["Um", [agent.id], ["node -v"], project.parts[0]!.id, false], "agents need permission again");
  assert.equal(b.catalog.modules(project.id)[0]!.targets[0]!.partId, project.parts[0]!.id);
  assert.deepEqual([b.catalog.get("workflow", "implementacao").version, b.catalog.isOff("codex"), b.catalog.settings().closed], [2, true, "diag-agent"]);
  const second = restoreBackup(b.db, b.catalog, file);
  assert.deepEqual([second.added, second.updated], [0, 0]);
  assert.equal(b.catalog.modules().length, 1);
});
test("backup: foreign, newer and damaged files are refused or reported, and nothing else is lost", () => {
  const { db, catalog } = computer();
  assert.throws(() => restoreBackup(db, catalog, { a: 1 }), /não é um backup/);
  const file = copy(createBackup(catalog, "1.0.0", 5));
  assert.throws(() => restoreBackup(db, catalog, { ...file, schema: 2 }), /versão mais nova/);
  file.items.agent[0].body.name = "";
  file.items.skill[0].body.description = "mudou";
  file.items.agent.push({ id: "../fora", body: file.items.agent[1].body });
  file.settings.theme = "roxo";
  const result = restoreBackup(db, catalog, file);
  assert.deepEqual([result.added, result.updated, result.skipped.length], [0, 1, 3]);
  assert.equal(catalog.settings().theme, "system");
  assert.equal(catalog.list("agent").length, 5);
});
test("review by Codex, 12 and 13: no known key leaves in a backup, and repeated folder names are refused whole", t => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "harness-backup-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const name of ["um", "dois", "tres"]) mkdirSync(path.join(dir, name));
  const key = `AKIA${"C".repeat(16)}`, { db, catalog } = computer();
  const body = { name: "Um", description: "", rootPath: path.join(dir, "um"), workflowId: "implementacao", team: [], checks: [] };
  assert.throws(() => catalog.saveProject(null, { ...body, description: `use ${key}` }), /senha ou chave/);
  const project = catalog.saveProject(null, { ...body, parts: ["dois", "tres"].map(name => ({ name, kind: "back", path: path.join(dir, name), checks: [] })) });
  db.prepare("UPDATE projects SET description=?").run(`antiga ${key}`);
  const file = copy(createBackup(catalog, "1", 1));
  assert.ok(!JSON.stringify(file).includes(key) && file.projects[0].description === "antiga [REDIGIDO]");
  for (const id of [file.projects[0].parts[0].id, 7, "f-xyz"]) {
    const b = computer(), damaged = copy(file);
    damaged.projects[0].parts[1].id = id;
    assert.match(restoreBackup(b.db, b.catalog, damaged).skipped[0]!, /identificadores repetidos ou inválidos/);
    assert.equal(b.catalog.projects().length, 0, "nothing is left half restored");
  }
  assert.equal(project.parts.length, 2);
});
test("every ready agent can be saved as it is, reads only and fits the limits", () => {
  const { catalog } = computer();
  for (const [label, agent] of AGENT_MODELS) { const saved = catalog.save("agent", null, 0, agent); assert.deepEqual(saved.body.permissions, { read: "allow", write: agent.design ? "allow" : "deny", network: "deny" }, label); }
});
test("the first drawing of the design workflow is tidied once, unless the operator changed it", () => {
  const { catalog } = computer(), id = "implementacao-com-design";
  const now = () => { const w = catalog.get("workflow", id); return [w.version, w.body.nodes.find(n => n.id === "implementar")!.y]; };
  assert.deepEqual(now(), [1, 20]);
  catalog.seed();
  assert.deepEqual(now(), [1, 20]);
});
test("the design step arrives once in an existing installation, and never over what the operator has", () => {
  const { catalog } = computer();
  assert.equal(catalog.get("agent", "design").body.design, true);
  assert.equal(catalog.get("workflow", "implementacao-com-design").body.nodes.length, 10);
  const count = () => [catalog.list("agent").length, catalog.list("workflow").length];
  const agent = catalog.get("agent", "design"), before = count();
  catalog.save("agent", agent.id, agent.version, { ...agent.body, name: "Telas", design: false });
  catalog.seed();
  assert.deepEqual([count(), "design" in catalog.get("agent", "design").body], [before, false]);
});
test("the animation skill arrives once, reaches who writes, and respects what the operator changed", () => {
  const { catalog } = computer();
  const id = "animacao-de-interface";
  assert.ok(catalog.get("skill", id).body.files[0]!.content.includes("prefers-reduced-motion"));
  assert.deepEqual(catalog.get("agent", "engenharia").body.skills, ["engineering-local", id]);
  assert.equal(catalog.get("agent", "engenharia").version, 1);
  const agent = catalog.get("agent", "engenharia"), skill = catalog.get("skill", id);
  catalog.save("agent", agent.id, agent.version, { ...agent.body, skills: [] });
  catalog.save("skill", id, skill.version, { ...skill.body, description: "minha" });
  catalog.seed();
  assert.deepEqual([catalog.get("agent", "engenharia").body.skills, catalog.get("skill", id).body.description], [[], "minha"]);
});
test("preferences: only known values are kept", () => {
  const { catalog } = computer();
  assert.throws(() => catalog.setPreference({ off: ["grok"] }));
  assert.throws(() => catalog.setPreference({}));
  catalog.setPreference({ closed: ["diag-agent", "diag-project"] });
  catalog.saveSettings({ ...catalog.settings(), theme: "dark" });
  assert.equal(catalog.setPreference({ off: [] }).closed, "diag-agent,diag-project", "one choice does not erase another");
});
test("review by Codex 0.19.0, item 3: a tab opened earlier changes only what was chosen in it", () => {
  const { catalog } = computer();
  // Two tabs with the same starting point: each one chooses something else.
  catalog.saveSettings({ theme: "dark" });
  catalog.saveSettings({ density: "compact" });
  catalog.saveSettings({ pace: "fim" });
  const { theme, density, pace } = catalog.settings();
  assert.deepEqual([theme, density, pace], ["dark", "compact", "fim"]);
  catalog.setPreference({ ai: "codex", off: true });
  catalog.setPreference({ ai: "claude-code", off: true });
  assert.ok(catalog.isOff("codex") && catalog.isOff("claude-code"));
  catalog.setPreference({ ai: "codex", off: false });
  assert.ok(!catalog.isOff("codex") && catalog.isOff("claude-code"));
  for (const box of ["um", "dois", "um"]) catalog.setPreference({ box, closed: true });
  catalog.setPreference({ box: "dois", closed: false });
  assert.equal(catalog.settings().closed, "um");
  for (const [use, off, approved] of [["off", true, false], ["talk", false, false], ["projects", false, true]] as const) { catalog.setPreference({ ai: "gemini", use }); assert.deepEqual([catalog.isOff("gemini"), catalog.isApproved("gemini")], [off, approved]); }
  for (const wrong of [{ ai: "codex", use: "sim" }, { ai: "codex", off: "sim" }, { ai: "grok", off: true }, { box: "um" }, { box: "a,b", closed: true }]) assert.throws(() => catalog.setPreference(wrong));
  assert.throws(() => catalog.saveSettings({}), /Nenhuma preferência/);
});
test("review by Codex 0.19.0, B4: preferences never touch the general stop, and only true and false are accepted", () => {
  const { db, catalog } = computer();
  for (const paused of [false, true]) {
    catalog.setPaused(paused);
    for (const value of [true, false, "sim", "", null, 1]) assert.throws(() => catalog.setPreference({ paused: value, off: ["codex"] }), /Parar os agentes/);
    catalog.setPreference({ ai: "codex", off: true });
    catalog.setPreference({ box: "um", closed: true });
    catalog.saveSettings({ theme: "dark", paused: !paused });
    restoreBackup(db, catalog, { ...copy(createBackup(catalog, "1", 1)), settings: { ...catalog.settings(), paused: paused ? "" : "sim" } });
    assert.equal(catalog.isPaused(), paused);
  }
  for (const value of ["sim", "", 1, null, undefined]) assert.throws(() => catalog.setPaused(value as never), /inválida/);
  assert.equal(catalog.isPaused(), true);
});
test("review by Codex 0.19.0, item 6: a renamed skill does not come back at the next openings", () => {
  const { catalog } = computer();
  const id = "animacao-de-interface", before = catalog.list("skill").length, skill = catalog.get("skill", id);
  catalog.save("skill", id, skill.version, { ...skill.body, name: "Movimento das telas" });
  const { version } = catalog.get("agent", "engenharia");
  catalog.seed(); catalog.seed();
  assert.equal(catalog.list("skill").length, before);
  assert.deepEqual([catalog.get("skill", id).body.name, catalog.get("agent", "engenharia").version], ["Movimento das telas", version]);
});
test("the version shown has its notes", () => {
  const { version } = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
  assert.equal(/^## (\S+)/m.exec(readFileSync(new URL("../../docs/CHANGELOG.md", import.meta.url), "utf8"))?.[1], version);
});
