/**
 * Built-in check for projects without a command of their own. It reads the
 * changed documents and runs nothing. Any other kind of file makes it fail,
 * so code never passes without a real check.
 */
import path from "node:path";
import { containsSecret } from "../../telemetry/secrets.ts";

export const DOCUMENT_CHECK = "harness:documentos";
export const isBuiltIn = (command: string) => command === DOCUMENT_CHECK;

const TEXT = new Set([".md", ".txt", ".json", ".canvas", ".csv", ".yml", ".yaml", ".mmd"]);
const NAMES = new Set([".gitignore", ".gitattributes", ".editorconfig", "license"]);

/** Targets of Markdown and Obsidian links, outside code. */
function links(text: string): string[] {
  const prose = text.replace(/^(```|~~~)[\s\S]*?^\1.*$/gm, "").replace(/`[^`\n]*`/g, "");
  const wiki = [...prose.matchAll(/\[\[([^\]\n]+)\]\]/g)].map(m => `[[${m[1]!.split(/\\?\|/)[0]!.split("#")[0]!.trim()}`);
  const plain = [...prose.matchAll(/\]\(<?([^)>\s]+)>?(?:\s+"[^"]*")?\)/g)].map(m => m[1]!.split("#")[0]!).filter(t => t && !/^([a-z][a-z\d+.-]*:|\/\/)/i.test(t));
  return [...wiki.filter(t => t !== "[["), ...plain];
}
function resolves(target: string, from: string, files: ReadonlySet<string>, names: ReadonlySet<string>): boolean {
  if (target.startsWith("[[")) {
    const name = target.slice(2).toLowerCase().replace(/^\//, "");
    if (!name.includes("/")) return names.has(name) || names.has(`${name}.md`);
    return [...files].some(f => [name, `${name}.md`].some(n => f === n || f.endsWith(`/${n}`)));
  }
  let decoded = target;
  try { decoded = decodeURIComponent(target); } catch { /* used as written */ }
  const full = path.posix.normalize(decoded.startsWith("/") ? decoded.slice(1) : path.posix.join(path.posix.dirname(from), decoded)).toLowerCase().replace(/\/$/, "");
  if (full.startsWith("..")) return true; // Outside the project: it cannot be checked here.
  return full === "." || files.has(full) || [...files].some(f => f.startsWith(`${full}/`));
}

/** Text by its extension, but read by a tool that acts on it. */
const CONFIG = /(^|\/)(package(-lock)?|composer|deno|global|launchsettings|appsettings[^/]*|tsconfig[^/]*|jsconfig|turbo|nx|lerna|vercel|firebase|[^/]*\.config)\.json$|(^|\/)\.[^/]*rc(\.(json|ya?ml))?$|(^|\/)(docker-compose|compose)[^/]*\.ya?ml$|(^|\/)(\.gitlab-ci|azure-pipelines|bitbucket-pipelines|pnpm-(lock|workspace)|serverless|openapitools)\.ya?ml$|^(.*\/)?\.(github|vscode|husky|circleci|devcontainer|claude|codex)\/(?!.*\.md$)/i;
const isDocument = (file: string) => !CONFIG.test(file) && (TEXT.has(path.posix.extname(file).toLowerCase()) || NAMES.has(path.posix.basename(file).toLowerCase()));

export type ChangedFile = Readonly<{ path: string; before: Buffer | null; after: Buffer | null }>;
export function checkDocuments(changed: readonly ChangedFile[], all: readonly string[]): string[] {
  const files = new Set(all.map(f => f.toLowerCase()));
  const names = new Set([...files].map(f => path.posix.basename(f)));
  const problems: string[] = [];
  for (const { path: file, before, after } of changed) {
    if (/(^|\/)design\/telas(\.figcraft|\/[^/]+\.png)$/.test(file)) continue; // Made by the Primorion from the described screens.
    if (!after) { if (!isDocument(file)) problems.push(`${file}: foi apagado, e não é um documento. Traga de volta.`); continue; }
    const extension = path.posix.extname(file).toLowerCase();
    if (!isDocument(file)) {
      problems.push(`${file}: não é um documento, ou configura um programa. Para entregar isto, crie uma execução que inclua código.`);
      continue;
    }
    let text: string;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(after); } catch { problems.push(`${file}: não está em UTF-8.`); continue; }
    const old = before?.toString("utf8") ?? "";
    if (!text.trim()) problems.push(`${file}: está vazio.`);
    if (/^(<{7}|>{7}) /m.test(text)) problems.push(`${file}: tem marcas de conflito.`);
    if (containsSecret(text) && !containsSecret(old)) problems.push(`${file}: parece conter uma credencial.`);
    if ([".json", ".canvas"].includes(extension)) try { JSON.parse(text); } catch { problems.push(`${file}: JSON inválido.`); }
    if (extension === ".md") {
      const known = new Set(links(old));
      for (const target of new Set(links(text))) {
        if (!known.has(target) && !resolves(target, file, files, names)) problems.push(`${file}: o link para “${target.replace(/^\[\[/, "")}” não leva a nenhum arquivo.`);
      }
    }
  }
  return problems;
}
