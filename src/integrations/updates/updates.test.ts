import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { generateKeyPairSync, sign } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { gitSource, isNewer, isSmall, signedText, Updates, type Source, type UpdateChoice } from "./updates.ts";

const pair = () => { const { publicKey, privateKey } = generateKeyPairSync("ed25519"); return { key: publicKey.export({ type: "spki", format: "pem" }) as string, privateKey }; };
const owner = pair();
const signed = (version: string, installer: Buffer, by = owner.privateKey) => sign(null, signedText(version, installer), by).toString("base64");
const names = (...tags: string[]) => tags.map(t => `${"a".repeat(40)}\trefs/tags/instalador/${t}`).join("\n");
const setup = (t: TestContext, source: Partial<Source> = {}, { choice = "manual", paused = false, key = owner.key }: { choice?: UpdateChoice; paused?: boolean; key?: string | null } = {}) => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "harness-atualizar-"))), folder = path.join(dir, "atualizacao");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const exe = Buffer.from("programa novo");
  let downloads = 0;
  const updates = new Updates({
    installed: "0.9.5", folder, key, clock: () => 7, choice: () => choice, paused: () => paused,
    source: { tags: async () => names("v0.10.0"), fetch: async version => { downloads++; return { installer: exe, signature: signed(version, exe), notes: "## 0.10.0" }; }, ...source },
  });
  return { dir, folder, exe, updates, downloads: () => downloads };
};

test("versions are compared as numbers, not as text", () => {
  assert.deepEqual([isNewer("0.10.0", "0.9.9"), isNewer("0.9.9", "0.10.0"), isNewer("1.0.0", "1.0.0"), isNewer("1.0.0", "0.99.99")], [true, false, false, true]);
});
test("a newer version, the same, an installed one ahead, none, test ones and strange names", async t => {
  for (const [tags, state, latest] of [[["v0.9.0", "v0.10.0", "v0.9.9"], "newer", "0.10.0"], [["v0.9.5"], "current", "0.9.5"], [["v0.9.0"], "current", "0.9.0"], [[], "none", null],
    [["v1.0.0-teste", "v9.9", "versao-9.9.9", "v2.0.0/../../x"], "none", null]] as const) {
    const { updates, downloads } = setup(t, { tags: async () => names(...tags) });
    await updates.check();
    assert.deepEqual([updates.status().state, updates.status().latest, downloads()], [state, latest, 0]);
  }
});
test("each reason for not knowing is told, and never the raw message", async t => {
  for (const [message, told] of [["spawn git ENOENT", /Não encontrei o Git/], ["fatal: could not read Username for 'https://github.com'", /Entre na sua conta/], ["remote: Repository not found.", /Entre na sua conta/], ["Could not resolve host: github.com", /Confira a internet/]] as const) {
    const { updates } = setup(t, { tags: async () => { throw new Error(message); } });
    await updates.check();
    assert.equal(updates.status().state, "failed");
    assert.match(updates.status().reason, told);
  }
});
test("downloads, confirms the signature and offers the exact file", async t => {
  const { updates, exe, folder } = setup(t);
  await updates.check();
  assert.equal(updates.readyFile(), null, "nothing to install before the download");
  await Promise.all([updates.download(), updates.download()]);
  assert.deepEqual([updates.status().state, updates.status().notes], ["ready", "## 0.10.0"]);
  const file = updates.readyFile()!;
  assert.equal(path.basename(file), "Primorion_0.10.0_x64-setup.exe");
  assert.ok(!existsSync(path.join(folder, "baixando")));
  writeFileSync(file, Buffer.concat([exe, Buffer.from("!")]));
  assert.equal(updates.readyFile(), null, "changed on the disk after the download");
  assert.match(updates.status().reason, /mudou depois de conferido/);
  assert.ok(!existsSync(file));
});
test("without the signature of the owner nothing is kept: changed, of another version, of another key, or without a key", async t => {
  const exe = Buffer.from("programa novo"), other = pair();
  const cases: [Partial<Source>, string | null][] = [
    [{ fetch: async v => ({ installer: Buffer.from("outro"), signature: signed(v, exe), notes: "" }) }, owner.key],
    [{ fetch: async () => ({ installer: exe, signature: signed("0.8.0", exe), notes: "" }) }, owner.key],
    [{ fetch: async v => ({ installer: exe, signature: signed(v, exe, other.privateKey), notes: "" }) }, owner.key],
    [{ fetch: async () => ({ installer: exe, signature: "", notes: "" }) }, owner.key], [{}, null],
  ];
  for (const [source, key] of cases) {
    const { updates, folder } = setup(t, source, { key });
    await updates.check(); await updates.download();
    assert.equal(updates.status().state, "failed");
    assert.match(updates.status().reason, /assinatura/);
    assert.equal(updates.readyFile(), null);
    assert.deepEqual(readdirSync(folder), []);
  }
});
test("the choice is obeyed: only tells, downloads by itself, or does nothing unasked; stopped, it does nothing", async t => {
  for (const [choice, paused, state] of [["avisar", false, "newer"], ["baixar", false, "ready"], ["manual", false, "unknown"], ["baixar", true, "unknown"]] as const) {
    const { updates } = setup(t, {}, { choice, paused });
    updates.start();
    await updates.stop();
    assert.equal(updates.status().state, state, choice);
  }
});
test("through Git: the installer comes from its own tag, byte by byte, without the rest of the repository", async t => {
  const { dir, updates } = setup(t), repository = path.join(dir, "origem");
  const run = (...args: string[]) => execFileSync("git", ["-c", "user.name=x", "-c", "user.email=x@x", ...args], { cwd: repository, encoding: "utf8" }).trim();
  execFileSync("git", ["init", "-q", repository]);
  const exe = Buffer.from([0, 255, 13, 10, 0, 10, 13]);
  for (const [name, body] of [["instalador.exe", exe], ["assinatura.txt", `${signed("0.10.0", exe)}\n`], ["novidades.md", "Olá"]] as const) writeFileSync(path.join(repository, name), body);
  run("add", "."); run("commit", "-qm", "x"); run("tag", "instalador/v0.10.0"); run("tag", "v0.99.0");
  const real = gitSource(repository), work = path.join(dir, "obra");
  const other = new Updates({ installed: "0.9.5", folder: work, key: owner.key, clock: () => 1, choice: () => "manual", paused: () => false, source: real });
  await other.check();
  assert.equal(other.status().latest, "0.10.0", "a version without an installer is not offered");
  await other.download();
  assert.deepEqual([other.status().state, other.status().notes], ["ready", "Olá"]);
  void updates;
});

