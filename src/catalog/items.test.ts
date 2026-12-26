import assert from "node:assert/strict";
import { test } from "node:test";
import { exportItem, installItem, readItem, type ItemKind } from "./items.ts";
import { Catalog } from "./registry.ts";
import { STORE } from "./store.ts";
import { contrast, corrected, fromPixels, opposite, palette, THEMES, themesOf, weak } from "./themes.ts";
import { createBackup, restoreBackup } from "./backup.ts";
import { openDatabase } from "../persistence/database.ts";

const computer = () => { const db = openDatabase(":memory:"); const catalog = new Catalog(db, () => 1); catalog.seed(); return { db, catalog }; };
const count = (c: Catalog) => [c.list("agent").length, c.list("skill").length, c.list("workflow").length, themesOf(c.settings()).length];

test("every kind goes out in a file and arrives whole in another computer", () => {
  const a = computer().catalog, b = computer().catalog;
  for (const id of ["tema-floresta", "cuidado-com-o-banco", "banco-sem-susto", "mexer-no-banco"]) a.install(id);
  a.saveSettings({ author: "Ana" });
  for (const [kind, id, word] of [["theme", "floresta", "tema"], ["workflow", "mexer-no-banco-de-dados", "fluxo"], ["agent", "cuidado-com-o-banco", "agente"], ["skill", "banco-sem-susto", "skill"]] as [ItemKind, string, string][]) {
    const file = exportItem(a, kind, id, "0.32.0"), seen = readItem(b, file.content);
    assert.match(file.name, new RegExp(`\\.p${word}$`)); assert.deepEqual([seen.kind, seen.author], [kind, "Ana"]);
    if (kind === "theme" || kind === "workflow") { assert.equal(seen.exists, false); installItem(b, file.content, undefined); }
    // The flow brought the agent, and the agent brought its skill.
    else assert.equal(seen.exists, true);
    assert.throws(() => installItem(b, file.content, undefined), /Já existe/);
  }
  const flow = b.get("workflow", "mexer-no-banco-de-dados").body, review = b.get("agent", flow.nodes.find(n => n.id === "banco")!.agentId!).body;
  assert.deepEqual([review.name, review.skills, b.origins()["workflow/mexer-no-banco-de-dados"]], ["Cuidado com o banco", ["banco-sem-susto"], "Ana"]);
});
test("a file takes no folder, model, server or secret, and gives no internet", () => {
  const a = computer().catalog, b = computer().catalog, base = a.get("agent", "engenharia").body;
  a.save("mcp", null, 0, { name: "Banco", transport: "stdio", target: "npx x", scope: "", enabled: true, tools: [] });
  a.save("agent", null, 0, { ...base, name: "Meu", mcps: ["banco"], bindings: [{ provider: "codex", model: "caro-1" }], permissions: { read: "allow", write: "allow", network: "allow" }, instructions: "Veja C:\\Users\\Maria\\notas e /home/maria/x." });
  const { content } = exportItem(a, "agent", "meu", "1"); assert.doesNotMatch(content, /Maria|maria|caro-1|npx/);
  installItem(b, content, undefined);
  const got = b.get("agent", "meu").body; assert.deepEqual([got.mcps, got.bindings, got.permissions], [[], [{ provider: "codex", model: "" }], { read: "allow", write: "allow", network: "deny" }]);
  assert.throws(() => readItem(b, content.replace("Veja", `ghp_${"a".repeat(36)}`)), /senha ou chave/);
});
test("a broken, foreign or newer file is refused with the reason and changes nothing", () => {
  const { catalog } = computer(), before = count(catalog), good = JSON.parse(exportItem(catalog, "workflow", "implementacao", "1").content);
  for (const [content, why] of [["", /vazio/], ["{oi", /defeito/], ["[]", /inválido/], [JSON.stringify({ format: "x" }), /não é um item/], [JSON.stringify({ format: "agent-harness-backup" }), /backup/], [JSON.stringify({ ...good, schema: 2 }), /mais nova/], [JSON.stringify({ ...good, kind: "fonte" }), /tipo/],
    [JSON.stringify({ ...good, agents: good.agents.slice(1) }), /Falta um agente/], [JSON.stringify({ ...good, skills: [] }), /Falta uma skill/], ["x".repeat(3 * 1024 * 1024 + 1), /3 MB/], [JSON.stringify({ format: "primorion-item", schema: 1, kind: "tema", body: { name: "X", light: {}, dark: {} } }), /cor/]] as const)
    assert.throws(() => installItem(catalog, content, "manter"), why);
  assert.deepEqual(count(catalog), before);
});
test("the same name: change keeps the history, keep both gives another name", () => {
  const { catalog } = computer(), file = exportItem(catalog, "skill", "engineering-local", "1").content;
  installItem(catalog, file, "trocar"); assert.equal(catalog.get("skill", "engineering-local").version, 2);
  assert.equal(installItem(catalog, file, "manter").name, "engineering-local 2"); assert.equal(installItem(catalog, file, "manter").name, "engineering-local 3");
});
test("removing: refused while in use, gone from the lists, kept for the executions, and back when installed again", () => {
  const { catalog } = computer(); catalog.install("cuidado-com-o-banco");
  assert.throws(() => catalog.remove("skill", "banco-sem-susto"), /agente “Cuidado com o banco”/); assert.throws(() => catalog.remove("agent", "engenharia"), /fluxo “Implementação”/);
  catalog.remove("agent", "cuidado-com-o-banco"); catalog.remove("skill", "banco-sem-susto");
  assert.ok(!catalog.list("agent").some(a => a.id === "cuidado-com-o-banco")); assert.equal(catalog.get("agent", "cuidado-com-o-banco").version, 1);
  catalog.seed(); assert.ok(!catalog.list("skill").some(s => s.id === "banco-sem-susto"));
  catalog.install("cuidado-com-o-banco"); assert.deepEqual([catalog.get("agent", "cuidado-com-o-banco").version, catalog.list("skill").filter(s => s.id === "banco-sem-susto").length], [2, 1]);
});
test("themes: always readable, one of each name, and the backup brings them back", () => {
  for (const t of Object.values(THEMES)) for (const [side, dark] of [[t.light, false], [t.dark, true]] as const) {
    assert.deepEqual(weak(side), [], t.name); const p = palette(side, dark);
    for (const [a, b] of [["--ink", "--bg"], ["--ink", "--card"], ["--muted", "--bg"], ["--muted", "--card"], ["--info", "--card"], ["--info", "--select"], ["--on-brand", "--brand"]] as const) assert.ok(contrast(p[a]!, p[b]!) >= 4.4, `${t.name} ${dark} ${a} ${b} ${contrast(p[a]!, p[b]!)}`);
  }
  const bad = { bg: "#ffffff", card: "#ffffff", ink: "#eeeeee", brand: "#fffff0" }; assert.equal(weak(bad).length, 2); assert.deepEqual([weak(corrected(bad)), weak(opposite(bad, true))], [[], []]);
  const picture = fromPixels([...Array(300).fill([250, 250, 250, 255]).flat(), ...Array(90).fill([200, 40, 60, 255]).flat()]); assert.ok(contrast(picture.light.brand, "#c8283c") < 1.4); assert.deepEqual(weak(picture.dark), []);
  const { db, catalog } = computer(); const mine = catalog.saveTheme(null, { ...THEMES.cafe, name: "Meu" }); catalog.saveSettings({ colours: mine.id });
  assert.throws(() => catalog.saveTheme(null, { ...THEMES.cafe, name: "meu" }), /Já existe/); assert.throws(() => catalog.saveSettings({ colours: "nada" }), /não está instalado/);
  const file = createBackup(catalog, "1", 1), other = computer(); restoreBackup(other.db, other.catalog, JSON.parse(JSON.stringify(file)));
  assert.deepEqual([other.catalog.settings().colours, themesOf(other.catalog.settings()).map(t => t.body.name)], ["meu", ["Meu"]]);
  catalog.removeTheme(mine.id); assert.deepEqual([catalog.settings().colours, themesOf(catalog.settings())], ["", []]); void db;
});
test("every flow of the Loja is valid and names agents that exist", () => { for (const item of STORE.filter(i => i.kind === "workflow")) { const { catalog } = computer(); const saved = catalog.install(item.id); assert.deepEqual(catalog.checkWorkflow(saved.body), [], item.id); } });
