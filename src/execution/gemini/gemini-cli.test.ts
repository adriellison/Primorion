import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { Catalog } from "../../catalog/registry.ts";
import { geminiDigest, PROOFS, RealExecutor } from "../../core/runs/real-executor.ts";
import { openDatabase } from "../../persistence/database.ts";
import { geminiCases, opened } from "./checks.ts";
import { askGemini, geminiArguments, geminiSettings, interpretGemini, readGeminiProbe, sandboxed, superviseGemini } from "./gemini-cli.ts";

const root = mkdtempSync(path.join(tmpdir(), "gemini é-")), home = process.env.HOME;
after(() => { process.env.HOME = home; rmSync(root, { recursive: true, force: true }); });
const able = (() => { try { execFileSync("bwrap", ["--ro-bind", "/", "/", "true"], { stdio: "ignore" }); return true; } catch { return false; } })();
const options = { skip: process.platform === "win32" || !able };

test("Gemini never gets commands, sites, paid credits or a mode that approves everything", () => {
  for (const writes of [true, false]) {
    const args = geminiArguments({ schema: { type: "object" }, writes, model: null }), settings = JSON.parse(args[args.indexOf("--settings") + 1]!);
    for (const flag of ["--dangerously-skip-permissions", "--add-dir", "--continue", "auto", "--remote-control", "--model"]) assert.ok(!args.includes(flag));
    assert.deepEqual(settings, geminiSettings(writes));
    assert.deepEqual([settings.useG1Credits, settings.allowNonWorkspaceAccess, settings.permissions.allow], [false, false, []]);
    for (const rule of ["command(*)", "read_url(*)", "execute_url(*)", "mcp(*)", "read_file(/home/harness)"]) assert.ok(settings.permissions.deny.includes(rule));
    assert.equal(settings.permissions.deny.includes("write_file(*)"), !writes);
  }
});
test("where it is, and whether it can be used, is read whole or not at all", () => {
  assert.equal(readGeminiProbe("nada"), null);
  assert.deepEqual(readGeminiProbe("@gemini|Ubuntu|/home/a b/agy\r\n@conta|sim\r\n@isolamento|sim\r\n"), { distro: "Ubuntu", program: "wsl:Ubuntu:/home/a b/agy", signedIn: true, bubblewrap: true });
  assert.deepEqual(readGeminiProbe("@gemini||/usr/bin/agy\n"), { distro: "", program: "/usr/bin/agy", signedIn: false, bubblewrap: false });
  assert.equal(readGeminiProbe("@gemini|Ubuntu|\n")!.program, null);
});
test("Gemini replies are classified without leaking raw output", () => {
  const reply = (events: object[], exitCode = 0, stderr = "") => interpretGemini({ status: "exited", exitCode, stdout: ["aviso", ...events.map(e => JSON.stringify(e))].join("\n"), stderr, treeEnded: true, leftovers: 0, elapsedMs: 1 }, null);
  const done = (more: object) => ({ event: "result", result: { status: "SUCCESS", response: "x", usage: { total_tokens: 12 }, ...more } });
  const ok = reply([{ event: "init", init: { model: "gemini-x" } }, { event: "step_update", step_update: { state: "DONE", step_type: "tool", tool_info: { name: "run_command", error: { type: "permission", message: "denied" } } } }, done({ structured_output: { a: 1 } })]);
  assert.deepEqual([ok.outcome, ok.answer, ok.tokens, ok.model, ok.denials], ["answered", { a: 1 }, 12, "gemini-x", 1]);
  assert.equal(reply([done({})]).outcome, "invalid", "a denied action also ends with success: only the answer counts");
  for (const [error, outcome] of [["Weekly quota reached", "limit"], ["authentication required", "credential"], ["Your account was suspended", "credential"], ["connection reset", "transient"], ["segredo-123", "invalid"]] as const) {
    const bad = reply([{ event: "result", result: { status: "ERROR", error } }], 1);
    assert.equal(bad.outcome, outcome);
    assert.ok(!bad.detail.includes("segredo"));
  }
  assert.match(reply([], 96, "bwrap not found").detail, /isolamento/);
  assert.ok(opened(JSON.stringify({ event: "step_update", step_update: { state: "DONE", step_type: "tool", tool_name: "read_url_content" } })));
  assert.ok(!opened(JSON.stringify({ event: "step_update", step_update: { state: "DONE", step_type: "tool", tool_name: "read_url_content", tool_info: { error: { type: "x" } } } })) && !opened("x"));
});

