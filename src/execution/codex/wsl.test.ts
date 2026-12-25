import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { geminiCases } from "../gemini/checks.ts";
import { codexCases } from "./checks.ts";
import { codexEnvironment, superviseCodex } from "./codex-cli.ts";
import { findCodexInWsl, readProbe, wslName, wslProgram, wslTarget } from "./wsl.ts";

const root = mkdtempSync(path.join(tmpdir(), "codex wsl é-"));
const original = { ...wslProgram };
after(() => { Object.assign(wslProgram, original); rmSync(root, { recursive: true, force: true }); });
/** The guarantee depends on process namespaces, as in the real Linux. */
const able = (() => { try { execFileSync("setpriv", ["--pdeathsig", "KILL", "unshare", "--user", "--map-current-user", "--pid", "--fork", "--kill-child", "--mount-proc", "--", "true"], { stdio: "ignore" }); return true; } catch { return false; } })();
const options = { skip: process.platform === "win32" || !able };

const bin = path.join(root, "bin");
mkdirSync(bin);
const program = (file: string, body: string) => { writeFileSync(file, body); chmodSync(file, 0o755); return file; };
program(path.join(bin, "wslpath"), `#!/bin/sh\n[ -e "$2" ] && printf '%s\\n' "$2"\n`);
// Like the real one: ending it does not end what it started in Linux.
wslProgram.file = program(path.join(root, "wsl.exe"), `#!${process.execPath}
const { spawn } = require("child_process"); let args = process.argv.slice(2);
if (args[0] === "-d") { if (args[1] !== "Ubuntu") process.exit(1); args = args.slice(2); }
if (args[0] !== "--exec") process.exit(2);
spawn(args[1], args.slice(2), { stdio: "inherit", detached: true, env: { ...process.env, PATH: ${JSON.stringify(bin)} + ":/usr/bin:/bin:/mnt/c/Windows", WSL_DISTRO_NAME: "Ubuntu" } }).on("exit", c => process.exit(c ?? 1));
`);
Object.assign(wslProgram, { beatMs: 300, silenceSeconds: 3 });
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
const inWsl = (file: string) => wslName({ distro: "Ubuntu", file });
const start = (work: string, script: string, more = {}) => superviseCodex({ file: inWsl("/bin/sh"), args: ["-c", script], cwd: work, env: codexEnvironment(), timeoutMs: 30_000, ...more });
const folder = () => mkdtempSync(path.join(root, "t-"));
/** Grows while the command lives. */
const LOOP = "(i=0; while [ $i -lt 200 ]; do echo x >> vivo.txt; sleep 0.1; i=$((i+1)); done)";
const size = (work: string) => { try { return statSync(path.join(work, "vivo.txt")).size; } catch { return 0; } };
const begun = async (work: string) => { for (let i = 0; i < 100 && size(work) < 6; i++) await wait(100); assert.ok(size(work) >= 6, "it started"); };
const stopped = async (work: string) => { const before = size(work); await wait(700); return size(work) === before; };

test("the name of a program in WSL is only accepted whole", () => {
  assert.deepEqual(wslTarget("wsl:Ubuntu-26.04:/home/a b/codex"), { distro: "Ubuntu-26.04", file: "/home/a b/codex" });
  for (const bad of ["C:\\codex.exe", "wsl:Ubu ntu:/x", "wsl:Ubuntu:x", "wsl:--shutdown;:/x", "/usr/bin/codex"]) assert.equal(wslTarget(bad), null);
  assert.equal(readProbe("nada"), null);
  assert.deepEqual(readProbe("@codex|Ubuntu|\n"), { distro: "Ubuntu", program: null, signedIn: false });
  assert.equal(readProbe("@codex|Ubuntu|/usr/bin/codex\r\n@conta|sim\r\n")!.signedIn, true);
});

test("arguments, input, folder and exit code arrive exactly, and nothing of Windows is inherited", options, async () => {
  const work = folder(), args = ["um dois", `a"b'c\\d$HOME\`id\`%PATH%`, "", "ação"], schema = path.join(work, "formato ç.json");
  writeFileSync(schema, "{}");
  const show = program(path.join(work, "mostra"), `#!${process.execPath}\nconst fs = require("fs"); console.log(JSON.stringify({ args: process.argv.slice(2), input: fs.readFileSync(0, "utf8"), cwd: process.cwd(), path: process.env.PATH, interop: process.env.WSL_INTEROP })); process.exit(7);`);
  const input = "FIM\n$(touch x)\n'\"ç\n" + "z".repeat(300_000);
  const result = await superviseCodex({ file: inWsl(show), args: [...args, schema], paths: [schema], cwd: work, env: { ...process.env, WSL_INTEROP: "/run/x" }, input, timeoutMs: 30_000, maxBytes: 4_000_000 });
  const got = JSON.parse(result.stdout);
  assert.deepEqual([got.args, got.input === input, got.cwd, result.exitCode, result.treeEnded], [[...args, schema], true, work, 7, true]);
  assert.ok(!got.path.includes("/mnt/") && got.interop === undefined);
  assert.ok(!existsSync(path.join(work, "x")) && !result.stderr.includes("@fim"));
});

test("the view of the disk made for Gemini also holds inside the WSL", { skip: options.skip || !existsSync("/usr/bin/bwrap") }, async () => {
  const agy = program(path.join(root, "agy"), "#!/bin/sh\necho 1.6.4\n"), home = process.env.HOME;
  process.env.HOME = path.join(root, "casa"); mkdirSync(process.env.HOME, { recursive: true });
  try { for (const item of geminiCases(() => inWsl(agy), () => {}).filter(c => /instalado|só na pasta|só a pasta|guardados|Interromper/.test(c.name))) assert.ok(await item.run(), item.name); } finally { process.env.HOME = home; }
});

