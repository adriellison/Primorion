import assert from "node:assert/strict";
import { test } from "node:test";
import { launchFor } from "./desktop.ts";

const windows = (...files: string[]) => ({ platform: "win32" as const, env: { PATH: "C:\\bin;C:\\Code\\bin", SystemRoot: "C:\\Windows", LOCALAPPDATA: "C:\\L", ProgramFiles: "C:\\P" }, isFile: (f: string) => files.includes(f) });
const folder = "C:\\Repos\\a & calc";
test("on Windows the folder is one argument of a real program, never a command line", () => {
  assert.deepEqual(launchFor("editor", folder, windows("C:\\Code\\bin\\code.cmd", "C:\\Code\\Code.exe")), { file: "C:\\Code\\Code.exe", args: [folder] });
  assert.equal(launchFor("editor", folder, windows("C:\\L\\Programs\\Microsoft VS Code\\Code.exe"))!.file, "C:\\L\\Programs\\Microsoft VS Code\\Code.exe");
  assert.equal(launchFor("editor", folder, windows()), null);
  assert.deepEqual(launchFor("editor", folder, windows("C:\\L\\Programs\\Microsoft VS Code\\Code.exe"), "C:\\d\\a.code-workspace")!.args, ["C:\\d\\a.code-workspace"]);
  assert.deepEqual(launchFor("terminal", folder, windows("C:\\bin\\wt.exe")), { file: "C:\\bin\\wt.exe", args: ["-d", folder] });
  const plain = launchFor("terminal", folder, windows())!;
  assert.ok(plain.file.endsWith("conhost.exe") && !plain.args.some(a => a.includes("calc")));
  assert.deepEqual(launchFor("folder", folder, windows()), { file: "C:\\Windows\\explorer.exe", args: [folder] });
});
test("review by Codex, 10: programs from a relative folder or from inside the project are never opened", () => {
  const env = { PATH: ".;bin;C:\\Repos\\a & calc\\tools", SystemRoot: "C:\\Windows" };
  const found = { platform: "win32" as const, env, isFile: (f: string) => /wt\.exe$|code\.cmd$|Code\.exe$/.test(f) };
  assert.ok(launchFor("terminal", folder, found)!.file.endsWith("conhost.exe"));
  assert.equal(launchFor("editor", folder, { ...found, isFile: f => /code\.cmd$/.test(f) }), null);
});
test("on Linux nothing is invented when no program exists", () => {
  const look = (...files: string[]) => ({ platform: "linux" as const, env: { PATH: "/usr/bin" }, isFile: (f: string) => files.includes(f) });
  assert.deepEqual(launchFor("editor", "/a", look("/usr/bin/code")), { file: "/usr/bin/code", args: ["/a"] });
  assert.equal(launchFor("terminal", "/a", look()), null);
});
