import assert from "node:assert/strict";
import { test } from "node:test";
import { supervisorCases } from "./checks.ts";
import { quoteWindowsArgument, reducedEnvironment } from "./supervisor.ts";

for (const item of supervisorCases) test(item.name, async () => { await item.run(); });

test("Windows quoting follows CommandLineToArgvW", () => {
  assert.equal(quoteWindowsArgument("simples"), "simples");
  assert.equal(quoteWindowsArgument(""), '""');
  assert.equal(quoteWindowsArgument("a b\\"), '"a b\\\\"');
  assert.equal(quoteWindowsArgument('{"a":"b c"}'), '"{\\"a\\":\\"b c\\"}"');
  assert.equal(quoteWindowsArgument('x\\"y'), '"x\\\\\\"y"');
});

test("credentials and the parent Claude session do not reach programs", () => {
  Object.assign(process.env, { MEU_TOKEN: "x", ANTHROPIC_API_KEY: "x", CLAUDECODE: "1" });
  process.env.DATABASE_URL = "marcador"; process.env.MINHA_COISA = "marcador";
  const env = reducedEnvironment();
  delete process.env.DATABASE_URL; delete process.env.MINHA_COISA;
  assert.ok(!Object.values(env).includes("marcador"), "only what is known to be needed passes, whatever the name");
  assert.ok(env.PATH ?? env.Path);
  assert.ok(!("MEU_TOKEN" in env) && !("ANTHROPIC_API_KEY" in env) && !("CLAUDECODE" in env) && "PATH" in env);
  assert.ok("ANTHROPIC_API_KEY" in reducedEnvironment(/^ANTHROPIC_/));
  for (const name of ["MEU_TOKEN", "ANTHROPIC_API_KEY", "CLAUDECODE"]) delete process.env[name];
});
