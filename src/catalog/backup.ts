/** The operator's setup in one small file: preferences, agents, skills, MCPs, workflows, projects and modules. No runs, files or credentials. */
import type { DatabaseSync } from "node:sqlite";
import { transaction } from "../persistence/database.ts";
import { hideSecrets } from "../telemetry/secrets.ts";
import { ProjectPathError } from "../context/project-reader.ts";
import { CatalogError, record, type Catalog, type Kind } from "./registry.ts";

const FORMAT = "agent-harness-backup";
const KINDS = ["skill", "mcp", "agent", "workflow"] as const satisfies readonly Kind[];
/** The same limit on the way out and on the way back, so every backup created here can be restored. */
export const MAX_BACKUP = 64 * 1024 * 1024;
const LABEL: Record<Kind, string> = { skill: "Skill", mcp: "MCP", agent: "Agente", workflow: "Fluxo" };
export type Restored = Readonly<{ added: number; updated: number; same: number; skipped: readonly string[] }>;

export function createBackup(catalog: Catalog, version: string, nowMs: number) {
  const file = {
    format: FORMAT, schema: 1, version, createdAt: nowMs, settings: catalog.settings(),
    items: Object.fromEntries(KINDS.map(kind => [kind, catalog.list(kind).map(({ id, body }) => ({ id, body }))])),
    projects: catalog.projects().map(({ createdAt, updatedAt, ...project }) => project),
    modules: catalog.modules().map(({ createdAt, ...module }) => module),
  };
  // Records from before the texts were checked on saving may still carry one.
  const clean = JSON.parse(JSON.stringify(file), (_, value) => typeof value === "string" ? hideSecrets(value) : value) as typeof file;
  if (Buffer.byteLength(JSON.stringify(clean, null, 2)) > MAX_BACKUP) throw new CatalogError("invalid", "As skills somam mais de 64 MB, e este backup não poderia ser restaurado. Remova arquivos grandes de skills.");
  return clean;
}

/** Adds what is missing and saves a new version of what differs. Nothing is erased, and existing projects stay as they are. */
export function restoreBackup(db: DatabaseSync, catalog: Catalog, input: unknown): Restored {
  const file = record(input, "Backup");
  if (file.format !== FORMAT) throw new CatalogError("invalid", "Este arquivo não é um backup do Primorion.");
  if (file.schema !== 1) throw new CatalogError("invalid", "Este backup foi feito por uma versão mais nova do Primorion. Atualize antes de restaurar.");
  const items = record(file.items, "Backup");
  const rows = (value: unknown) => Array.isArray(value) ? value : [];
  let added = 0, updated = 0, same = 0;
  const skipped: string[] = [];
  // Each item stands alone: one that no longer fits is reported and the rest goes on.
  const attempt = (label: string, work: () => "added" | "updated" | "same") => {
    try { const result = transaction(db, work); if (result === "added") added++; else if (result === "updated") updated++; else same++; }
    catch (error) { if (!(error instanceof CatalogError || error instanceof ProjectPathError)) throw error; skipped.push(`${label}: ${error.message}`); }
  };
  for (const kind of KINDS) for (const row of rows(items[kind])) {
    const name = String(row?.body?.name ?? row?.id ?? "sem nome").slice(0, 80);
    attempt(`${LABEL[kind]} “${name}”`, () => catalog.restore(kind, row?.id, row?.body));
  }
  for (const row of rows(file.projects)) attempt(`Projeto “${String(row?.name ?? "sem nome").slice(0, 80)}”`, () => catalog.restoreProject(row, rows(file.modules).filter(m => m?.projectId === row?.id)));
  attempt("Preferências", () => { catalog.restoreSettings(file.settings); return "same"; });
  return { added, updated, same: Math.max(0, same - (skipped.some(s => s.startsWith("Preferências")) ? 0 : 1)), skipped };
}
