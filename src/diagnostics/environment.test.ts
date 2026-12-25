import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { Catalog } from "../catalog/registry.ts";
import { openDatabase } from "../persistence/database.ts";
import { compareVersions, Environment, linuxProbe, suggestModel } from "./environment.ts";

const options = { skip: process.platform === "win32" };
const off = { ready: false, reason: "falta verificar", checkedAt: null, claudeVersion: null };
const NOTHING = { ...off, claude: off, codex: off, gemini: off, opencode: off };
const on = { ready: true, reason: "", checkedAt: 1, claudeVersion: "2.1.0 (Claude Code)" };
const READY = { ...on, claude: on, codex: off, gemini: off, opencode: off };
/** A computer with only the programs given here. */
function computer(t: TestContext, programs: Record<string, string>, more: Partial<ConstructorParameters<typeof Environment>[0]> = {}) {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "harness-diagnostico-")));
  const add = (name: string, body: string) => { writeFileSync(path.join(dir, name), `#!/bin/sh\n${body}\n`); chmodSync(path.join(dir, name), 0o755); };
  for (const [name, body] of Object.entries(programs)) add(name, body);
  const before = process.env.PATH;
  process.env.PATH = dir;
  const file = (name: string) => name in programs ? path.join(dir, name) : null;
  const environment = new Environment({ clock: () => 5, programs: () => ({ claude: file("claude"), codex: file("codex"), gemini: null, opencode: null }), ...more });
  t.after(async () => { process.env.PATH = before; await environment.close(); rmSync(dir, { recursive: true, force: true }); });
  const tool = (name: string, real: Parameters<Environment["tools"]>[0] = NOTHING) => environment.tools(real).find(x => x.command === name)!;
  return { dir, add, environment, tool };
}
const until = async (ready: () => boolean) => { for (let i = 0; i < 200 && !ready(); i++) await new Promise(r => setTimeout(r, 25)); assert.ok(ready()); };

