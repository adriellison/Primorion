import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { Environment } from "./environment.ts";
import { ADMIN, POWERSHELL, runSteps, UBUNTU, windowScript, type Terminal } from "./installer.ts";

const statusOf = (script: string) => /\$situacao = '([^']+)'/.exec(script)![1]!;
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
const until = async (ready: () => boolean) => { for (let i = 0; i < 300 && !ready(); i++) await wait(25); assert.ok(ready()); };

test("the window: quotes of a text never become code, Linux commands travel in base64, and only the admin step asks Windows for it", () => {
  const script = windowScript("Instalar d'água ’;Remove-Item x;’", [{ where: UBUNTU, command: `echo "a 'b' $HOME"` }, { where: ADMIN, command: "wsl --install" }, { where: POWERSHELL, command: "winget install X", note: "não 'é' nada" }], "Ubuntu-24.04; rm", "/tmp/s.txt");
  assert.match(script, /'Instalar d''água ’’;Remove-Item x;’’'/);
  assert.doesNotMatch(script, /-d Ubuntu/, "a name that is not a plain name is left out");
  const sent = /echo ([\w+/=]+)\|base64 -d/.exec(script)![1]!;
  assert.match(Buffer.from(sent, "base64").toString(), /set -o pipefail\n.*\necho "a 'b' \$HOME"\n$/);
  assert.equal(script.match(/-Verb RunAs/g)!.length, 1);
});

test("the steps are followed by the file, and a window closed in the middle is not a success", async () => {
  const seen: number[] = [], steps = [1, 2].map(n => ({ where: POWERSHELL, command: `passo ${n}` }));
  const good: Terminal = async s => { writeFileSync(statusOf(s), "1"); await wait(500); writeFileSync(statusOf(s), "2"); await wait(500); writeFileSync(statusOf(s), "fim 1"); };
  assert.equal(await runSteps(good, "t", steps, "", n => { if (!seen.includes(n)) seen.push(n); }), true);
  assert.deepEqual(seen, [1, 2]);
  assert.equal(await runSteps(async s => writeFileSync(statusOf(s), "1"), "t", steps, "", () => {}), false);
  // A failed window stays open waiting for Enter, and the answer does not wait with it.
  assert.equal(await runSteps(s => { writeFileSync(statusOf(s), "fim 0"); return new Promise(() => {}); }, "t", steps, "", () => {}), false);
});

test("installing: finding the program decides, one at a time, nothing while everything is stopped, and only known tools", async t => {
  const dir = mkdtempSync(path.join(tmpdir(), "instalar-")), before = process.env.PATH;
  let paused = false, finish = () => {}, creates = true, opened = 0;
  const terminal: Terminal = async s => { opened++; await new Promise<void>(done => { finish = done; }); if (creates) { const file = path.join(dir, "pnpm"); writeFileSync(file, "#!/bin/sh\necho 9.1.0\n"); chmodSync(file, 0o755); } writeFileSync(statusOf(s), "fim 1"); };
  process.env.PATH = dir;
  const environment = new Environment({ clock: () => 5, platform: "linux", programs: () => ({ claude: null, codex: null, gemini: null, opencode: null }), paused: () => paused, terminal });
  t.after(async () => { process.env.PATH = before; await environment.close(); rmSync(dir, { recursive: true, force: true }); });
  const no = { ready: false, reason: "", checkedAt: null, claudeVersion: null }, real = { ...no, claude: no, codex: no, gemini: no, opencode: no } as never;
  const now = () => environment.report({ prepare: () => ({ get: () => ({}) }) } as never, "", real).installation!, tool = (name: string) => environment.tools(real).find(x => x.command === name)!;
  await environment.check();
  assert.deepEqual([tool("pnpm").state, tool("pnpm").can, tool("playwright").can, tool("dbflux").can], ["missing", ["install"], [], []]);
  assert.throws(() => environment.install("rm -rf", "install"), /não conhece/);
  assert.throws(() => environment.install("dbflux", "install"), /site oficial/);
  paused = true; assert.throws(() => environment.install("pnpm", "install"), /Tudo está parado/); paused = false;
  assert.equal(opened, 0);
  creates = false; environment.install("pnpm", "install");
  assert.throws(() => environment.install("uv", "install"), /Espere terminar: pnpm/);
  finish(); await until(() => now().state === "failed");
  assert.match(now().detail, /não encontrei o pnpm/);
  creates = true; environment.install("pnpm", "install"); finish(); await until(() => now().state === "done");
  assert.equal(tool("pnpm").state, "ok");
});

test("where the window cannot open, the commands are only shown", async t => {
  const environment = new Environment({ clock: () => 5, platform: "linux", programs: () => ({ claude: null, codex: null, gemini: null, opencode: null }) });
  t.after(() => environment.close());
  assert.throws(() => environment.install("pnpm", "install"), /Copie os comandos/);
});
