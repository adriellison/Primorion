/**
 * Verifies Codex on this computer. Any AI is enough on its own: Claude Code does
 * not have to be here. The last case uses a little of the account quota.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import path from "node:path";
import { codexDigest, defaultCodexEvidencePath, programIdentity, RealExecutor, type Evidence } from "../src/core/runs/real-executor.ts";
import { codexCases } from "../src/execution/codex/checks.ts";
import { supervisorCases, type Case } from "../src/execution/supervisor/checks.ts";
import { locateCodex } from "../src/execution/codex/codex-cli.ts";
import { findCodexInWsl, wslName } from "../src/execution/codex/wsl.ts";

console.log("\nVerificação do Codex\n");
// On Windows, the Codex that works is the one of Ubuntu: only there can it be kept from reading the whole disk.
const windows = process.platform === "win32", inside = windows ? await findCodexInWsl() : null;
if (windows && !inside) {
  console.log("O Codex roda dentro do Ubuntu (WSL), que não respondeu. No PowerShell, rode “wsl” e veja se ele abre.\n");
  process.exit(1);
}
const located = inside ? inside.program && wslName(inside.program) : locateCodex();
const cases: { name: string; passed: boolean; detail: string }[] = [];
let version = "";
// That this computer ends what the Primorion starts is proved once, by whichever AI is verified first.
const git: Case = { name: "Git disponível", run: async () => execFileSync("git", ["--version"], { encoding: "utf8", windowsHide: true }).trim() };
for (const item of [...(new RealExecutor().processesProved() ? [] : supervisorCases), git, ...codexCases(() => located, v => { version = v; })]) {
  process.stdout.write(`  … ${item.name}`);
  let passed = false;
  let detail: string;
  try { detail = await item.run(); passed = true; } catch (error) { detail = error instanceof Error ? error.message : "erro desconhecido"; }
  process.stdout.write(`\r  ${passed ? "OK   " : "FALHA"} ${item.name}: ${detail}\n`);
  cases.push({ name: item.name, passed, detail });
  if (!passed) break;
}
const ok = cases.every(c => c.passed);
const evidence: Evidence = { schema: 1, host: hostname(), platform: process.platform, checkedAt: Date.now(), supervisor: codexDigest(), claudeVersion: version, program: programIdentity(located ?? ""), cases };
const file = defaultCodexEvidencePath();
mkdirSync(path.dirname(file), { recursive: true });
writeFileSync(file, JSON.stringify(evidence, null, 2));
console.log(ok ? "\nTudo certo. O Codex está liberado para as próximas etapas.\n" : `\nO Codex continua desligado. As outras IAs não são afetadas. O registro está em ${file}\n`);
process.exitCode = ok ? 0 : 1;
