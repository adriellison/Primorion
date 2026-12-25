/**
 * Read-only view of a project folder chosen by the operator. Reads a fixed
 * list of documents and the Git HEAD file; never writes, runs commands or
 * follows links out of the registered folder. File content is data only.
 */
import { closeSync, fstatSync, lstatSync, openSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { redactSecrets } from "../telemetry/secrets.ts";

export class ProjectPathError extends Error {}
const DOCUMENTS = ["README.md", "AGENTS.md", "CLAUDE.md"] as const;
const MAX_BYTES = 256 * 1024;
const SKIP = new Set(["node_modules", "bin", "obj", "dist", "build", "target"]);

export type ProjectDocument = Readonly<{
  name: string; status: "loaded" | "missing" | "refused"; text: string; digest: string | null; modifiedAt: number | null;
}>;
export type ProjectContext = Readonly<{
  status: "loaded" | "not-linked" | "unavailable"; loadedAt: number; root: string | null; detail: string;
  documents: readonly ProjectDocument[];
  repositories: readonly Readonly<{ name: string; branch: string }>[];
}>;

/** Canonical folder, or a refusal the operator can act on. */
export function resolveProjectRoot(input: string): string {
  if (!path.isAbsolute(input)) throw new ProjectPathError("Informe o caminho completo da pasta.");
  let real: string;
  try {
    real = realpathSync.native(input);
    if (!lstatSync(real).isDirectory()) throw new Error("not a directory");
  } catch { throw new ProjectPathError("Pasta não encontrada ou sem acesso de leitura."); }
  if (path.dirname(real) === real) throw new ProjectPathError("Escolha a pasta do projeto, não a raiz do disco.");
  return real;
}

function readInside(root: string, relative: string, limit: number): { text: string; modifiedAt: number } | "missing" | "refused" {
  const file = path.join(root, relative);
  try {
    const entry = lstatSync(file, { throwIfNoEntry: false });
    if (!entry) return "missing";
    if (!entry.isFile() || entry.size > limit) return "refused";
    const inside = path.relative(root, realpathSync.native(file));
    if (inside.startsWith("..") || path.isAbsolute(inside)) return "refused";
    const fd = openSync(file, "r");
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.size > limit) return "refused";
      return { text: readFileSync(fd, "utf8"), modifiedAt: Math.trunc(stat.mtimeMs) };
    } finally { closeSync(fd); }
  } catch { return "refused"; }
}

function branchOf(root: string, relative: string): string | null {
  const head = readInside(root, path.join(relative, ".git", "HEAD"), 1024);
  if (typeof head === "string") return null;
  return /^ref: refs\/heads\/(.+)$/m.exec(head.text)?.[1]?.trim() ?? "HEAD destacado";
}

export function readProjectContext(root: string | null, nowMs: number): ProjectContext {
  const empty = { loadedAt: nowMs, root, documents: [], repositories: [] };
  if (root === null) return { ...empty, status: "not-linked", detail: "Nenhuma pasta vinculada a este projeto." };
  try {
    if (resolveProjectRoot(root) !== root) throw new ProjectPathError("A pasta registrada agora aponta para outro local.");
  } catch (error) {
    return { ...empty, status: "unavailable", detail: error instanceof ProjectPathError ? error.message : "Pasta indisponível." };
  }
  const documents = DOCUMENTS.map((name): ProjectDocument => {
    const read = readInside(root, name, MAX_BYTES);
    if (typeof read === "string") return { name, status: read, text: "", digest: null, modifiedAt: null };
    return {
      name, status: "loaded", text: redactSecrets(read.text), modifiedAt: read.modifiedAt,
      digest: createHash("sha256").update(read.text).digest("hex"),
    };
  });
  const repositories: { name: string; branch: string }[] = [];
  const own = branchOf(root, ".");
  if (own) repositories.push({ name: path.basename(root), branch: own });
  else for (const child of listFolders(root)) {
    const branch = branchOf(root, child);
    if (branch) repositories.push({ name: child, branch });
    else for (const inner of listFolders(path.join(root, child))) {
      const nested = branchOf(root, path.join(child, inner));
      if (nested) repositories.push({ name: `${child}/${inner}`, branch: nested });
    }
    if (repositories.length >= 40) break;
  }
  return { status: "loaded", loadedAt: nowMs, root, detail: "", documents, repositories };
}

/** Visible direct subfolders; links are skipped. */
export function listFolders(root: string): string[] {
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter(e => e.isDirectory() && !e.name.startsWith(".") && !e.name.startsWith("$") && !SKIP.has(e.name))
      .map(e => e.name).sort((a, b) => a.localeCompare(b)).slice(0, 200);
  } catch { return []; }
}
