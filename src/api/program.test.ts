import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const open = async (t: TestContext, dir: string, port: number) => {
  const child = spawn(process.execPath, [fileURLToPath(new URL("./server.ts", import.meta.url)), "--programa", String(port)], { stdio: ["pipe", "pipe", "ignore"], env: { ...process.env, AGENT_HARNESS_DATA: dir } });
  t.after(() => { child.kill("SIGKILL"); });
  const lines = createInterface({ input: child.stdout }), told: Record<string, string>[] = [];
  lines.on("line", line => { told.push(JSON.parse(line)); });
  await once(lines, "line");
  /** Waits until the program is told something, in any order. */
  const until = async (estado: string) => { while (told.at(-1)?.estado !== estado) await once(lines, "line"); };
  return { child, told, until, said: told.find(m => m.estado !== "ajustes") ?? (await once(lines, "line"), told.find(m => m.estado !== "ajustes")!), ended: once(child, "exit") as Promise<[number | null]> };
};
const folder = (t: TestContext) => { const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "harness-programa-"))); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir; };

test("as a program: says where it is, ends when asked, and when the window that opened it is gone", async t => {
  const dir = folder(t);
  for (const end of ["ask", "gone"] as const) {
    const { child, said, ended } = await open(t, dir, 0);
    assert.equal(said.estado, "aberto");
    assert.equal((await fetch(said.endereco!)).status, 200);
    assert.ok(existsSync(path.join(dir, "agent-harness.sqlite")));
    if (end === "ask") child.stdin.write("desligar\n"); else child.stdin.end();
    assert.equal((await ended)[0], 0);
    await assert.rejects(fetch(said.endereco!));
  }
});

test("as a program: the reason for not opening is told in words", async t => {
  const dir = folder(t);
  const first = await open(t, dir, 0);
  const second = await open(t, dir, 0);
  assert.deepEqual([second.said.estado, (await second.ended)[0]], ["erro", 1]);
  assert.match(second.said.motivo!, /já está aberto/);
  first.child.stdin.end();
  await first.ended;
  const busy = createServer().listen(0, "127.0.0.1");
  t.after(() => busy.close());
  await once(busy, "listening");
  const third = await open(t, dir, (busy.address() as { port: number }).port);
  assert.match(third.said.motivo!, /Outro programa já usa/);
});

test("as a program: the tray stops the agents and lets them work, and hears when the screen does it", async t => {
  const { child, told, until, ended, said } = await open(t, folder(t), 0);
  await until("trabalhando");
  child.stdin.write("parar\n");
  await until("parado");
  child.stdin.write("parar\nreligar\n"); // Asked twice, it stops once.
  await until("trabalhando");
  const page = await (await fetch(said.endereco!)).text(), token = /harness-token" content="([0-9a-f]+)/.exec(page)![1]!;
  assert.match(page, /data-theme="system"/);
  await fetch(`${said.endereco}/api/stop-all`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: "{}" });
  await until("parado");
  await fetch(`${said.endereco}/api/settings`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ opening: "browser", theme: "dark" }) });
  await until("ajustes");
  assert.deepEqual(told.at(-1), { estado: "ajustes", tema: "dark", abrir: "browser", barra: "primorion", cena: "on-on-on-on", mover: "on" });
  child.stdin.write("desligar\n");
  await ended;
  assert.deepEqual(told.map(m => m.estado), ["ajustes", "aberto", "trabalhando", "parado", "trabalhando", "parado", "ajustes", "encerrando", "encerrando"]);
  assert.match(told.at(-1)!.passo!, /Salvando/);
});

test("as a program: when nobody listens any more, the server still ends well and lets go of the data", async t => {
  const dir = folder(t), first = await open(t, dir, 0);
  await first.until("trabalhando");
  first.child.stdout.destroy();
  first.child.stdin.end();
  assert.equal((await first.ended)[0], 0);
  assert.equal((await open(t, dir, 0)).said.estado, "aberto");
});
