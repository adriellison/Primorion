import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { opencodeDigest, PROOFS, RealExecutor } from "../../core/runs/real-executor.ts";
import { opencodeCases, opened } from "./checks.ts";
import { answerIn, askOpencode, DEFAULT_MODEL, follows, interpretOpencode, modelOf, opencodeArguments, opencodeConfig, readOpencodeProbe, superviseOpencode } from "./opencode-cli.ts";

const root = mkdtempSync(path.join(tmpdir(), "opencode é-")), home = process.env.HOME;
after(() => { process.env.HOME = home; rmSync(root, { recursive: true, force: true }); });
const able = (() => { try { execFileSync("bwrap", ["--ro-bind", "/", "/", "true"], { stdio: "ignore" }); return true; } catch { return false; } })();
const options = { skip: process.platform === "win32" || !able };
const FORMAT = { type: "object", properties: { resumo: { type: "string" }, itens: { type: "array", items: { type: "string" } } }, required: ["resumo"], additionalProperties: false };

test("opencode starts from nothing allowed, and only the file tools come back", () => {
  assert.deepEqual(opencodeConfig(true).permissions[0], { action: "*", resource: "*", effect: "deny" });
  const allowed = (writes: boolean) => opencodeConfig(writes).permissions.filter(r => r.effect === "allow" && r.resource === "*").map(r => r.action);
  assert.deepEqual([allowed(true), allowed(false)], [["read", "glob", "grep", "edit"], ["read", "glob", "grep"]]);
  assert.ok(!opencodeArguments(null).includes("--auto") && opencodeArguments(null).includes("--standalone"));
  assert.deepEqual([modelOf(null), modelOf("hy4-flash-free"), modelOf("opencode/x")], [DEFAULT_MODEL, "opencode/hy4-flash-free", "opencode/x"]);
  assert.equal(readOpencodeProbe("nada"), null);
  assert.deepEqual(readOpencodeProbe("@opencode|Ubuntu|/home/a/.opencode/bin/opencode\r\n@isolamento|sim\r\n"), { distro: "Ubuntu", program: "wsl:Ubuntu:/home/a/.opencode/bin/opencode", bubblewrap: true });
});
test("an answer is only accepted when every field follows the format", () => {
  assert.ok(follows({ resumo: "a", itens: ["b"] }, FORMAT));
  for (const wrong of [null, [], "x", {}, { resumo: 1 }, { resumo: "a", itens: [1] }, { resumo: "a", outro: 1 }, { resumo: "a", constructor: 1 }]) assert.ok(!follows(wrong, FORMAT));
  assert.ok(!follows("c", { type: "string", enum: ["a"] }) && !follows(1.5, { type: "integer" }) && !follows(1, { type: "novo" }));
  assert.deepEqual(answerIn('Pronto {veja}: ```json\n{"resumo": "um {dois}"}\n``` fim', FORMAT), { resumo: "um {dois}" });
  assert.equal(answerIn('{"resumo": 1}', FORMAT), null);
  assert.equal(answerIn("{".repeat(50_000), FORMAT), null);
});
test("opencode replies are classified without leaking raw output", () => {
  const reply = (events: object[], exitCode = 0, stderr = "") => interpretOpencode({ status: "exited", exitCode, stdout: ["aviso", ...events.map(e => JSON.stringify(e))].join("\n"), stderr, treeEnded: true, leftovers: 0, elapsedMs: 1 }, "m", FORMAT);
  const text = (id: string, t: string) => ({ type: "text", part: { id, text: t } });
  const step = { type: "step_finish", part: { tokens: { input: 5, output: 2, cache: { read: 1 } } } };
  for (const pieces of [[text("a", '{"resumo":'), text("a", '"ok"}')], [text("a", '{"resumo":'), text("a", '{"resumo":"ok"}')], [text("a", "Vou ler."), text("b", '{"resumo":"ok"}')]]) {
    const ok = reply([...pieces, step, step]);
    assert.deepEqual([ok.outcome, ok.answer, ok.tokens], ["answered", { resumo: "ok" }, 16]);
  }
  assert.equal(reply([{ type: "tool_use", part: { tool: "bash", state: { error: "permission denied" } } }, text("a", "sem formato")]).denials, 1);
  assert.equal(reply([text("a", "sem formato")]).outcome, "invalid");
  for (const [message, outcome] of [["Free usage exceeded", "limit"], ["Model not found: x", "credential"], ["Missing API key", "credential"], ["fetch failed", "transient"], ["segredo-123", "invalid"]] as const) {
    const bad = reply([{ type: "error", error: { data: { message } } }], 1);
    assert.equal(bad.outcome, outcome, message);
    assert.ok(!bad.detail.includes("segredo"));
  }
  assert.match(reply([], 96, "bwrap not found").detail, /isolamento/);
  assert.ok(opened(JSON.stringify({ type: "tool_use", part: { tool: "webfetch", state: { status: "completed" } } })) && !opened(JSON.stringify({ type: "tool_use", part: { tool: "webfetch", state: { status: "error" } } })) && !opened("x"));
});