test("a correction comes by itself and goes in at the shutdown; a version with something new waits for the person", async t => {
  const of = (version: string) => ({ tags: async () => names(`v${version}`) });
  const small = setup(t, of("0.9.6"), { choice: "avisar" });
  await small.updates.check();
  assert.deepEqual([small.updates.status().state, small.updates.status().small], ["ready", true]);
  assert.ok(small.updates.leaving());
  const big = setup(t, of("0.10.0"), { choice: "avisar" });
  await big.updates.check();
  assert.deepEqual([big.updates.status().state, big.updates.status().small, big.downloads(), big.updates.leaving()], ["newer", false, 0, null]);
  big.updates.postpone();
  assert.equal(big.updates.status().later, false, "nothing to leave for later before the download");
  await big.updates.download();
  assert.equal(big.updates.leaving(), null, "ready, but nobody said that it can go in");
  big.updates.postpone();
  assert.ok(big.updates.leaving());
  for (const [version, choice, paused] of [["0.9.6", "manual", false], ["0.9.6", "avisar", true]] as const) {
    const quiet = setup(t, of(version), { choice, paused });
    await quiet.updates.check();
    assert.deepEqual([quiet.updates.status().state, quiet.downloads(), quiet.updates.leaving()], ["newer", 0, null]);
  }
  assert.deepEqual([isSmall("0.9.6", "0.9.5"), isSmall("1.9.6", "0.9.5"), isSmall("0.9.4", "0.9.5")], [true, false, false]);
});
