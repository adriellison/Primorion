/**
 * Codex as a confined, non-interactive program (AH-203).
 *
 * Codex may run commands, but only inside its own sandbox. Its usual modes
 * let it read almost the whole computer, so the Harness never uses them: it
 * defines a permission profile that reaches the working folder and the
 * system files that tools need, without network. User settings, rules, MCP
 * servers, hooks and plugins stay out. The sign-in already on this computer
 * is used and never read by the Harness. The prompt travels through stdin.
 *
 * On Windows it runs in the Linux of WSL: see wsl.ts.
 *
 * Codex has no spending limit per call; the time limit is what stops it.
 */
import { mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ClaudeReply } from "../claude-code/claude-cli.ts";
import { reducedEnvironment, supervise, type SupervisedCommand, type SupervisedResult } from "../supervisor/supervisor.ts";
import { superviseInWsl, wslTarget, type LinuxCommand } from "./wsl.ts";

export const REQUIRED_FLAGS = ["--json", "--ephemeral", "--ignore-user-config", "--ignore-rules", "--strict-config", "--output-schema", "--skip-git-repo-check"] as const;
const isFile = (file: string) => { try { return statSync(file).isFile(); } catch { return false; } };

/** On Windows this is not used: Codex comes from WSL, as the verification found it. */
export function locateCodex(): string | null {
  const folders = (process.env.PATH ?? process.env.Path ?? "").split(path.delimiter).filter(p => path.isAbsolute(p));
  for (const folder of folders) if (isFile(path.join(folder, "codex"))) return path.join(folder, "codex");
  return null;
}
export const codexEnvironment = (): NodeJS.ProcessEnv => reducedEnvironment(/^CODEX_HOME$/);

/** Every start of Codex goes through here. */
export function superviseCodex(command: LinuxCommand): Promise<SupervisedResult> {
  const program = wslTarget(command.file);
  return program ? superviseInWsl(program, command) : supervise(command);
}

const PROFILE = "harness";
/** Settings of every Codex process, as TOML values. The profile replaces the usual sandbox modes. */
function settings(writes: boolean, executable: string): string[] {
  // Inside its sandbox, Codex starts its own program again. Only that file is added, never its folder: the account is near it.
  const target = wslTarget(executable);
  let own = target?.file ?? executable;
  if (!target) try { own = realpathSync(executable); } catch { /* it will not start anyway */ }
  const values = [
    `default_permissions="${PROFILE}"`,
    `permissions.${PROFILE}.filesystem={":minimal"="read",${JSON.stringify(own)}="read",":workspace_roots"={"."="${writes ? "write" : "read"}"}}`,
    `permissions.${PROFILE}.network.enabled=false`,
  ];
  return values.flatMap(v => ["-c", v]);
}
const QUIET = ['web_search="disabled"', "features.apps=false", "features.hooks=false", "features.multi_agent=false", "features.view_image=false", "features.remote_plugin=false",
  "skills.bundled.enabled=false", "skills.include_instructions=false", 'shell_environment_policy.inherit="core"', "allow_login_shell=false", "check_for_update_on_startup=false"].flatMap(v => ["-c", v]);

export type CodexRequest = Readonly<{
  executable: string; cwd: string; prompt: string; schema: Readonly<Record<string, unknown>>; writes: boolean;
  model: string | null; timeoutMs: number; signal?: AbortSignal;
}>;
export function codexArguments(request: Pick<CodexRequest, "executable" | "writes" | "model">, schemaFile: string): string[] {
  return [
    "exec", "--json", "--ephemeral", "--ignore-user-config", "--ignore-rules", "--strict-config", "--skip-git-repo-check", "--color", "never",
    ...settings(request.writes, request.executable), ...QUIET, ...(request.model ? ["--model", request.model] : []), "--output-schema", schemaFile, "-",
  ];
}
/** One command inside the same sandbox, without the model. Used to prove the limits. */
export function sandboxedCommand(executable: string, cwd: string, writes: boolean, command: readonly string[], timeoutMs: number, signal?: AbortSignal): SupervisedCommand {
  return { file: executable, args: [...settings(writes, executable), "sandbox", "--permission-profile", PROFILE, "--", ...command], cwd, env: codexEnvironment(), timeoutMs, ...(signal ? { signal } : {}) };
}

