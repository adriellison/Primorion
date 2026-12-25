/**
 * Claude Code as a confined, non-interactive program (AH-203).
 *
 * `--restricted` removes command and web tools, ignores user/project settings
 * and confines file tools to the working folder; `--safe-mode` keeps hooks,
 * plugins, MCP servers and CLAUDE.md files out; `--permission-prompts none`
 * denies anything that would ask. The sign-in already on this computer is
 * used and never read by the Harness. The prompt travels through stdin.
 */
import { statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { reducedEnvironment, supervise, type SupervisedResult } from "../supervisor/supervisor.ts";

export const REQUIRED_FLAGS = ["--restricted", "--safe-mode", "--strict-mcp-config", "--permission-prompts", "--json-schema", "--max-budget-usd", "--no-session-persistence", "--tools"] as const;
export const READ_TOOLS = "Read,Glob,Grep";
export const WRITE_TOOLS = "Read,Glob,Grep,Edit,Write";

const isFile = (file: string) => { try { return statSync(file).isFile(); } catch { return false; } };

/** The real program, never a `.cmd` wrapper, so no shell sees the arguments. */
export function locateClaude(): string | null {
  const windows = process.platform === "win32";
  const name = windows ? "claude.exe" : "claude";
  const folders = (process.env.PATH ?? process.env.Path ?? "").split(path.delimiter).filter(p => path.isAbsolute(p));
  for (const folder of [...folders, path.join(homedir(), ".local", "bin")]) {
    if (isFile(path.join(folder, name))) return path.join(folder, name);
    const packaged = path.join(folder, "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe");
    if (windows && isFile(packaged)) return packaged;
  }
  return null;
}

export const claudeEnvironment = (): NodeJS.ProcessEnv => reducedEnvironment(/^(ANTHROPIC_|CLAUDE_CONFIG_DIR$|CLAUDE_CODE_OAUTH_TOKEN$|CLAUDE_CODE_GIT_BASH_PATH$)/);

export type ClaudeRequest = Readonly<{
  executable: string; cwd: string; prompt: string; schema: Readonly<Record<string, unknown>>; writes: boolean;
  model: string | null; budgetUsd: number; timeoutMs: number; signal?: AbortSignal;
}>;
export type ClaudeReply = Readonly<{
  process: SupervisedResult;
  outcome: "answered" | "limit" | "budget" | "credential" | "transient" | "invalid" | "stopped";
  answer: Readonly<Record<string, unknown>> | null;
  /** Short reason, without raw provider output. */
  detail: string;
  model: string | null; tokens: number | null; costUsd: number | null; denials: number;
}>;

export function claudeArguments(request: Pick<ClaudeRequest, "schema" | "writes" | "model" | "budgetUsd">): string[] {
  return [
    "-p", "--restricted", "--safe-mode", "--strict-mcp-config", "--no-session-persistence",
    "--tools", request.writes ? WRITE_TOOLS : READ_TOOLS,
    "--permission-mode", request.writes ? "acceptEdits" : "dontAsk", "--permission-prompts", "none",
    "--max-budget-usd", String(request.budgetUsd), ...(request.model ? ["--model", request.model] : []),
    "--output-format", "json", "--json-schema", JSON.stringify(request.schema),
  ];
}

export function interpretReply(result: SupervisedResult): ClaudeReply {
  const base = { process: result, answer: null, model: null, tokens: null, costUsd: null, denials: 0 };
  if (result.status !== "exited") {
    return { ...base, outcome: "stopped", detail: { timeout: "Tempo esgotado.", cancelled: "Interrompido por você.", error: "O Claude Code não pôde ser iniciado com segurança." }[result.status] };
  }
  let raw: Record<string, any> | null = null;
  for (const line of result.stdout.trim().split("\n").reverse()) {
    try { const value = JSON.parse(line); if (value?.type === "result") { raw = value; break; } } catch { /* not the result line */ }
  }
  if (!raw) return { ...base, outcome: "invalid", detail: `O Claude Code saiu com código ${result.exitCode} sem um resultado legível.` };
  const count = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0 ? value as number : 0;
  const usage = raw.usage ?? {};
  const known = {
    process: result, answer: null, model: Object.keys(raw.modelUsage ?? {})[0] ?? null,
    tokens: count(usage.input_tokens) + count(usage.output_tokens) + count(usage.cache_creation_input_tokens) + count(usage.cache_read_input_tokens),
    costUsd: Number.isFinite(raw.total_cost_usd) && raw.total_cost_usd >= 0 ? raw.total_cost_usd as number : null,
    denials: Array.isArray(raw.permission_denials) ? raw.permission_denials.length : 0,
  };
  if (raw.is_error || result.exitCode !== 0 || raw.subtype !== "success") {
    const message = `${raw.subtype ?? ""} ${raw.api_error_status ?? ""} ${typeof raw.result === "string" ? raw.result : ""}`;
    if (/budget/i.test(message)) return { ...known, outcome: "budget", detail: "O limite de gasto da etapa foi atingido." };
    if (/usage limit|session limit|weekly limit|rate.?limit|hit your .*limit|\b429\b/i.test(message)) return { ...known, outcome: "limit", detail: "O limite de uso da sua conta foi atingido." };
    if (/auth|sign.?in|signed in|log.?in|credential|\b401\b|\b403\b/i.test(message)) return { ...known, outcome: "credential", detail: "O Claude Code não está conectado. Rode “claude” no terminal e entre na conta." };
    if (/overloaded|timeout|network|connection|\b5\d\d\b/i.test(message)) return { ...known, outcome: "transient", detail: "O serviço do Claude não respondeu." };
    return { ...known, outcome: "invalid", detail: "O Claude Code terminou com erro." };
  }
  const answer = raw.structured_output;
  if (!answer || typeof answer !== "object" || Array.isArray(answer)) return { ...known, outcome: "invalid", detail: "A resposta veio sem o formato pedido." };
  return { ...known, outcome: "answered", answer, detail: "" };
}

export async function askClaude(request: ClaudeRequest): Promise<ClaudeReply> {
  return interpretReply(await supervise({
    file: request.executable, args: claudeArguments(request), cwd: request.cwd, env: claudeEnvironment(), input: request.prompt,
    timeoutMs: request.timeoutMs, ...(request.signal ? { signal: request.signal } : {}), maxBytes: 16 * 1024 * 1024,
  }));
}
