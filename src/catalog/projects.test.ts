import assert from "node:assert/strict";
import { test } from "node:test";
import { FixtureCatalog } from "./projects.ts";

test("registration isolates metadata, rules and explicit missing states", () => {
  const catalog = new FixtureCatalog();
  assert.throws(() => catalog.read("atlas", "README.md"), /denied/);
  catalog.register("atlas").id = "brisa";
  catalog.register("brisa");
  catalog.list()[0].name = "changed";
  assert.deepEqual(catalog.list().map(p => p.name), ["Atlas", "Brisa"]);
  const atlas = catalog.context("atlas");
  assert.equal(atlas.schemaVersion, 1);
  assert.equal(atlas.project.source, "fixture://atlas");
  assert.equal(atlas.project.logo, "missing");
  assert.ok(Number.isFinite(Date.parse(atlas.loadedAt)));
  assert.equal(atlas.readme.status, "loaded");
  assert.match(atlas.readme.text, /Atlas/);
  atlas.readme.text = "changed";
  assert.notDeepEqual(catalog.context("atlas").readme, atlas.readme);
  assert.equal(atlas.rules.status, "missing");
  const brisa = catalog.context("brisa");
  assert.equal(brisa.readme.status, "missing");
  assert.equal(brisa.rules.status, "loaded");
  assert.match(brisa.rules.text, /Brisa/);
});

test("reject unlisted IDs, absolute paths, traversal, alternate streams and aliases", () => {
  const catalog = new FixtureCatalog();
  catalog.register("atlas");
  for (const path of ["../brisa", "..\\brisa\\AGENTS.md", "/README.md", "C:\\README.md",
    "\\\\host\\share", "README.md:stream", "README.md.", ".env", "README.md\0", "%2e%2e/README.md"]) {
    assert.throws(() => catalog.register(path), /denied/);
    assert.throws(() => catalog.read("atlas", path as "README.md"), /denied/);
  }
});

test("removal preserves files and revocation survives removal within session", () => {
  const catalog = new FixtureCatalog();
  catalog.register("atlas");
  catalog.register("brisa");
  const before = catalog.context("atlas").readme;
  assert.ok(catalog.remove("atlas"));
  assert.throws(() => catalog.context("atlas"), /denied/);
  catalog.register("atlas");
  assert.deepEqual(catalog.context("atlas").readme, before);
  catalog.revoke("atlas");
  assert.throws(() => catalog.context("atlas"), /denied/);
  assert.throws(() => catalog.read("atlas", "README.md"), /denied/);
  catalog.remove("atlas");
  assert.throws(() => catalog.register("atlas"), /denied/);
  assert.equal(catalog.context("brisa").rules.status, "loaded");
});
