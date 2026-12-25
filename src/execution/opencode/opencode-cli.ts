/**
 * opencode as a confined, non-interactive program (AH-334).
 *
 * It uses the free models that opencode offers without an account, so no
 * sign-in, key or setting of the person goes in: there is nothing there to be
 * taken. Its own rules let it use files outside the project, so the limits come
 * from outside (see linux-view.ts), and its rules only refuse a second time.
 * Commands and sites are denied: the network stays open for the model.
 *
 * It cannot be told to answer in a format, so the request asks for one and the
 * answer is checked here, field by field, before anything uses it.
 */
import { tmpdir } from "node:os";
import type { ClaudeReply } from "../claude-code/claude-cli.ts";
import { linuxPlaces, wslName, wslProgram, wslTarget } from "../codex/wsl.ts";
import { superviseView, type Boxed, type View } from "../linux-view.ts";
import { reducedEnvironment, supervise, type SupervisedResult } from "../supervisor/supervisor.ts";

export const REQUIRED_FLAGS = ["--standalone", "--format", "--model"] as const;
/** Its provider says that it keeps nothing and does not train on what it gets (opencode.ai/docs/zen, 24/12/2026). */
export const DEFAULT_MODEL = "opencode/deepseek-v4.1-flash-free";

export const opencodeProbe = (windows?: string) => `${linuxPlaces(windows)}[ -d "$HOME/.opencode/bin" ] && PATH="$HOME/.opencode/bin:$PATH"
f=$(command -v opencode 2>/dev/null)
echo "@opencode|$WSL_DISTRO_NAME|$f"
command -v bwrap >/dev/null && echo "@isolamento|sim"
exit 0
`;
export type OpencodeProbe = Readonly<{ distro: string; program: string | null; bubblewrap: boolean }>;
/** Null when no Linux answered. */
export function readOpencodeProbe(text: string): OpencodeProbe | null {
  const line = /^@opencode\|([^|\r\n]*)\|([^\r\n]*)$/m.exec(text);
  if (!line) return null;
  const file = line[2]!, name = line[1] ? wslName({ distro: line[1], file }) : file;
  return { distro: line[1]!, program: file.startsWith("/") && (!line[1] || wslTarget(name)) ? name : null, bubblewrap: /^@isolamento\|sim\r?$/m.test(text) };
}
export async function findOpencode(): Promise<OpencodeProbe | null> {
  const windows = process.platform === "win32";
  return readOpencodeProbe((await supervise({
    file: windows ? wslProgram.file : "/bin/sh", args: windows ? ["--exec", "/bin/sh", "-s"] : ["-s"], cwd: tmpdir(), env: { ...reducedEnvironment(), WSL_UTF8: "1" }, input: `\n${opencodeProbe()}`, timeoutMs: 90_000,
  })).stdout);
}

/** The last rule that matches wins, so everything is denied first and only the file tools come back. */
export function opencodeConfig(writes: boolean) {
  const rule = (action: string, effect: "allow" | "deny", resource = "*") => ({ action, resource, effect });
  return {
    $schema: "https://opencode.ai/config.json", share: "disabled", autoupdate: false, update: "disable",
    permissions: [
      rule("*", "deny"), rule("read", "allow"), rule("glob", "allow"), rule("grep", "allow"), ...(writes ? [rule("edit", "allow")] : []),
      rule("external_directory", "deny"), rule("read", "deny", "*.env"), rule("read", "deny", "*.env.*"), rule("read", "allow", "*.env.example"),
    ],
  };
}
export const opencodeView = (writes: boolean): View => ({
  covered: [".opencode"], blanked: ["opencode.json", "opencode.jsonc"],
  environment: { OPENCODE_CONFIG_CONTENT: JSON.stringify(opencodeConfig(writes)), OPENCODE_DISABLE_PROJECT_CONFIG: "1", OPENCODE_DISABLE_AUTOUPDATE: "1", OPENCODE_DISABLE_LSP_DOWNLOAD: "1", OPENCODE_DISABLE_DEFAULT_PLUGINS: "1" },
});
export const superviseOpencode = (boxed: Boxed, proof = false): Promise<SupervisedResult> => superviseView(opencodeView(boxed.writes), boxed, proof);

export type OpencodeRequest = Readonly<{
  executable: string; cwd: string; prompt: string; schema: Readonly<Record<string, unknown>>; writes: boolean;
  model: string | null; timeoutMs: number; signal?: AbortSignal;
}>;
export const modelOf = (model: string | null) => !model ? DEFAULT_MODEL : model.includes("/") ? model : `opencode/${model}`;
export const opencodeArguments = (model: string | null): string[] => ["run", "--standalone", "--format", "json", "--model", modelOf(model)];
const asking = (request: OpencodeRequest) => `${request.prompt}

FORMATO DA RESPOSTA FINAL. Quando terminar, responda só com um objeto JSON válido, sem texto antes ou depois, que siga este esquema:
${JSON.stringify(request.schema)}`;

