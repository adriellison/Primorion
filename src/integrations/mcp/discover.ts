/**
 * MCP servers already configured for other programs on this computer.
 * Only reads known configuration files. Values of variables and headers are
 * never returned, just their names, and nothing is started or contacted.
 */
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { redactSecrets } from "../../telemetry/secrets.ts";

export type FoundMcp = Readonly<{ name: string; source: string; transport: "stdio" | "http"; target: string; variables: readonly string[] }>;
type Source = Readonly<{ label: string; file: string; read: (text: string) => Record<string, unknown>[] }>;

const object = (value: unknown) => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
/** Editors accept comments and trailing commas in these files. */
const json = (text: string) => {
  try { return object(JSON.parse(text)); } catch {
    const plain = text.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, s) => s ?? "").replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, (_, s) => s ?? "");
    try { return object(JSON.parse(plain)); } catch { return {}; }
  }
};
const claudeCode = (text: string) => { const v = json(text); return [object(v.mcpServers), ...Object.values(object(v.projects)).map(p => object(object(p).mcpServers))]; };
const servers = (text: string) => { const v = json(text); return [object(v.mcpServers ?? v.servers)]; };

/** The few TOML forms Codex uses for servers: tables with strings, arrays of strings and inline tables. */
function codex(text: string): Record<string, unknown>[] {
  const found: Record<string, any> = {};
  let current: Record<string, unknown> | null = null;
  const strings = (value: string) => [...value.matchAll(/"((?:\\.|[^"\\])*)"|'([^']*)'/g)].map(m => m[2] ?? m[1]!.replace(/\\(["\\])/g, "$1"));
  const pending = text.replace(/=\s*\[([^\]]*)\]/g, m => m.replace(/\s*\n\s*/g, " "));
  for (const raw of pending.split("\n")) {
    const line = raw.trim();
    const table = /^\[mcp_servers\.("[^"]+"|'[^']+'|[\w-]+)(?:\.(env|http_headers|env_http_headers))?\]$/.exec(line);
    if (table) {
      const name = table[1]!.replace(/^["']|["']$/g, "");
      const server = found[name] ??= {};
      current = table[2] ? server.env ??= {} : server;
    } else if (line.startsWith("[")) current = null;
    else if (current) {
      const pair = /^("[^"]+"|[\w-]+)\s*=\s*(.+)$/.exec(line);
      if (!pair) continue;
      const key = pair[1]!.replaceAll('"', "");
      current[key] = pair[2]!.startsWith("[") ? strings(pair[2]!) : pair[2]!.startsWith("{") ? Object.fromEntries([...pair[2]!.matchAll(/("[^"]+"|[\w-]+)\s*=/g)].map(m => [m[1]!.replaceAll('"', ""), ""])) : strings(pair[2]!)[0] ?? "";
    }
  }
  return [found];
}

/** Hides what usually carries a credential in a command line or address. */
function safe(parts: readonly string[]): string {
  const hidden = parts.map((part, i) => {
    if (/^--?[\w-]*(key|token|secret|password|auth|header)[\w-]*$/i.test(parts[i - 1] ?? "")) return "•••";
    if (/^(authorization|x-[\w-]*key)\s*:/i.test(part)) return `${part.split(":")[0]}: •••`;
    return part.replace(/^(--?[\w-]*(?:key|token|secret|password|auth)[\w-]*=).+/i, "$1•••").replace(/^([A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD)[A-Z0-9_]*=).+/, "$1•••");
  });
  return redactSecrets(hidden.map(p => /\s/.test(p) ? `"${p}"` : p).join(" ")).slice(0, 500);
}
function address(value: string): string {
  try { const url = new URL(value); url.username = ""; url.password = ""; url.search = ""; url.hash = ""; return redactSecrets(url.toString()); } catch { return "endereço inválido"; }
}

export function discoverMcps(projects: readonly Readonly<{ name: string; path: string }>[], home = homedir(), appData = process.env.APPDATA ?? path.join(home, ".config")): FoundMcp[] {
  const sources: Source[] = [
    { label: "Claude Code", file: path.join(home, ".claude.json"), read: claudeCode },
    { label: "Codex", file: path.join(process.env.CODEX_HOME || path.join(home, ".codex"), "config.toml"), read: codex },
    { label: "Claude (aplicativo)", file: path.join(appData, "Claude", "claude_desktop_config.json"), read: servers },
    { label: "VS Code", file: path.join(appData, "Code", "User", "mcp.json"), read: servers },
    { label: "Cursor", file: path.join(home, ".cursor", "mcp.json"), read: servers },
    { label: "Gemini CLI", file: path.join(home, ".gemini", "settings.json"), read: servers },
    { label: "Antigravity", file: path.join(home, ".gemini", "antigravity", "mcp_config.json"), read: servers },
    ...projects.flatMap(p => [".mcp.json", path.join(".vscode", "mcp.json")].map(file => ({ label: `Projeto ${p.name}`, file: path.join(p.path, file), read: servers }))),
  ];
  const found: FoundMcp[] = [];
  for (const source of sources) {
    let text: string;
    try { if (statSync(source.file).size > 32 * 1024 * 1024) continue; text = readFileSync(source.file, "utf8").replace(/^\uFEFF/, ""); } catch { continue; }
    for (const group of source.read(text)) for (const [name, value] of Object.entries(group)) {
      const server = object(value);
      const url = server.url ?? server.serverUrl ?? server.httpUrl;
      const command = typeof server.command === "string" ? server.command : "";
      if (typeof url !== "string" && !command) continue;
      const args = Array.isArray(server.args) ? server.args.filter((a): a is string => typeof a === "string") : [];
      const item: FoundMcp = {
        name: name.slice(0, 80), source: source.label, transport: typeof url === "string" ? "http" : "stdio",
        target: typeof url === "string" ? address(url) : safe([command, ...args]),
        variables: [...new Set([server.env, server.headers, server.http_headers].flatMap(v => Object.keys(object(v))))],
      };
      if (!found.some(f => f.name === item.name && f.source === item.source && f.target === item.target)) found.push(item);
    }
  }
  return found;
}