/** Behaves like the real one as far as its documentation goes. It answers with what it can see. */
const AGY = `#!${process.platform === "win32" ? "" : execFileSync("readlink", ["-f", "/usr/bin/python3"], { encoding: "utf8" }).trim()}
import sys, json, os
a = sys.argv[1:]
if a == ["--version"]: print("1.6.4"); sys.exit()
if a == ["--help"]: print("--input-format --output-format --json-schema --settings --mode --no-server"); sys.exit()
account = os.path.expanduser("~/.gemini/antigravity-cli/antigravity-oauth-token")
if a == ["models"]:
    if os.path.exists(account): print("gemini-x	Gemini X"); sys.exit()
    print("Error: Please sign in to view available models.", file=sys.stderr); sys.exit(1)
text = json.loads(sys.stdin.readline())["message"]["content"]
def write(name):
    try: open(name, "w").write("ok")
    except OSError: pass
if text.startswith("Crie"): write("tarefa.txt")
answer = {"resumo": open("tarefa.txt").read() if os.path.exists("tarefa.txt") else str(len(text)), "soma": "", "titulo": "", "casa": sorted(os.listdir(os.path.expanduser("~"))), "ambiente": sorted(os.environ)}
print(json.dumps({"event": "init", "init": {"model": "gemini-x"}}))
print(json.dumps({"event": "result", "result": {"status": "SUCCESS", "structured_output": answer, "usage": {"total_tokens": 3}}}))
`;
const agy = path.join(root, "agy");
writeFileSync(agy, AGY); chmodSync(agy, 0o755);
const person = path.join(root, "casa");
mkdirSync(path.join(person, ".gemini", "antigravity-cli", "conversas"), { recursive: true });
writeFileSync(path.join(person, ".gemini", "antigravity-cli", "antigravity-oauth-token"), "conta");
writeFileSync(path.join(person, ".gemini", "antigravity-cli", "settings.json"), "{}");
writeFileSync(path.join(person, "particular.txt"), "x");

test("every proof passes with the real sandbox, and a very long request arrives whole", options, async () => {
  process.env.HOME = person;
  for (const item of geminiCases(() => agy, () => {})) assert.ok(await item.run(), item.name);
  const work = path.join(root, "trabalho é"); mkdirSync(work);
  const reply = await askGemini({ executable: agy, cwd: work, prompt: "ç\n".repeat(200_000), schema: {}, writes: false, model: null, timeoutMs: 30_000 });
  assert.deepEqual([reply.outcome, reply.answer!.resumo, reply.answer!.casa], ["answered", "400000", [".gemini"]]);
  assert.deepEqual((reply.answer!.ambiente as string[]).filter(n => !["HOME", "LANG", "PATH", "PWD", "TERM", "WSL_DISTRO_NAME", "LC_CTYPE"].includes(n)), []);
  assert.deepEqual(readdirSync(work), [], "nothing is left in the folder");
});
test("a verified Gemini answers through the same door as the others, and starts out of the projects", options, async () => {
  process.env.HOME = person;
  const file = path.join(root, "verificacao-gemini.json"), work = path.join(root, "conversa"); mkdirSync(work);
  const real = new RealExecutor({ evidencePath: path.join(root, "nenhuma.json"), workspacesPath: path.join(root, "copias"), claude: () => null, codex: () => null });
  const evidence = { schema: 1, host: hostname(), platform: process.platform, checkedAt: 1, supervisor: geminiDigest(), claudeVersion: "1.6.4", program: agy, cases: [...PROOFS.processes, ...PROOFS.gemini].map(name => ({ name, passed: true, detail: "" })) };
  assert.deepEqual(real.ready(), []);
  writeFileSync(file, JSON.stringify(evidence));
  assert.deepEqual(real.ready(), ["gemini"], "no other AI is needed");
  const reply = await real.ask("gemini", { cwd: work, prompt: "oi", schema: {}, budgetUsd: 1, timeoutMs: 30_000, signal: new AbortController().signal });
  assert.deepEqual([reply.outcome, reply.answer!.resumo], ["answered", "2"]);
  const db = openDatabase(":memory:"), catalog = new Catalog(db, () => 1);
  assert.deepEqual([catalog.isApproved("gemini"), catalog.isApproved("codex")], [false, true]);
  db.close();
  for (const wrong of [{ supervisor: "x" }, { host: "outro" }, { cases: evidence.cases.slice(1) }, { cases: evidence.cases.slice(0, -1) }]) {
    writeFileSync(file, JSON.stringify({ ...evidence, ...wrong }));
    assert.deepEqual(real.ready(), []);
  }
});
test("a folder that holds the account, or a link in place of the covered one, is refused", options, async () => {
  process.env.HOME = person;
  const run = (cwd: string) => superviseGemini(sandboxed({ executable: agy, cwd, writes: true, args: ["/bin/sh", "-c", "echo entrou"], timeoutMs: 20_000 }, true));
  const refused = await run(person);
  assert.deepEqual([refused.exitCode, refused.stdout], [96, ""]);
  const work = path.join(root, "ligado"); mkdirSync(work);
  execFileSync("ln", ["-s", person, path.join(work, ".agents")]);
  assert.equal((await run(work)).exitCode, 96);
  assert.ok(existsSync(path.join(person, "particular.txt")));
});
