import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { discoverMcps } from "./discover.ts";

test("finds servers of other programs and never returns a secret value", () => {
  const home = mkdtempSync(path.join(tmpdir(), "mcp-"));
  const write = (file: string, text: string) => { mkdirSync(path.dirname(path.join(home, file)), { recursive: true }); writeFileSync(path.join(home, file), text); };
  try {
    write(".claude.json", JSON.stringify({ oauthAccount: { token: "SEGREDO0" }, mcpServers: { github: { type: "http", url: "https://u:SEGREDO1@api.example.com/mcp?key=SEGREDO2", headers: { Authorization: "Bearer SEGREDO3" } } },
      projects: { "C:/x": { mcpServers: { db: { command: "npx", args: ["-y", "pg-mcp", "--api-key", "SEGREDO4", "--token=SEGREDO5"], env: { PGPASSWORD: "SEGREDO6" } } } } } }));
    write(".codex/config.toml", 'model = "x"\n[mcp_servers.docs]\ncommand = "uvx"\nargs = [\n  "docs-mcp",\n  "--dir", "C:\\\\Repos"\n]\nenv = { DOCS_KEY = "SEGREDO7" }\n[mcp_servers."com ponto".env]\nABC = "SEGREDO8"\n[mcp_servers."com ponto"]\nurl = "https://y.example/mcp"\n[outra]\ncommand = "nao"\n');
    write("app/Code/User/mcp.json", '{ // comentário\n "servers": { "local": { "command": "node", "args": ["a b.js",], } } }');
    write("proj/.mcp.json", "quebrado");
    const previous = process.env.CODEX_HOME;
    delete process.env.CODEX_HOME;
    const found = discoverMcps([{ name: "P", path: path.join(home, "proj") }], home, path.join(home, "app"));
    if (previous !== undefined) process.env.CODEX_HOME = previous;
    assert.ok(!JSON.stringify(found).includes("SEGREDO"));
    assert.deepEqual(found.map(f => [f.source, f.name, f.transport, f.target, f.variables.join()]), [
      ["Claude Code", "github", "http", "https://api.example.com/mcp", "Authorization"],
      ["Claude Code", "db", "stdio", "npx -y pg-mcp --api-key ••• --token=•••", "PGPASSWORD"],
      ["Codex", "docs", "stdio", "uvx docs-mcp --dir C:\\Repos", "DOCS_KEY"],
      ["Codex", "com ponto", "http", "https://y.example/mcp", "ABC"],
      ["VS Code", "local", "stdio", 'node "a b.js"', ""],
    ]);
  } finally { rmSync(home, { recursive: true, force: true }); }
});