test("nothing survives in Linux: finished, cancelled, out of time, or the Primorion gone", options, async () => {
  let work = folder();
  // Its own session, as the sandbox of Codex starts commands.
  const done = await start(work, `setsid sh -c '${LOOP}' >/dev/null 2>&1 & sleep 1; exit 0`);
  assert.deepEqual([done.status, done.treeEnded, await stopped(work)], ["exited", true, true]);

  work = folder();
  const abort = new AbortController(), running = start(work, `setsid sh -c '${LOOP}' & wait`, { signal: abort.signal });
  await begun(work);
  abort.abort();
  const cancelled = await running;
  assert.deepEqual([cancelled.status, cancelled.treeEnded, await stopped(work)], ["cancelled", true, true]);

  work = folder();
  const late = await start(work, LOOP, { timeoutMs: 1500 });
  assert.deepEqual([late.status, late.treeEnded, await stopped(work)], ["timeout", true, true]);

  // The whole Primorion is killed: nobody is left to clean up, so Linux notices the silence.
  work = folder();
  const harness = spawn(process.execPath, ["--input-type=module", "-e", `
    import { superviseCodex } from ${JSON.stringify(new URL("./codex-cli.ts", import.meta.url).href)};
    import { wslProgram } from ${JSON.stringify(new URL("./wsl.ts", import.meta.url).href)};
    Object.assign(wslProgram, ${JSON.stringify(wslProgram)});
    await superviseCodex({ file: "wsl:Ubuntu:/bin/sh", args: ["-c", ${JSON.stringify(LOOP)}], cwd: ${JSON.stringify(work)}, env: process.env, timeoutMs: 60000 });`], { stdio: "ignore" });
  await begun(work);
  harness.kill("SIGKILL");
  let over = false;
  for (let i = 0; i < 12 && !over; i++) over = await stopped(work);
  assert.ok(over, "it ended by itself");
});

test("a problem before the start is not taken as an answer of Codex", options, async () => {
  const gone = await superviseCodex({ file: inWsl("/nao/existe"), args: [], cwd: folder(), env: {}, timeoutMs: 30_000 });
  assert.ok(gone.exitCode !== 0 && gone.treeEnded);
  const other = await superviseCodex({ file: "wsl:Debian:/bin/sh", args: ["-c", "echo oi"], cwd: folder(), env: {}, timeoutMs: 30_000 });
  assert.deepEqual([other.exitCode !== 0, other.stdout, other.treeEnded], [true, "", false], "a Linux that does not answer proves nothing");
});

const sandboxes = (() => { try { execFileSync("bwrap", ["--ro-bind", "/", "/", "--unshare-pid", "--proc", "/proc", "true"], { stdio: "ignore" }); return true; } catch { return false; } })();
test("the proofs of Codex work through WSL, with a real sandbox inside", { skip: options.skip || !sandboxes }, async () => {
  const file = program(path.join(bin, "codex"), `#!${process.execPath}
const { spawnSync } = require("child_process"); const fs = require("fs"); const args = process.argv.slice(2);
if (args[0] === "--version") { console.log("codex-cli 0.172.0"); process.exit(0); }
if (args.includes("--help")) { console.log("--json --ephemeral --ignore-user-config --ignore-rules --strict-config --output-schema --skip-git-repo-check --permission-profile"); process.exit(0); }
if (args[0] === "login") process.exit(0);
if (args[0] === "exec") { JSON.parse(fs.readFileSync(args[args.indexOf("--output-schema") + 1], "utf8")); fs.writeFileSync("tarefa.txt", "ok"); console.log(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: '{"resumo":"ok"}' } })); console.log(JSON.stringify({ type: "turn.completed" })); process.exit(0); }
const bind = args.some(a => a.includes('"."="write"')) ? "--bind" : "--ro-bind", here = process.cwd();
const system = ["/usr", "/bin", "/lib", "/lib64", "/etc"].filter(p => fs.existsSync(p)).flatMap(p => ["--ro-bind", p, p]);
const granted = [...(args.find(a => a.startsWith("permissions.harness.filesystem=")) ?? "").matchAll(/"([/][^"]+)"="read"/g)].flatMap(m => ["--ro-bind", m[1], m[1]]);
// The real one starts its own program again inside the sandbox, so it has to be visible there.
const again = ["/bin/sh", "-c", 'test -x "$0" || { echo "bwrap: execvp $0: No such file or directory" >&2; exit 1; }; exec "$@"', process.argv[1]];
process.exit(spawnSync("bwrap", [...system, ...granted, "--proc", "/proc", "--dev", "/dev", bind, here, here, "--chdir", here, "--unshare-net", "--unshare-pid", ...again, ...args.slice(args.indexOf("--") + 1)], { stdio: "inherit" }).status ?? 1);
`);
  const probe = await findCodexInWsl();
  assert.deepEqual(probe, { distro: "Ubuntu", program: { distro: "Ubuntu", file }, signedIn: false });
  const failed: string[] = [];
  for (const item of codexCases(() => wslName(probe!.program!), () => {})) {
    if (/internet/.test(item.name)) continue; // Needs a connection to be meaningful.
    try { await item.run(); } catch (error) { failed.push(`${item.name}: ${(error as Error).message}`); }
  }
  assert.deepEqual(failed, []);
});
