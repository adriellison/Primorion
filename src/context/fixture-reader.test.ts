import assert from "node:assert/strict";
import { linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readFixture } from "./fixture-reader.ts";

test("reject absent root, hard-linked file, directory junction and linked ancestor", t => {
  const temp = mkdtempSync(join(import.meta.dirname, "links-"));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const root = join(temp, "project");
  const alias = join(temp, "alias");
  assert.throws(() => readFixture(root, "README.md"), /unsafe/);
  mkdirSync(root);
  mkdirSync(join(root, "nested"));
  writeFileSync(join(temp, "outside"), "synthetic");
  linkSync(join(temp, "outside"), join(root, "README.md"));
  assert.throws(() => readFixture(root, "README.md"), /unsafe/);
  symlinkSync(root, alias, "junction");
  assert.throws(() => readFixture(alias, "AGENTS.md"), /unsafe/);
  assert.throws(() => readFixture(join(alias, "nested"), "README.md"), /unsafe/);
});