/** The part of JSON Schema that the Harness uses. Anything it does not know is refused. */
export function follows(value: unknown, schema: any): boolean {
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) return false;
  switch (schema.type) {
    case undefined: return Object.keys(schema).length === 0 || Array.isArray(schema.enum);
    case "string": return typeof value === "string";
    case "boolean": return typeof value === "boolean";
    case "number": return typeof value === "number" && Number.isFinite(value);
    case "integer": return Number.isSafeInteger(value);
    case "array": return Array.isArray(value) && value.length <= (schema.maxItems ?? Infinity) && value.length >= (schema.minItems ?? 0) && value.every(v => follows(v, schema.items ?? {}));
    case "object": {
      if (!value || typeof value !== "object" || Array.isArray(value)) return false;
      const known = schema.properties ?? {};
      return (schema.required ?? []).every((k: string) => Object.hasOwn(value, k)) && Object.entries(value).every(([k, v]) => Object.hasOwn(known, k) ? follows(v, known[k]) : schema.additionalProperties !== false);
    }
    default: return false;
  }
}
/** The largest object at the end of the text that follows the format. */
export function answerIn(text: string, schema: unknown): Record<string, unknown> | null {
  const end = text.lastIndexOf("}");
  for (let at = text.indexOf("{"), tries = 0; at >= 0 && at < end && tries < 2_000; at = text.indexOf("{", at + 1), tries++) {
    try { const value = JSON.parse(text.slice(at, end + 1)); if (follows(value, schema)) return value; } catch { /* starts later */ }
  }
  return null;
}

/** Same shape as the other providers, so the stages do not depend on who answered. */
export function interpretOpencode(result: SupervisedResult, model: string, schema: unknown): ClaudeReply {
  const base = { process: result, answer: null, model, tokens: null as number | null, costUsd: null, denials: 0 };
  if (result.status !== "exited") {
    return { ...base, outcome: "stopped", detail: { timeout: "Tempo esgotado.", cancelled: "Interrompido por você.", error: "O opencode não pôde ser iniciado com segurança." }[result.status] };
  }
  // A text can come whole or in pieces, always with the name of its part.
  const texts = new Map<string, string>();
  let problem = "";
  for (const line of result.stdout.split("\n")) {
    let event: any;
    try { event = JSON.parse(line); } catch { continue; }
    const part = event?.part;
    if (event?.type === "text" && typeof part?.text === "string") {
      const key = String(part.id ?? texts.size), before = texts.get(key) ?? "";
      texts.set(key, before && part.text.startsWith(before) ? part.text : before + part.text);
    }
    if (event?.type === "tool_use" && /denied|permission|rejected/i.test(String(part?.state?.error ?? ""))) base.denials += 1;
    if (event?.type === "step_finish" && part?.tokens) {
      const t = part.tokens, count = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0 ? v as number : 0;
      base.tokens = (base.tokens ?? 0) + (count(t.total) || count(t.input) + count(t.output) + count(t.reasoning) + count(t.cache?.read) + count(t.cache?.write));
    }
    if (event?.type === "error") problem = JSON.stringify(event.error ?? event.message ?? event);
  }
  if (problem || result.exitCode !== 0) {
    const message = `${problem} ${result.stderr.slice(-4000)}`;
    if (/bwrap|work folder ha|work folder holds/i.test(message) && !problem) return { ...base, outcome: "invalid", detail: "O isolamento do opencode não iniciou. Libere o opencode de novo no Diagnóstico." };
    if (/model.{0,40}(not found|not available|unknown|disabled)|ProviderModelNotFound|ModelNotFound/i.test(message)) return { ...base, outcome: "credential", detail: "O modelo gratuito escolhido não está mais disponível no opencode. Escolha outro em Agentes." };
    if (/free usage|usage limit|rate.?limit|quota|\b429\b|too many requests/i.test(message)) return { ...base, outcome: "limit", detail: "O limite dos modelos gratuitos do opencode foi atingido." };
    if (/unauthori[sz]ed|api key|log.?in|sign.?in|\b401\b|\b403\b/i.test(message)) return { ...base, outcome: "credential", detail: "Este modelo do opencode pede conta. O Harness usa só os gratuitos." };
    if (/timed? ?out|network|connection|unavailable|overloaded|fetch failed|ENOTFOUND|\b5\d\d\b/i.test(message)) return { ...base, outcome: "transient", detail: "O serviço do opencode não respondeu." };
    return { ...base, outcome: "invalid", detail: `O opencode saiu com código ${result.exitCode} sem terminar a tarefa.` };
  }
  const answer = answerIn([...texts.values()].join("\n"), schema);
  return answer ? { ...base, outcome: "answered", answer, detail: "" } : { ...base, outcome: "invalid", detail: "A resposta veio sem o formato pedido. Modelos gratuitos erram mais nisso: tente de novo ou escolha outro modelo." };
}

export async function askOpencode(request: OpencodeRequest): Promise<ClaudeReply> {
  return interpretOpencode(await superviseOpencode({
    executable: request.executable, cwd: request.cwd, writes: request.writes, args: opencodeArguments(request.model), timeoutMs: request.timeoutMs,
    input: asking(request), ...(request.signal ? { signal: request.signal } : {}), maxBytes: 32 * 1024 * 1024,
  }), modelOf(request.model), request.schema);
}
