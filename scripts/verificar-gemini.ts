/**
 * Verifies Gemini on this computer, through Google's Antigravity CLI. Any AI is
 * enough on its own. The last two cases use a little of the account quota.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import path from "node:path";
import { defaultGeminiEvidencePath, geminiDigest, programIdentity, RealExecutor, type Evidence } from "../src/core/runs/real-executor.ts";
import { geminiCases } from "../src/execution/gemini/checks.ts";
import { findGemini } from "../src/execution/gemini/gemini-cli.ts";
import { supervisorCases, type Case } from "../src/execution/supervisor/checks.ts";

console.log("\nVerificação do Gemini\n");
const probe = await findGemini();
if (!probe) {
  console.log("O Gemini roda dentro do Ubuntu (WSL), que não respondeu. No PowerShell, rode “wsl” e veja se ele abre.\n");
  process.exit(1);
}
const located = probe.program;
const cases: { name: string; passed: boolean; detail: string }[] = [];
let version = "";
// That this computer ends what the Primorion starts is proved once, by whichever AI is verified first.
const git: Case = { name: "Git disponível", run: async () => execFileSync("git", ["--version"], { encoding: "utf8", windowsHide: true }).trim() };
for (const item of [...(new RealExecutor().processesProved() ? [] : supervisorCases), git, ...geminiCases(() => located, v => { version = v; })]) {
  process.stdout.write(`  … ${item.name}`);
  let passed = false;
  let detail: string;
  try { detail = await item.run(); passed = true; } catch (error) { detail = error instanceof Error ? error.message : "erro desconhecido"; }
  process.stdout.write(`\r  ${passed ? "OK   " : "FALHA"} ${item.name}: ${detail}\n`);
  cases.push({ name: item.name, passed, detail });
  if (!passed) break;
}
const ok = cases.every(c => c.passed);
const evidence: Evidence = { schema: 1, host: hostname(), platform: process.platform, checkedAt: Date.now(), supervisor: geminiDigest(), claudeVersion: version, program: programIdentity(located ?? ""), cases };
const file = defaultGeminiEvidencePath();
mkdirSync(path.dirname(file), { recursive: true });
writeFileSync(file, JSON.stringify(evidence, null, 2));
console.log(ok ? "\nTudo certo. O Gemini está liberado para as próximas etapas.\n" : `\nO Gemini continua desligado. As outras IAs não são afetadas. O registro está em ${file}\n`);
process.exitCode = ok ? 0 : 1;
