import assert from "node:assert/strict";
import { test } from "node:test";
import { checkCredentials, emptyTemplate } from "./credential-check.ts";

const file = (path: string, after: string | null, before: string | null = null) => ({ path, before: before === null ? null : Buffer.from(before), after: after === null ? null : Buffer.from(after) });
const key = (c: string) => `AKIA${c.repeat(16)}`;
test("the filled .env and real keys fail; the empty template passes", async () => {
  const check = (files: ReturnType<typeof file>[]) => checkCredentials(files, async () => true);
  assert.deepEqual(await check([file(".env.example", "# Banco principal\nDATABASE_URL=\nPORT=3000\nS3_SECRET_KEY=\nAPI_TOKEN=<seu token>\nJWT_SECRET=troque-isto\n"), file("src/db.js", "process.env.DATABASE_URL")]), []);
  for (const name of ["api/.env", ".env.local", "chaves/id_rsa", "certs/a.pem", ".npmrc"]) assert.match((await check([file(name, "A=1")]))[0]!, /não pode fazer parte/, name);
  assert.match((await check([file(".env", "x".repeat(1_000_001))]))[0]!, /não pode fazer parte/, "size does not hide the name");
  assert.deepEqual(await check([file(".env.production", "VITE_URL=/b", "VITE_URL=/a"), file(".env", null, "A=1"), file("id_rsa.pub", "x")]), []);
  assert.match((await check([file("a.js", `${"x".repeat(1_500_000)} ${key("A")}`)]))[0]!, /credencial/, "nor does it hide the content");
  assert.deepEqual(await check([file("a.js", `b ${key("A")}`, `a ${key("A")}`)]), [], "the one that was there is not new");
  assert.equal((await check([file("a.js", `${key("A")} ${key("B")}`, key("A"))])).length, 1, "a second one is");
  assert.equal((await check([file("a.js", `${key("A")} ${key("A")}`, key("A"))])).length, 1);
  assert.match((await check([file(".env.example", "DB_PASSWORD=hunter2xyz\nS3_ACCESS_KEY=\n")]))[0]!, /DB_PASSWORD deve ficar vazia/);
});
test("a template asks for the .env beside it to be ignored", async () => {
  const asked: string[] = [];
  assert.match((await checkCredentials([file("api/.env.example", "A=\n")], async f => { asked.push(f); return false; }))[0]!, /gitignore/);
  assert.deepEqual(asked, ["api/.env"]);
});
test("a filled template is emptied without touching the rest", () => {
  assert.equal(emptyTemplate("# Senha\nexport DB_PASSWORD='hunter2xyz' # do banco\nPORT=3000\nAPI_KEY=<sua chave>\n"), "# Senha\nexport DB_PASSWORD= # do banco\nPORT=3000\nAPI_KEY=<sua chave>\n");
  assert.equal(emptyTemplate("DB_PASSWORD=\nPORT=1\n"), null);
});
