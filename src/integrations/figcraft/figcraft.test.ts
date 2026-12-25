import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { drawScreens, figcraftReference, readScreens } from "./figcraft.ts";
import { fakeFigcraft } from "./fake.ts";

const screen = (more: object = {}) => ({ type: "frame", name: "Login", width: 1440, height: 900, props: { fill: "#ffffff", layout: "vertical" }, children: [{ type: "text", text: "Entrar", props: { fontSize: 24 } }], ...more });
const signal = new AbortController().signal;
const options = { skip: process.platform === "win32" };
function place(t: TestContext) {
  const root = mkdtempSync(path.join(tmpdir(), "design ç-")), folder = path.join(root, "design");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(folder);
  return { root, folder, write: (value: unknown) => writeFileSync(path.join(folder, "telas.json"), typeof value === "string" ? value : JSON.stringify(value)) };
}

test("screens: placed side by side with safe names, and nothing that opens a file or an address", () => {
  const [a, b] = readScreens(JSON.stringify([screen(), screen({ name: "Início / vazio: 1", width: 390, height: 844 })]));
  assert.deepEqual([a!.name, a!.x, b!.name, b!.x], ["01 Login", 0, "02 Início vazio 1", 1540]);
  readScreens(JSON.stringify([screen({ children: [{ type: "vector", path: "M0 0L10 10Z" }] })]));
  const refused = (value: unknown, why: RegExp) => assert.throws(() => readScreens(typeof value === "string" ? value : JSON.stringify(value)), why);
  refused("{", /JSON válido/);
  refused([], /1 a 30 telas/);
  refused([screen({ name: "///" })], /frame com name/);
  refused([screen({ width: "100%" })], /width e height/);
  refused([screen({ width: 1e9 })], /width e height/);
  refused([screen({ children: [{ type: "image", path: "C:/segredo.png" }] })], /tipo “image”/);
  refused([screen({ children: [{ type: "vector", path: "C:\\segredo.svg" }] })], /desenho de um vector/);
  refused([screen({ children: [{ type: "rectangle", props: { fills: [{ type: "image", path: "/etc/passwd" }] } }] })], /“path” não é aceito/);
  refused([screen({ children: [{ type: "text", text: "x", props: { interactions: [] } }] })], /interactions/);
  refused([screen({ children: [{ type: "text", text: "x", children: [] }] })], /só um frame/);
  refused([screen({ parent: "0:1" })], /“parent”/);
  let deep: object = { type: "frame" };
  for (let i = 0; i < 40; i++) deep = { type: "frame", children: [deep] };
  refused([screen({ children: [deep] })], /níveis/);
});

test("drawing: only node.create runs, confined to the folder, and leaves one picture per screen", options, async t => {
  const { root, folder, write } = place(t), program = fakeFigcraft(root);
  write([screen(), screen({ name: "Painel" })]);
  mkdirSync(path.join(folder, "telas"));
  writeFileSync(path.join(folder, "telas", "antiga.png"), "x");
  assert.deepEqual(await drawScreens(program, folder, signal), { state: "drawn", images: ["01 Login.png", "02 Painel.png"] });
  assert.deepEqual(readdirSync(folder).sort(), ["telas", "telas.figcraft", "telas.json"]);
  const calls = readFileSync(path.join(root, "figcraft.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l));
  const run = calls.find(c => c.args[0] === "run");
  assert.deepEqual([...new Set(run.steps.map((s: { command: string }) => s.command))], ["node.create"]);
  for (const c of calls.filter(c => c.args.includes("--out") || c.args.includes("-o"))) assert.deepEqual(c.args.slice(-4), ["--automation-read-root", folder, "--automation-write-root", folder]);
  assert.match(await figcraftReference(program, root, signal), /\{type: rectangle[\s\S]*fontSize/);
});

test("drawing: what the AI can fix goes back to it, the rest stops", options, async t => {
  const { root, folder, write } = place(t);
  assert.deepEqual(await drawScreens(fakeFigcraft(root), folder, signal), { state: "refused", detail: "Falta o arquivo design/telas.json." });
  write([screen({ props: { fontSizze: 1 } })]);
  const odd = await drawScreens(fakeFigcraft(root), folder, signal);
  assert.ok(odd.state === "refused" && /fontSizze/.test(odd.detail) && !odd.detail.includes(root));
  write([screen()]);
  const old = await drawScreens(fakeFigcraft(root, "velho"), folder, signal);
  assert.ok(old.state === "failed" && /Atualize o FigCraft/.test(old.detail));
  assert.equal((await drawScreens(fakeFigcraft(root, "sem-imagem"), folder, signal)).state, "failed");
  assert.equal((await drawScreens(fakeFigcraft(root, "preso"), folder, signal, 500)).state, "failed");
  assert.equal((await drawScreens(fakeFigcraft(root, "preso"), folder, AbortSignal.timeout(300))).state, "stopped");
  assert.ok(!existsSync(path.join(folder, ".roteiro.json")));
  // A link in the project must not take the drawing somewhere else.
  const outside = path.join(root, "fora");
  mkdirSync(outside); writeFileSync(path.join(outside, "telas.json"), JSON.stringify([screen()]));
  symlinkSync(outside, path.join(root, "ligado"));
  assert.equal((await drawScreens(fakeFigcraft(root), path.join(root, "ligado"), signal)).state, "refused");
  assert.deepEqual(readdirSync(outside), ["telas.json"]);
});
