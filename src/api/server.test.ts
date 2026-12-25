import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { RealExecutor } from "../core/runs/real-executor.ts";
import { startServer } from "./server.ts";

test("API: session, origin, full run, persistence across restart and single owner", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "harness-api-"));
  const databasePath = path.join(dir, "t.sqlite");
  const real = new RealExecutor({ evidencePath: path.join(dir, "nenhuma.json"), workspacesPath: path.join(dir, "trabalho") });
  let server = await startServer({ port: 0, databasePath, real });
  const call = async (route: string, body?: unknown, status = 200, headers: Record<string, string> = {}) => {
    const response = await fetch(server.url + route, {
      method: body === undefined ? "GET" : "POST",
      headers: { Authorization: `Bearer ${server.token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const value = await response.json() as any;
    assert.equal(response.status, status, JSON.stringify(value));
    return value;
  };
  try {
    await assert.rejects(startServer({ port: 0, databasePath }), /já está aberto/);
    await call("/api/state", undefined, 401, { Authorization: "Bearer x" });
    await call("/api/state", undefined, 403, { Origin: "https://evil.invalid" });
    await call("/api/nada", undefined, 404);
    await call("/api/projects", { name: "" }, 400);
    const state = await call("/api/state");
    assert.equal(state.real.ready, false);
    // Review by Codex, 11: a backup that was created can always come back.
    for (const n of [1, 2]) await call("/api/skills", { id: null, expectedVersion: 0, body: { name: `Grande ${n}`, description: "", files: [{ path: "SKILL.md", content: "x" }, ...Array.from({ length: 25 }, (_, i) => ({ path: `a${i}.md`, content: "a".repeat(90_000) }))] } });
    const backup = await call("/api/backup");
    assert.ok(JSON.stringify(backup).length > 4 * 1024 * 1024);
    assert.equal((await call("/api/backup", backup)).skipped.length, 0);
    await call("/api/projects", { name: "x".repeat(5 * 1024 * 1024) }, 413);
    const project = await call("/api/projects", { name: "P", description: "", rootPath: "", workflowId: "implementacao", team: state.agents.map((a: any) => a.id) });
    await call("/api/projects", { name: "P", description: "", rootPath: "relativo", workflowId: "implementacao", team: [] }, 400);
    const created = await call("/api/runs", { projectId: project.id, title: "T", objective: "O", criteria: "C", scenario: "success", requireApproval: true });
    let detail = await call(`/api/runs/${created.id}/advance`, { untilDecision: true });
    assert.equal(detail.run.state, "AWAITING_APPROVAL");
    const { token } = server;
    await server.close();
    server = await startServer({ port: 0, databasePath, real });
    assert.notEqual(server.token, token);
    const again = await call(`/api/runs/${created.id}`);
    assert.equal(again.fingerprint, detail.fingerprint);
    await call(`/api/runs/${created.id}/control`, { pace: "etapa" });
    detail = await call(`/api/runs/${created.id}/decide`, { decision: "approved", reason: "ok", fingerprint: (await call(`/api/runs/${created.id}`)).fingerprint });
    assert.equal(detail.run.state, "COMPLETED");
    const cursor = detail.events[2].sequence;
    assert.equal((await call(`/api/runs/${created.id}/events/${cursor}`)).events.length, detail.events.length - 3);
    await call(`/api/runs/${created.id}/advance`, { untilDecision: true }, 409);
    assert.equal((await call("/api/diagnostics")).database.integrity, "ok");
  } finally {
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("review by Codex 0.19.0, B3 and B4: the stop holds every diagnostic, survives a restart and ends only by the button", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "harness-parar-")), trace = path.join(dir, "rodou.txt"), script = path.join(dir, "v.mjs");
  writeFileSync(script, `import { appendFileSync } from "node:fs"; appendFileSync(${JSON.stringify(trace)}, "x"); console.log("começou"); setInterval(() => {}, 1000);`);
  let asked = 0, looked = 0;
  // `programs` is read by every check and account test, before anything starts.
  const environment = { programs: () => { looked++; return { claude: null, codex: null, gemini: null, opencode: null }; }, scripts: { claude: script, codex: script, gemini: script, opencode: script }, fetch: (async () => { asked++; throw new Error("offline"); }) as typeof fetch };
  const real = new RealExecutor({ evidencePath: path.join(dir, "nenhuma.json"), workspacesPath: path.join(dir, "trabalho"), claude: () => null, codex: () => null });
  const open = () => startServer({ port: 0, databasePath: path.join(dir, "t.sqlite"), real, environment });
  let server = await open();
  const call = async (route: string, body?: object) => {
    const response = await fetch(`${server.url}/api/${route}`, { method: body ? "POST" : "GET", headers: { Authorization: `Bearer ${server.token}`, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: await response.json() as any };
  };
  const ran = () => existsSync(trace) ? readFileSync(trace, "utf8").length : 0;
  const until = async (ready: () => boolean | Promise<boolean>) => { for (let i = 0; i < 400 && !await ready(); i++) await new Promise(r => setTimeout(r, 25)); assert.ok(await ready()); };
  const refused = async () => {
    const before = [ran(), asked, looked];
    for (const [action, body] of [["check", {}], ["check", { linux: true }], ["updates", {}], ["test", { tool: "claude" }], ["test", { tool: "docker" }], ["verify", { tool: "claude" }], ["verify", { tool: "codex" }]] as const) {
      const { status, body: answer } = await call(`diagnostics/${action}`, body);
      assert.equal(status, 409, action); assert.match(answer.error, /Tudo está parado/, action);
    }
    await new Promise(r => setTimeout(r, 200));
    assert.deepEqual([ran(), asked, looked], before, "nothing started");
  };
  try {
    await until(async () => (await call("diagnostics")).body.checkedAt !== null);
    // Preferences do not stop anything, so they may not say that everything is stopped.
    assert.equal((await call("diagnostics/verify", { tool: "claude" })).status, 200);
    await until(() => ran() === 1);
    assert.equal((await call("preferences", { paused: true })).status, 400);
    assert.deepEqual([(await call("state")).body.settings.paused, (await call("diagnostics")).body.verification.running], ["", true]);

    assert.equal((await call("stop-all", {})).status, 200);
    assert.deepEqual([(await call("state")).body.settings.paused, (await call("diagnostics")).body.verification.running], ["sim", false], "it answers when the verification is over");
    await refused();
    for (const paused of [false, "sim", "", null, 0]) assert.equal((await call("preferences", { paused })).status, 400);
    assert.equal((await call("preferences", { ai: "codex", off: true })).status, 200);
    assert.equal((await call("settings", { theme: "dark", paused: false })).status, 200);
    assert.equal((await call("state")).body.settings.paused, "sim");

    await server.close();
    const before = looked;
    server = await open();
    await new Promise(r => setTimeout(r, 200));
    assert.equal(looked, before, "opening while paused checks nothing");
    await refused();

    assert.equal((await call("resume-all", {})).status, 200);
    assert.equal((await call("state")).body.settings.paused, "");
    await until(async () => (await call("diagnostics")).body.checkedAt !== null);
    assert.equal((await call("diagnostics/verify", { tool: "claude" })).status, 200);
    await until(() => ran() === 2);
  } finally {
    await server.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});
