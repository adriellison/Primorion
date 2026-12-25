import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { RunWorkspace } from "./run-workspace.ts";
import { Workspaces, type Copy } from "./workspace.ts";

// Only Git, so these run on every system, Windows included.
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const refs = (root: string) => git(root, "for-each-ref", "refs/heads");
const KEY = `AKIA${"D".repeat(16)}`;
function project(dir: string, name: string): string {
  const root = path.join(dir, name);
  mkdirSync(root);
  git(root, "init", "-qb", "main");
  writeFileSync(path.join(root, "a.txt"), "um\n");
  git(root, "add", "-A");
  git(root, "-c", "user.name=a", "-c", "user.email=a@b", "commit", "-qm", "x");
  return root;
}
function folder(t: TestContext): string {
  const dir = realpathSync.native(mkdtempSync(path.join(tmpdir(), "harness-copia-")));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}
async function one(t: TestContext) {
  const dir = folder(t), root = project(dir, "projeto"), copies = new Workspaces(path.join(dir, "trabalho"));
  const made = await copies.create(root, "copia", "harness/r-001");
  const copy: Copy = { folder: made.path, root, branch: "harness/r-001" };
  return { root, copies, copy, base: made.base, at: (name: string) => path.join(made.path, name) };
}
function lose(folder: string, id: string): void {
  const object = path.resolve(folder, git(folder, "rev-parse", "--git-path", `objects/${id.slice(0, 2)}/${id.slice(2)}`));
  chmodSync(object, 0o644);
  rmSync(object);
}

test("review by Codex 0.19.0, B1: what is about to be recorded and cannot be read is refused, never skipped", async t => {
  const { root, copies, copy, at } = await one(t);
  writeFileSync(at("b.txt"), `chave ${KEY}`);
  utimesSync(at("b.txt"), 1, 1);
  git(copy.folder, "add", "-A");
  lose(copy.folder, git(copy.folder, "rev-parse", ":b.txt"));
  const before = refs(root);
  await assert.rejects(copies.commit(copy, "x"), /Não consegui ler b\.txt/);
  assert.equal(refs(root), before);
  git(copy.folder, "reset", "-q", "--hard");

  // Too large to read whole: it used to be recorded with the key inside.
  writeFileSync(at("grande.bin"), Buffer.concat([Buffer.from(KEY), Buffer.alloc(65 * 1024 * 1024)]));
  await assert.rejects(copies.commit(copy, "x"), /Não consegui ler grande\.bin/);
  writeFileSync(at("grande.bin"), Buffer.alloc(21_000_000));
  await assert.rejects(copies.commit(copy, "x"), /grande demais para conferir/);
  assert.equal(refs(root), before);
});
test("review by Codex 0.19.0, B1: in the final result, a removed file is one thing and an unreadable one is another", async t => {
  const { copies, copy, base, at } = await one(t);
  rmSync(at("a.txt"));
  writeFileSync(at("b.txt"), "dois\n");
  assert.ok(await copies.commit(copy, "x"));
  assert.deepEqual((await copies.changes(copy, base)).changed.map(c => [c.path, c.after?.toString() ?? null]), [["a.txt", null], ["b.txt", "dois\n"]]);
  assert.equal((await copies.file(copy, base, "a.txt"))!.after, null);
  lose(copy.folder, git(copy.folder, "rev-parse", "HEAD:b.txt"));
  await assert.rejects(copies.changes(copy, base), /Não consegui ler b\.txt/);
  await assert.rejects(copies.file(copy, base, "b.txt"));
});
test("review by Codex 0.19.0, B1: a repository hidden inside the copy is refused, because its files could not be checked", async t => {
  const { root, copies, copy, at } = await one(t);
  project(copy.folder, "dentro");
  writeFileSync(at("dentro/c.txt"), KEY);
  const before = refs(root);
  await assert.rejects(copies.commit(copy, "x"), /outro repositório Git/);
  assert.equal(refs(root), before);
});
test("review by Codex 0.19.0, B2: on another branch, even at the same commit, nothing is recorded or undone", async t => {
  const { root, copies, copy, base, at } = await one(t);
  const away: [string, () => void][] = [
    ["another branch", () => git(copy.folder, "checkout", "-q", "-b", "outro")],
    ["no branch", () => git(copy.folder, "checkout", "-q", "--detach")],
    ["a branch that is a link to the main one", () => git(copy.folder, "symbolic-ref", "refs/heads/harness/r-001", "refs/heads/main")],
  ];
  for (const [label, leave] of away) {
    leave();
    writeFileSync(at("a.txt"), "mudou\n");
    writeFileSync(at("novo.txt"), "novo\n");
    const before = refs(root);
    for (const attempt of [() => copies.commit(copy, "x"), () => copies.pristine(copy), () => copies.restore(copy), () => copies.rewind(copy, base), () => copies.head(copy)]) await assert.rejects(attempt(), /ramo desta execução/, label);
    assert.equal(refs(root), before, `${label}: no branch moved`);
    assert.deepEqual([readFileSync(at("a.txt"), "utf8").trim(), existsSync(at("novo.txt"))], ["mudou", true], `${label}: no file was undone`);
    if (label.includes("link")) git(root, "symbolic-ref", "--delete", "refs/heads/harness/r-001"); else git(copy.folder, "checkout", "-q", "harness/r-001");
  }
  git(root, "update-ref", "refs/heads/harness/r-001", base);
  assert.ok(await copies.commit(copy, "x"), "back on its branch, the work goes on");
  assert.equal(git(root, "rev-parse", "main"), base);
});
test("review by Codex 0.19.0, B2: with several folders, one out of place holds all of them; references stay without a branch", async t => {
  const dir = folder(t), copies = new Workspaces(path.join(dir, "trabalho"));
  const parts = [{ slug: "api", root: project(dir, "api"), write: true }, { slug: "tela", root: project(dir, "tela"), write: true }, { slug: "guia", root: project(dir, "guia"), write: false }];
  const { workspace } = await RunWorkspace.create(copies, "r", "harness/r-002", parts);
  writeFileSync(path.join(workspace.folder, "api", "a.txt"), "api\n");
  git(path.join(workspace.folder, "tela"), "checkout", "-q", "-b", "outro");
  const before = parts.map(p => refs(p.root));
  for (const attempt of [() => workspace.commit("x"), () => workspace.restore(), () => workspace.pristine()]) await assert.rejects(attempt(), /ramo desta execução/);
  assert.deepEqual(parts.map(p => refs(p.root)), before, "the first folder was not recorded alone");
  assert.equal(readFileSync(path.join(workspace.folder, "api", "a.txt"), "utf8"), "api\n");
  git(path.join(workspace.folder, "tela"), "checkout", "-q", "harness/r-002");
  git(path.join(workspace.folder, "guia"), "checkout", "-q", "-b", "solto");
  await assert.rejects(workspace.commit("x"), /commit de referência/);
  git(path.join(workspace.folder, "guia"), "checkout", "-q", "--detach");
  assert.equal((await workspace.commit("x")).changed, true);
});
