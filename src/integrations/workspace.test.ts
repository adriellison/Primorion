import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { workspaceFile, workspaceName } from "./workspace.ts";

const place = (t: TestContext) => {
  const dir = mkdtempSync(path.join(tmpdir(), "ws-")); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const front = path.join(dir, "front"), back = path.join(dir, "back"), aside = path.join(dir, "dados");
  mkdirSync(front); mkdirSync(back);
  return { front, back, aside, both: [{ name: "front", path: front }, { name: "API", path: back }] };
};
const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));

test("the workspace is made in the project's folder, with every folder, and keeps what the operator adjusted", t => {
  const { front, back, aside, both } = place(t), project = { id: "p1", name: "Loja: A/B" };
  const file = workspaceFile(aside, project, both.slice(0, 1));
  assert.equal(file, path.join(front, "Loja A B.code-workspace"));
  assert.deepEqual(read(file).folders, [{ name: "front", path: "." }]);
  writeFileSync(file, JSON.stringify({ folders: [{ path: "." }], settings: { "editor.fontSize": 15 } }));
  assert.equal(workspaceFile(aside, project, both), file);
  assert.deepEqual(read(file), { folders: [{ path: "." }, { name: "API", path: "../back" }], settings: { "editor.fontSize": 15 } }, "a new folder of the project goes in");
  writeFileSync(file, "// ajustado");
  assert.equal(workspaceFile(aside, project, both), file);
  assert.equal(readFileSync(file, "utf8"), "// ajustado");
  assert.deepEqual([readdirSync(front), readdirSync(back)], [["Loja A B.code-workspace"], []]);
});
test("a workspace that the project already has is used and never changed; with several, the latest", t => {
  const { front, aside, both } = place(t), project = { id: "p1", name: "App" };
  mkdirSync(path.join(front, "pasta.code-workspace"));
  const team = path.join(front, "time.code-workspace"), other = path.join(front, "outro.code-workspace");
  writeFileSync(team, "{}");
  assert.equal(workspaceFile(aside, project, both), team);
  writeFileSync(other, "{}"); utimesSync(other, 1, 1);
  assert.equal(workspaceFile(aside, project, both), team);
  assert.equal(readFileSync(team, "utf8"), "{}");
});
test("when the folder does not accept it, the workspace stays with the operator's data", t => {
  const { front, back, aside, both } = place(t);
  mkdirSync(path.join(front, "App.code-workspace"));
  const file = workspaceFile(aside, { id: "p1", name: "App" }, both);
  assert.equal(file, path.join(aside, "p1", "App.code-workspace"));
  assert.deepEqual(read(file).folders.map((f: any) => f.path), [front, back]);
  assert.deepEqual(readdirSync(front), ["App.code-workspace"]);
});
test("names that Windows refuses never become the file", () => {
  assert.deepEqual(["CON", "nul.x", "...", " a. ", "Console"].map(workspaceName), ["Projeto", "Projeto", "Projeto", "a", "Console"]);
});
