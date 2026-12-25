import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test, { type TestContext } from "node:test";
import { openDatabase } from "./database.ts";
import { bringFormerData, dataFolder } from "./locations.ts";

const folders = (t: TestContext) => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "harness-dados-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const from = path.join(dir, "antiga pasta", "data"), to = path.join(dir, "nova");
  mkdirSync(from, { recursive: true });
  return { from, to, old: path.join(from, "agent-harness.sqlite"), now: path.join(to, "agent-harness.sqlite") };
};

test("former data is copied whole, even what is still in the journal, and the original stays", t => {
  const { from, to, old, now } = folders(t);
  const db = openDatabase(old);
  db.exec("INSERT INTO projects (id,name,description,workflow_id,team,created_at,updated_at) VALUES ('p-1','Alfa','','w','[]',1,1)");
  writeFileSync(path.join(from, "verificacao.json"), "{}");
  assert.ok(existsSync(`${old}-wal`), "the row is only in the journal yet");
  assert.equal(bringFormerData(from, to), true);
  db.close();
  const copy = openDatabase(now); // Opens as the same version: no empty database, no upgrade.
  assert.equal(copy.prepare("SELECT name FROM projects").get()!.name, "Alfa");
  copy.exec("UPDATE projects SET name='Beta'");
  copy.close();
  const original = new DatabaseSync(old);
  assert.equal(original.prepare("SELECT name FROM projects").get()!.name, "Alfa");
  original.close();
  assert.equal(readFileSync(path.join(to, "verificacao.json"), "utf8"), "{}");
  assert.equal(bringFormerData(from, to), false, "a second opening never overwrites the new place");
});

test("a new place that was opened but never used receives the former data; one with a project does not", t => {
  const { from, to, old, now } = folders(t);
  const add = (db: DatabaseSync, name: string) => db.prepare("INSERT INTO projects (id,name,description,workflow_id,team,created_at,updated_at) VALUES ('p-1',?,'','w','[]',1,1)").run(name);
  const before = openDatabase(old); add(before, "Alfa"); before.close();
  mkdirSync(to);
  openDatabase(now).close();
  assert.equal(bringFormerData(from, to), true);
  const db = openDatabase(now);
  assert.equal(db.prepare("SELECT name FROM projects").get()!.name, "Alfa");
  db.exec("UPDATE projects SET name='Nova'");
  db.close();
  assert.equal(bringFormerData(from, to), false);
  const kept = openDatabase(now);
  assert.equal(kept.prepare("SELECT name FROM projects").get()!.name, "Nova");
  kept.close();
});

test("nothing to bring, the older version open, or a copy cut in the middle", t => {
  const { from, to, old, now } = folders(t);
  assert.equal(bringFormerData(from, to), false);
  assert.equal(existsSync(to), false);
  openDatabase(old).close();
  const owner = new DatabaseSync(`${old}.owner`);
  owner.exec("BEGIN EXCLUSIVE");
  assert.throws(() => bringFormerData(from, to), /está aberta/);
  assert.equal(existsSync(now), false);
  owner.close();
  writeFileSync(`${now}.copiando`, "pela metade");
  assert.equal(bringFormerData(from, to), true);
  assert.equal(existsSync(`${now}.copiando`), false);
});

test("the place can be chosen, and is never the folder of the program", () => {
  const before = process.env.AGENT_HARNESS_DATA;
  try {
    delete process.env.AGENT_HARNESS_DATA;
    assert.match(dataFolder(), /AgentHarness[\\/]dados$/);
    process.env.AGENT_HARNESS_DATA = path.join(tmpdir(), "x");
    assert.equal(dataFolder(), path.join(tmpdir(), "x"));
  } finally { if (before === undefined) delete process.env.AGENT_HARNESS_DATA; else process.env.AGENT_HARNESS_DATA = before; }
});