/** Same shape as the other provider, so the stages do not depend on who answered. */
export function interpretCodex(result: SupervisedResult, model: string | null): ClaudeReply {
  const base = { process: result, answer: null, model, tokens: null as number | null, costUsd: null, denials: 0 };
  if (result.status !== "exited") {
    return { ...base, outcome: "stopped", detail: { timeout: "Tempo esgotado.", cancelled: "Interrompido por você.", error: "O Codex não pôde ser iniciado com segurança." }[result.status] };
  }
  let last: string | null = null;
  let problem = "";
  let completed = false;
  for (const line of result.stdout.split("\n")) {
    let event: any;
    try { event = JSON.parse(line); } catch { continue; }
    if (event?.type === "item.completed" && event.item?.type === "agent_message" && typeof event.item.text === "string") last = event.item.text;
    if (event?.type === "item.completed" && event.item?.type === "command_execution" && event.item.status === "declined") base.denials += 1;
    if (event?.type === "turn.completed") {
      completed = true;
      const count = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0 ? value as number : 0;
      base.tokens = (base.tokens ?? 0) + count(event.usage?.input_tokens) + count(event.usage?.output_tokens);
    }
    // An `error` can be a reconnection that later worked; it only explains a turn that did not finish.
    if (event?.type === "error" || event?.type === "turn.failed") problem = String(event.error?.message ?? event.message ?? "");
  }
  if (!completed || result.exitCode !== 0) {
    const message = `${problem} ${last === null ? result.stderr.slice(-4000) : ""}`;
    if (/usage limit|rate.?limit|exceeded.{0,30}limit|\b429\b|quota/i.test(message)) return { ...base, outcome: "limit", detail: "O limite de uso da sua conta do Codex foi atingido." };
    if (/unauthori[sz]ed|not logged in|log.?in|sign.?in|authenticat|refresh token|\b401\b|\b403\b/i.test(message)) return { ...base, outcome: "credential", detail: "O Codex não está conectado. Rode “codex login” no terminal." };
    if (/disconnected|timed? ?out|network|connection|overloaded|reconnecting|\b5\d\d\b/i.test(message)) return { ...base, outcome: "transient", detail: "O serviço do Codex não respondeu." };
    if (/sandbox/i.test(message)) return { ...base, outcome: "invalid", detail: "O isolamento do Codex não iniciou. Rode npm run verificar:codex." };
    return { ...base, outcome: "invalid", detail: `O Codex saiu com código ${result.exitCode} sem terminar a tarefa.` };
  }
  try {
    const answer = JSON.parse(last ?? "");
    if (answer && typeof answer === "object" && !Array.isArray(answer)) return { ...base, outcome: "answered", answer, detail: "" };
  } catch { /* reported below */ }
  return { ...base, outcome: "invalid", detail: "A resposta veio sem o formato pedido." };
}

export async function askCodex(request: CodexRequest): Promise<ClaudeReply> {
  const folder = mkdtempSync(path.join(tmpdir(), "harness-codex-"));
  try {
    const schemaFile = path.join(folder, "formato.json");
    writeFileSync(schemaFile, JSON.stringify(request.schema));
    return interpretCodex(await superviseCodex({
      file: request.executable, args: codexArguments(request, schemaFile), cwd: request.cwd, env: codexEnvironment(), input: request.prompt,
      paths: [schemaFile], timeoutMs: request.timeoutMs, ...(request.signal ? { signal: request.signal } : {}), maxBytes: 32 * 1024 * 1024,
    }), request.model);
  } finally { rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
}
