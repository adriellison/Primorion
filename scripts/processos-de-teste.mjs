// Harmless programs used only by scripts/verificar.ts and the supervisor tests.
import { spawn } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const [mode, folder, ...rest] = process.argv.slice(2);
const self = import.meta.filename;
const beat = name => {
  writeFileSync(path.join(folder, `${name}.pid`), String(process.pid));
  setInterval(() => appendFileSync(path.join(folder, `${name}.beat`), "."), 50);
  setTimeout(() => process.exit(0), 60_000); // Never stays forever, even if the test fails.
};
const start = (next, detached = false) => spawn(process.execPath, [self, next, folder], { stdio: "ignore", detached, windowsHide: true }).unref();

if (mode === "echo") {
  process.stdout.write(JSON.stringify({ args: rest, input: readFileSync(0, "utf8") }));
  process.stderr.write("canal de erro");
} else if (mode === "volume") {
  const chunk = "x".repeat(65536);
  for (let i = 0; i < 48; i++) { process.stdout.write(chunk); process.stderr.write(chunk); }
  process.stdout.write("FIM");
} else if (mode === "pai") { beat("pai"); start("filho"); }
else if (mode === "filho") { beat("filho"); setTimeout(() => start("neto"), 150); }
else if (mode === "neto") beat("neto");
else if (mode === "abandona") { start("filho", process.platform === "win32"); setTimeout(() => process.exit(0), 600); }
else process.exit(9);
