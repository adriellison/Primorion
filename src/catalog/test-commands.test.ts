import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { detectTests } from "./test-commands.ts";

const guess = (files: Record<string, string>) => {
  const dir = mkdtempSync(path.join(tmpdir(), "harness-guess-"));
  try { for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text); return detectTests(dir).map(p => p.commands); } finally { rmSync(dir, { recursive: true, force: true }); }
};
test("tests are guessed from what is in the folder", () => {
  assert.deepEqual(guess({ "README.md": "x" }), []);
  assert.deepEqual(guess({ "Api.sln": "" }), [["dotnet build", "dotnet test"]]);
  assert.deepEqual(guess({ "package.json": '{"scripts":{"test":"node --test"}}', "package-lock.json": "{}" }), [["npm ci", "npm test"]]);
  assert.deepEqual(guess({ "package.json": '{"scripts":{"test":"vitest"}}', "pnpm-lock.yaml": "" }), [["pnpm install --frozen-lockfile", "pnpm test"]]);
  assert.deepEqual(guess({ "package.json": '{"scripts":{"test":"echo \\"Error: no test specified\\" && exit 1"}}' }), [], "the placeholder of npm init proves nothing");
  assert.deepEqual(guess({ "package.json": "{quebrado" }), []);
  assert.deepEqual(guess({ "requirements.txt": "pytest==8\n", "go.mod": "module x" }), [["python -m pytest"], ["go vet ./...", "go test ./..."]]);
  assert.deepEqual(detectTests("/nao/existe"), []);
});
