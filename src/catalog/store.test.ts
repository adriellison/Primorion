import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { Catalog } from "./registry.ts";
import { needs, STORE } from "./store.ts";
import { themesOf } from "./themes.ts";
import { openDatabase } from "../persistence/database.ts";

const computer = () => { const db: DatabaseSync = openDatabase(":memory:"); const catalog = new Catalog(db, () => 1); catalog.seed(); return catalog; };
test("every item of the store installs, brings its skills, and a second click changes nothing", () => {
  const catalog = computer();
  assert.equal(new Set(STORE.map(i => i.id)).size, STORE.length);
  for (const item of STORE) {
    const saved = catalog.install(item.id), count = () => [catalog.list("agent").length, catalog.list("skill").length, catalog.list("workflow").length, themesOf(catalog.settings()).length], before = count();
    assert.equal(saved.body.name, item.body.name);
    assert.deepEqual([catalog.install(item.id).id, count()], [saved.id, before], item.id);
    if (item.kind === "agent") {
      assert.equal(needs(item).length, item.body.skills.length, `${item.id} names a skill that the store does not have`);
      for (const id of catalog.get("agent", saved.id).body.skills) assert.ok(catalog.get("skill", id));
      assert.equal(item.body.permissions.network, "deny");
    } else if (item.kind === "skill") assert.match(item.body.files[0]!.content, new RegExp(`^---\\nname: ${item.id}\\n`));
  }
});
test("installing again keeps what the operator changed, and an unknown item is refused", () => {
  const catalog = computer(), first = catalog.install("cuidado-com-o-banco");
  const agent = catalog.get("agent", first.id);
  catalog.save("agent", agent.id, agent.version, { ...agent.body, instructions: "Do meu jeito." });
  catalog.install("cuidado-com-o-banco");
  assert.equal((catalog.get("agent", first.id).body as { instructions: string }).instructions, "Do meu jeito.");
  assert.throws(() => catalog.install("nao-existe"), /não existe/);
});