test("versions compare by number, not by text", () => {
  assert.ok(compareVersions("2.9.0", "2.45.1") < 0);
  assert.ok(compareVersions("2.55.0.windows.5", "2.55.0.windows.2") > 0);
  assert.equal(compareVersions("22.18", "22.18.0"), 0);
});
test("missing, old, unreadable and good tools are told apart", options, async t => {
  const { environment, tool, add } = computer(t, { git: "echo git version 2.30.1", go: "echo go version go1.25.0 linux/amd64", python: "echo sem versao; exit 9", uv: "read x; echo uv 0.9.1" });
  assert.equal(tool("git").state, "checking");
  assert.deepEqual(environment.problems(NOTHING), [], "nothing is reported before the first check");
  await environment.check();
  assert.deepEqual([tool("git").state, tool("git").version, tool("go").version, tool("python").state, tool("python").version, tool("cargo").state, tool("uv").version], ["old", "2.30.1", "1.25.0", "ok", null, "missing", "0.9.1"]);
  assert.deepEqual(environment.problems(READY), ["Git está em uma versão antiga."], "optional tools never count");
  add("git", "echo git version 2.55.0.windows.5");
  await environment.check();
  assert.deepEqual([tool("git").state, tool("git").version], ["ok", "2.55.0.windows.5"]);
  assert.deepEqual(environment.problems(NOTHING), ["Nenhuma IA ativada ainda."]);
});
test("an agent updated after its verification asks for a new one", options, async t => {
  const { environment, tool } = computer(t, { claude: "echo '2.2.0 (Claude Code)'" });
  await environment.check();
  assert.deepEqual([tool("claude", READY).released!.changed, tool("claude", READY).released!.version], [true, "2.1.0"]);
  assert.equal(tool("claude", NOTHING).released!.ready, false);
});
test("account and Docker tests say what is wrong", options, async t => {
  const { environment, add, tool } = computer(t, { claude: `echo '{"loggedIn": false}'; exit 1`, codex: `[ "$1 $2" = "login status" ]` });
  await environment.check();
  assert.match((await environment.test("claude")).detail, /Sem conta conectada/);
  assert.ok(environment.problems(READY).includes("O Claude Code está sem conta conectada."));
  add("claude", `[ "$1 $2 $3" = "auth status --json" ] && echo '{"loggedIn": true, "email": "alguem@exemplo.com"}'`);
  const connected = await environment.test("claude");
  assert.deepEqual([connected.ok, connected.detail], [true, "Conta conectada."], "the account itself is never repeated");
  assert.ok(!environment.problems(READY).some(p => p.includes("conta")));
  assert.equal((await environment.test("codex")).ok, true);
  assert.match((await environment.test("docker")).detail, /Não encontrei o Docker/);
  add("docker", "echo 'permission denied while trying to connect' >&2; exit 1");
  assert.match((await environment.test("docker")).detail, /pede senha de administrador/);
  assert.match(tool("docker").fix[0]!.command, /usermod -aG docker/);
  add("docker", "echo 'Cannot connect to the daemon' >&2; exit 1");
  assert.match((await environment.test("docker")).detail, /não respondeu/);
  add("docker", "echo 29.10.2");
  assert.deepEqual([(await environment.test("docker")).ok, tool("docker").test!.detail], [true, "Versão 29.10.2, funcionando neste computador."]);
  assert.deepEqual(tool("docker").fix, [], "the way out disappears once it works");
});
test("updates: newest of the same Node line, partial answers and no internet", options, async t => {
  const [major, minor] = process.versions.node.split(".").map(Number);
  let online = true;
  const asked: string[] = [];
  const fake = (async (url: string) => {
    asked.push(url);
    if (!online || url.includes("codex")) throw new Error("offline");
    const body = url.includes("go.dev") ? [{ version: "go1.27.5" }] : url.includes("releases-index") ? { "releases-index": [{ "channel-version": "10.0", "latest-sdk": "10.0.405", security: true }] } : url.includes("api.github") ? { tag_name: "3.0.6" } : url.includes("nodejs") ? [{ version: `v${major! + 1}.0.0`, security: true }, { version: `v${major}.${minor! + 2}.0`, security: false }, { version: `v${major}.${minor! + 1}.0`, security: true }] : { version: "2.3.0" };
    return new Response(JSON.stringify(body));
  }) as typeof fetch;
  const { environment, tool } = computer(t, { claude: "echo 2.2.0", codex: "echo codex-cli 0.9.0" }, { fetch: fake });
  await environment.check();
  assert.deepEqual(asked, [], "nothing goes to the internet without a click");
  await environment.lookForUpdates();
  assert.deepEqual(tool("node").latest, { version: `${major}.${minor! + 2}.0`, security: true });
  assert.deepEqual([tool("claude").latest!.version, tool("codex").latest], ["2.3.0", null]);
  assert.deepEqual([tool("claude").places[0]!.compared, tool("codex").places[0]!.compared], [true, false], "what could not be asked is not called up to date");
  online = false;
  await assert.rejects(environment.lookForUpdates(), /Não consegui consultar/);
});
test("verification runs once at a time, shows its lines and ends with the server", options, async t => {
  const scripts = { claude: path.join(tmpdir(), `v-${process.pid}-a.mjs`), codex: path.join(tmpdir(), `v-${process.pid}-b.mjs`), gemini: "", opencode: "" };
  writeFileSync(scripts.claude, `process.stdout.write("  … Pasta\\r  OK    Pasta: presa\\n"); setTimeout(() => process.exit(1), 150);`);
  writeFileSync(scripts.codex, `console.log("começou"); setInterval(() => {}, 1000);`);
  t.after(() => { for (const file of Object.values(scripts)) rmSync(file, { force: true }); });
  const { environment } = computer(t, {}, { scripts });
  const db = openDatabase(":memory:");
  const state = () => environment.report(db, "x", NOTHING).verification!;
  environment.verify("claude");
  assert.equal(environment.verify("codex").tool, "claude", "a second click does not start another");
  await until(() => !state().running);
  assert.deepEqual([state().ok, state().lines], [false, ["OK    Pasta: presa"]]);
  environment.verify("codex");
  await until(() => state().lines.length === 1);
  await environment.close();
  assert.deepEqual([state().running, state().ok], [false, false]);
});
const gone = (pid: number) => { try { process.kill(pid, 0); return false; } catch { return true; } };
test("review by Codex 0.19.0, B3: a stop ends the check, the test and the verification in progress, and answers only when they are over", options, async t => {
  const hang = (name: string) => `echo $$ >> "$(dirname "$0")/${name}.pid"; /bin/sleep 60 & echo $! >> "$(dirname "$0")/${name}.pid"; wait`;
  const script = path.join(tmpdir(), `v-${process.pid}-c.mjs`);
  writeFileSync(script, `console.log("começou " + process.pid); setInterval(() => {}, 1000);`);
  t.after(() => rmSync(script, { force: true }));
  process.env.PATH = PATH_TOOLS;
  const { dir, add, environment, tool } = computer(t, { git: `PATH=${PATH_TOOLS}; ${hang("git")}`, claude: `PATH=${PATH_TOOLS}; ${hang("claude")}` }, { scripts: { claude: script, codex: script, gemini: script, opencode: script } });
  const db = openDatabase(":memory:"), state = () => environment.report(db, "x", NOTHING);
  const pids = (name: string) => { try { return readFileSync(path.join(dir, `${name}.pid`), "utf8").trim().split("\n").map(Number); } catch { return []; } };
  const check = assert.rejects(environment.check(), /Tudo está parado/), account = assert.rejects(environment.test("claude"), /Tudo está parado/);
  environment.verify("claude");
  await until(() => pids("git").length === 2 && pids("claude").length === 2 && state().verification!.lines.length === 1);
  const verifying = Number(state().verification!.lines[0]!.split(" ")[1]);
  await environment.stop();
  await Promise.all([check, account]);
  assert.deepEqual([state().checking, state().checkedAt, state().verification!.running, state().verification!.ok, state().verification!.lines.at(-1)], [false, null, false, false, "Interrompida por “Parar os agentes”."]);
  assert.equal(tool("claude").test, null, "an interrupted test says nothing about the account");
  assert.equal(tool("git").state, "checking", "nor does an interrupted check say that something is missing");
  await until(() => [verifying, ...pids("git"), ...pids("claude")].every(gone));
  // Alone, with nothing else to wait for: the answer still comes only after the program ended.
  const again = assert.rejects(environment.check(), /Tudo está parado/);
  await until(() => pids("git").length === 4);
  await environment.stop();
  assert.ok(gone(pids("git")[2]!));
  await again;
  add("git", "echo git version 2.60.0"); add("claude", "echo 2.2.0");
  await environment.check();
  assert.equal(tool("git").version, "2.60.0", "afterwards it works again");
});
test("review by Codex 0.19.0, B3: while paused no program starts and nothing goes to the internet", async t => {
  const script = path.join(tmpdir(), `v-${process.pid}-d.mjs`), trace = `${script}.txt`;
  writeFileSync(script, `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(trace)}, "rodou");`);
  let paused = true, asked = 0;
  // Node itself stands in for the programs, so this also runs on Windows.
  const environment = new Environment({ clock: () => 5, programs: () => ({ claude: process.execPath, codex: null, gemini: null, opencode: null }), scripts: { claude: script, codex: script, gemini: script, opencode: script }, fetch: (async () => { asked++; throw new Error("offline"); }) as typeof fetch, paused: () => paused });
  t.after(async () => { await environment.close(); for (const file of [script, trace]) rmSync(file, { force: true }); });
  for (const attempt of [() => environment.check(), () => environment.check(true), () => environment.lookForUpdates(), () => environment.test("claude")]) await assert.rejects(attempt(), /Tudo está parado/);
  assert.throws(() => environment.verify("claude"), /Tudo está parado/);
  await new Promise(r => setTimeout(r, 300));
  assert.deepEqual([asked, existsSync(trace)], [0, false]);
  paused = false;
  environment.verify("claude");
  await until(() => existsSync(trace));
  await assert.rejects(environment.lookForUpdates(), /Não consegui consultar/);
  assert.ok(asked > 0);
});
test("default skills are explained once, and edited ones stay as they are", () => {
  const db = openDatabase(":memory:");
  const catalog = new Catalog(db, () => 1);
  catalog.seed();
  for (const trigger of db.prepare("SELECT name FROM sqlite_schema WHERE type='trigger' AND tbl_name='revisions'").all()) db.exec(`DROP TRIGGER "${trigger.name}"`);
  const old = (id: string, description: string, content: string) => db.prepare("UPDATE revisions SET body=? WHERE id=?").run(JSON.stringify({ name: id, description, files: [{ path: "SKILL.md", content }] }), id);
  old("engineering-local", "Implementação dentro do escopo do projeto", "---\ndescription: Implementação dentro do escopo do projeto\n---\n\n# Engenharia local\n\nminhas notas");
  old("test-regression", "Minha descrição", "# Meu título");
  catalog.seed(); catalog.seed();
  const skill = (id: string) => catalog.list("skill").find(s => s.id === id)!;
  assert.equal(skill("engineering-local").version, 2);
  assert.match(skill("engineering-local").body.files[0]!.content, /description: Faz o agente ler.*# Mexer só no combinado\n\nminhas notas/s);
  assert.deepEqual([skill("test-regression").version, skill("test-regression").body.description], [1, "Minha descrição"]);
});
test("local model: the card decides, then the memory, and a small computer gets none", () => {
  const card = (memoryGb: number) => ({ name: "x", memoryGb });
  assert.deepEqual(suggestModel({ memoryGb: 32, card: card(8) }), { model: "qwen3.5:9b", sizeGb: 6.6, fast: true });
  assert.equal(suggestModel({ memoryGb: 32, card: card(24) })!.model, "qwen3-coder:30b");
  assert.deepEqual(suggestModel({ memoryGb: 16, card: null }), { model: "qwen3.5:9b", sizeGb: 6.6, fast: false });
  assert.equal(suggestModel({ memoryGb: 8, card: null }), null);
});
test("install steps: official commands with where to paste them, and winget only where it exists", options, async t => {
  const { environment, tool } = computer(t, {});
  await environment.check();
  for (const entry of environment.tools(NOTHING)) {
    assert.match(entry.site, /^https:\/\//);
    for (const step of entry.install) assert.ok(step.where && step.command && !step.command.startsWith("winget "), entry.name);
  }
  assert.deepEqual(tool("codex").install.map(s => s.command), ["npm install -g @openai/codex", "codex login"]);
});
/** Windows with a Linux inside, as the operator has it. `sh` answers for the real one. */
const WSL = (running: string, probe = "cat >/dev/null; printf '%s\\n' '@system|Ubuntu 26.04' '@docker|/usr/bin/docker|Docker version 29.10.2, build x' '@python3|/usr/bin/python3|Python 3.14.1' '@git|/usr/bin/git|git version 2.51.0' '@uv|/home/a/.local/bin/uv|'") => `case "$*" in
  --version) echo 'WSL version: 3.0.5.0';;
  '--list --quiet') printf 'U\\0b\\0u\\0n\\0t\\0u\\0\\n';;
  '--list --quiet --running') ${running};;
  '--list --verbose') printf '  NAME            STATE           VERSION\\n* Ubuntu          Parado          2\\n  Debian          Em execucao     1\\n  docker-desktop  Stopped         2\\n';;
  '-d Ubuntu -e cat /etc/os-release') echo 'PRETTY_NAME="Ubuntu 26.04 LTS"';;
  '-d Debian -e cat /etc/os-release') echo 'PRETTY_NAME="Debian GNU/Linux 13"';;
  *) ${probe};;
esac`;
const PATH_TOOLS = process.env.PATH!;
test("inside the WSL, a program of Windows with the same name does not hide the one of Linux", options, t => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "harness-diagnostico-")));
  // The tools it asks may still be writing in this home; a folder left behind in the temporary one is no failure.
  t.after(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* still in use */ } });
  const put = (folder: string, version: string) => { mkdirSync(path.join(dir, folder), { recursive: true }); writeFileSync(path.join(dir, folder, "codex"), `#!/bin/sh\necho codex-cli ${version}\n`); chmodSync(path.join(dir, folder, "codex"), 0o755); };
  put("mnt/npm", "0.1.0"); put("casa/.local/bin", "0.180.0");
  // As WSL does it: a shell that is not a login one has the folders of Windows and not the ones of the user.
  const text = execFileSync("/bin/sh", ["-s"], { input: linuxProbe(`${dir}/mnt/`), encoding: "utf8", env: { HOME: path.join(dir, "casa"), PATH: `/usr/bin:/bin:${dir}/mnt/npm` } });
  assert.deepEqual(text.split("\n").filter(l => l.startsWith("@codex")), [`@codex|${dir}/casa/.local/bin/codex|codex-cli 0.180.0`]);
});
test("on Windows, Codex is the one of the Linux: the one of Windows does not count", options, async t => {
  const answer = (codex: string, signed = "") => WSL("echo Ubuntu", `if grep -q '@conta'; then printf '%s\\n' '@codex|Ubuntu|${codex}' '${signed}'; else printf '%s\\n' '@system|Ubuntu 26.04' ${codex ? `'@codex|${codex}|codex-cli 0.172.0'` : ""}; fi`);
  let proved: string | null = null;
  const { environment, add, dir } = computer(t, { codex: "echo codex-cli 0.171.0", wsl: answer("") }, { platform: "win32", programs: () => ({ claude: null, codex: proved, gemini: null, opencode: null }) });
  process.env.PATH = `${dir}:${PATH_TOOLS}`;
  const codex = (real = NOTHING) => environment.tools(real).find(x => x.command === "codex")!;
  await environment.check();
  assert.deepEqual([codex().state, codex().home, codex().places.map(p => p.system)], ["missing", "Linux", ["Windows"]]);
  assert.ok(codex().install.every(s => /Ubuntu/.test(s.where)));
  assert.match((await environment.test("codex")).detail, /Não encontrei o Codex dentro do Ubuntu/);
  add("wsl", answer("/home/a/.local/bin/codex"));
  assert.match((await environment.test("codex")).detail, /sem conta/);
  add("wsl", answer("/home/a/.local/bin/codex", "@conta|sim"));
  assert.deepEqual([(await environment.test("codex")).ok, codex().state, codex().version, codex().places.map(p => p.system)], [true, "ok", "0.172.0", ["Linux", "Windows"]]);
  // Later, with the Linux closed and never read, the verified one is still known.
  const again = computer(t, { wsl: WSL("exit 1") }, { platform: "win32", programs: () => ({ claude: null, codex: proved, gemini: null, opencode: null }) });
  process.env.PATH = `${again.dir}:${PATH_TOOLS}`;
  await again.environment.check();
  proved = "wsl:Ubuntu:/home/a/.local/bin/codex";
  const row = again.environment.tools({ ...NOTHING, codex: { ...on, claudeVersion: "codex-cli 0.172.0" } }).find(x => x.command === "codex")!;
  assert.deepEqual([row.state, row.places[0]!.file, row.released!.changed], ["ok", "/home/a/.local/bin/codex", false]);
});
test("each tool says in which system it is; a closed Linux is only opened on request", options, async t => {
  const { environment, tool, add, dir } = computer(t, { git: "echo git version 2.55.0.windows.5", wsl: WSL("exit 1") }, { platform: "win32" });
  process.env.PATH = `${dir}:${PATH_TOOLS}`;
  const wsl = () => environment.report(openDatabase(":memory:"), "x", NOTHING).wsl;
  await environment.check();
  assert.deepEqual(wsl(), { state: "closed", name: "Ubuntu", at: null });
  assert.deepEqual(tool("git").places.map(p => [p.system, p.version]), [["Windows", "2.55.0.windows.5"]]);
  await environment.check(true);
  assert.deepEqual([wsl().state, wsl().name, typeof wsl().at], ["read", "Ubuntu 26.04", "number"]);
  assert.deepEqual(tool("git").places.map(p => [p.system, p.version]), [["Windows", "2.55.0.windows.5"], ["Linux", "2.51.0"]]);
  assert.deepEqual(tool("uv").places.at(-1), { system: "Linux", file: "/home/a/.local/bin/uv", version: null, latest: null, compared: false });
  assert.equal(tool("python").places.at(-1)!.version, "3.14.1");
  await environment.check();
  assert.equal(tool("git").places.length, 2, "what was read stays after the Linux closes");
  assert.deepEqual([wsl().state, typeof wsl().at], ["closed", "number"], "but the screen says it is closed and when it was read");
  add("wsl", WSL("echo Ubuntu", "exit 1"));
  await environment.check();
  assert.deepEqual(wsl(), { state: "failed", name: "Ubuntu", at: null });
  assert.equal(tool("git").places.length, 1, "nothing old is shown as if it were read now");
  add("wsl", "exit 1");
  await environment.check();
  assert.deepEqual([wsl().state, tool("git").places.length], ["none", 1]);
});
test("the question asked inside Linux works in a real shell and skips programs of Windows", options, async t => {
  const { environment, tool, dir } = computer(t, { wsl: WSL("echo Ubuntu", `exec /bin/sh -s`), go: "[ \"$1\" = version ] && echo go version go1.27.0 linux/amd64" }, { platform: "win32" });
  process.env.PATH = `${dir}:${PATH_TOOLS}`;
  await environment.check();
  const go = tool("go").places.find(p => p.system === "Linux")!;
  assert.deepEqual([go.version, go.file], ["1.27.0", path.join(dir, "go")]);
  assert.match(tool("node").places.find(p => p.system === "Linux")!.version ?? "", /^\d+\.\d+/);
});
test("every Linux of WSL is listed; closed ones are opened only on request", options, async t => {
  const { environment, add, dir } = computer(t, { wsl: WSL("echo Debian") }, { platform: "win32" });
  process.env.PATH = `${dir}:${PATH_TOOLS}`;
  const list = () => environment.report(openDatabase(":memory:"), "x", NOTHING).distros.map(d => [d.name, d.standard, d.running, d.wsl, d.system]);
  await environment.check();
  assert.deepEqual(list(), [["Ubuntu", true, false, "2", null], ["Debian", false, true, "1", "Debian GNU/Linux 13"]]);
  await environment.check(true);
  assert.deepEqual(list()[0], ["Ubuntu", true, true, "2", "Ubuntu 26.04 LTS"]);
  await environment.check();
  assert.deepEqual(list()[0], ["Ubuntu", true, false, "2", "Ubuntu 26.04 LTS"], "the version stays known after it closes");
  add("wsl", "exit 1");
  await environment.check();
  assert.deepEqual(list(), []);
});
test("review by Codex, 14: the default is the one with the asterisk; changing it forgets the other, and no command names a guess", options, async t => {
  const two = (standard: string) => `case "$*" in
  '--list --quiet') printf 'Ubuntu\\nDebian\\n';;
  '--list --quiet --running') printf 'Ubuntu\\nDebian\\n';;
  '--list --verbose') printf '  NAME STATE VERSION\\n${standard === "Ubuntu" ? "*" : " "} Ubuntu Running 2\\n${standard === "Debian" ? "*" : " "} Debian Running 2\\n';;
  "-d ${standard || "x"} -e sh -s") cat >/dev/null; printf '%s\\n' '@system|${standard} 1' '@git|/usr/bin/git|git version 2.51.0';;
  "-d ${standard || "x"} -e docker"*) echo 'permission denied' >&2; exit 1;;
  *) exit 1;;
esac`;
  const { environment, tool, add, dir } = computer(t, { wsl: two("Debian") }, { platform: "win32" });
  process.env.PATH = `${dir}:${PATH_TOOLS}`;
  const wsl = () => environment.report(openDatabase(":memory:"), "x", NOTHING).wsl;
  await environment.check();
  assert.equal(wsl().name, "Debian 1", "not the first of the list");
  // Only the folder of fakes, so that a Docker of this machine is not the one asked.
  process.env.PATH = dir;
  await environment.test("docker");
  process.env.PATH = `${dir}:${PATH_TOOLS}`;
  assert.ok(tool("docker").fix.some(s => s.command === "wsl --terminate Debian") && !tool("docker").fix.some(s => s.command.includes("Ubuntu")));
  add("wsl", two(""));
  await environment.check();
  assert.deepEqual([wsl().state, tool("git").places.filter(p => p.system === "Linux").length], ["failed", 0], "without a default nothing is opened");
});
test("the fake Python of Windows does not count", options, async t => {
  const { environment, tool, dir } = computer(t, {}, { platform: "win32" });
  mkdirSync(path.join(dir, "WindowsApps"));
  writeFileSync(path.join(dir, "WindowsApps", "python"), "#!/bin/sh\necho Python was not found >&2; exit 9\n"); chmodSync(path.join(dir, "WindowsApps", "python"), 0o755);
  process.env.PATH = path.join(dir, "WindowsApps");
  await environment.check();
  assert.equal(tool("python").state, "missing");
});
