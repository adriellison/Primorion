/**
 * Verifies opencode on this computer, with its free models. Any AI is enough on
 * its own. The last two cases use a little of the free allowance.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import path from "node:path";
import { defaultOpencodeEvidencePath, opencodeDigest, programIdentity, RealExecutor, type Evidence } from "../src/core/runs/real-executor.ts";
import { opencodeCases } from "../src/execution/opencode/checks.ts";
import { findOpencode } from "../src/execution/opencode/opencode-cli.ts";
import { supervisorCases, type Case } from "../src/execution/supervisor/checks.ts";

console.log("\nVerificação do opencode\n");
const probe = await findOpencode();
if (!probe) {
  console.log("O opencode roda dentro do Ubuntu (WSL), que não respondeu. No PowerShell, rode “wsl” e veja se ele abre.\n");
  process.exit(1);
}
const located = probe.program;
const cases: { name: string; passed: boolean; detail: string }[] = [];
let version = "";
// That this computer ends what the Primorion starts is proved once, by whichever AI is verified first.
const git: Case = { name: "Git disponível", run: async () => execFileSync("git", ["--version"], { encoding: "utf8", windowsHide: true }).trim() };
for (const item of [...(new RealExecutor().processesProved() ? [] : supervisorCases), git, ...opencodeCases(() => located, v => { version = v; })]) {
  process.stdout.write(`  … ${item.name}`);
  let passed = false;
  let detail: string;
  try { detail = await item.run(); passed = true; } catch (error) { detail = error instanceof Error ? error.message : "erro desconhecido"; }
  process.stdout.write(`\r  ${passed ? "OK   " : "FALHA"} ${item.name}: ${detail}\n`);
  cases.push({ name: item.name, passed, detail });
  if (!passed) break;
}
const ok = cases.every(c => c.passed);
const evidence: Evidence = { schema: 1, host: hostname(), platform: process.platform, checkedAt: Date.now(), supervisor: opencodeDigest(), claudeVersion: version, program: programIdentity(located ?? ""), cases };
const file = defaultOpencodeEvidencePath();
mkdirSync(path.dirname(file), { recursive: true });
writeFileSync(file, JSON.stringify(evidence, null, 2));
console.log(ok ? "\nTudo certo. O opencode está liberado para as próximas etapas.\n" : `\nO opencode continua desligado. As outras IAs não são afetadas. O registro está em ${file}\n`);
process.exitCode = ok ? 0 : 1;