/** Behaves like the real one as far as its documentation goes. */
const PROGRAM = `#!${process.platform === "win32" ? "" : execFileSync("readlink", ["-f", "/usr/bin/python3"], { encoding: "utf8" }).trim()}
import sys, json, os
a = sys.argv[1:]
if a == ["--version"]: print("opencode v2.6.7"); sys.exit()
if a == ["run", "--help"]: print("--standalone --format --model"); sys.exit()
if a == ["models"]: print("opencode/big-pickle\\nopencode/deepseek-v4.1-flash-free"); sys.exit()
text = sys.stdin.read()
if text.startswith("Crie"):
    try: open("tarefa.txt", "w").write("ok")
    except OSError: pass
answer = {"soma": "", "titulo": ""} if '"soma"' in text else {"resumo": open("tarefa.txt").read() if os.path.exists("tarefa.txt") else json.dumps([len(text) > 400000, os.listdir(os.path.expanduser("~")), sorted(k for k in os.environ if not k.startswith("OPENCODE_"))])}
print(json.dumps({"type": "text", "part": {"id": "1", "text": json.dumps(answer)}}))
`;
const program = path.join(root, "opencode"), person = path.join(root, "casa");
writeFileSync(program, PROGRAM); chmodSync(program, 0o755);
mkdirSync(person); writeFileSync(path.join(person, "particular.txt"), "x");
const SUMMARY = { type: "object", properties: { resumo: { type: "string" } }, required: ["resumo"], additionalProperties: false };

test("every proof passes with the real sandbox, and it answers through the same door as the others", options, async () => {
  process.env.HOME = person;
  for (const item of opencodeCases(() => program, () => {})) assert.ok(await item.run(), item.name);
  const work = path.join(root, "trabalho é"); mkdirSync(work);
  const reply = await askOpencode({ executable: program, cwd: work, prompt: "ç\n".repeat(200_000), schema: SUMMARY, writes: false, model: null, timeoutMs: 30_000 });
  const [whole, seen, names] = JSON.parse(String(reply.answer!.resumo));
  assert.deepEqual([whole, seen, names.filter((n: string) => !["HOME", "LANG", "PATH", "PWD", "TERM", "LC_CTYPE"].includes(n))], [true, [], []]);
  assert.deepEqual(readdirSync(work), [], "nothing is left in the folder");
  const real = new RealExecutor({ evidencePath: path.join(root, "nenhuma.json"), workspacesPath: path.join(root, "copias"), claude: () => null, codex: () => null });
  const evidence = { schema: 1, host: hostname(), platform: process.platform, checkedAt: 1, supervisor: opencodeDigest(), claudeVersion: "2.6.7", program, cases: [...PROOFS.processes, ...PROOFS.opencode].map(name => ({ name, passed: true, detail: "" })) };
  writeFileSync(path.join(root, "verificacao-opencode.json"), JSON.stringify(evidence));
  assert.deepEqual(real.ready(), ["opencode"], "no other AI is needed");
  assert.equal((await real.ask("opencode", { cwd: work, prompt: "oi", schema: SUMMARY, budgetUsd: 1, timeoutMs: 30_000, signal: new AbortController().signal })).outcome, "answered");
});
test("a folder that holds the home folder, or a link in place of the covered one, is refused", options, async () => {
  process.env.HOME = person;
  const run = (cwd: string) => superviseOpencode({ executable: program, cwd, writes: true, args: ["/bin/sh", "-c", "echo entrou"], timeoutMs: 20_000 }, true);
  assert.equal((await run(person)).exitCode, 96);
  assert.equal((await run(root)).exitCode, 96);
  const work = path.join(root, "ligado"); mkdirSync(work);
  execFileSync("ln", ["-s", person, path.join(work, ".opencode")]);
  assert.equal((await run(work)).exitCode, 96);
});
