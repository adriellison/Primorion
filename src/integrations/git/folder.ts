/**
 * Projects that are a plain folder, without Git. The Primorion keeps the history
 * in its own area: the folder is read into a private repository, runs work on
 * branches of it, and an approved result is copied back only when the operator
 * asks. No `.git` is created in the folder and no outer repository is touched.
 */
import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isSecretFile } from "../../telemetry/secret-files.ts";
import { git, gitBytes, GitError, IDENTITY } from "./workspace.ts";

/** Never copied, so never sent to a provider. A .gitignore in the folder adds to this. */
const EXCLUDED = ["node_modules/", "[Bb]in/", "[Oo]bj/", ".vs/", ".env", ".env.*", "!.env.example", "*.pfx", "*.p12", "*.pem", "*.key", "id_rsa*", "id_ed25519*", ".obsidian/workspace*.json", "Thumbs.db", "desktop.ini", ""].join("\n");
/** Files keep their exact bytes, and no filter program of the computer runs. */
const ATTRIBUTES = "* -text -filter -ident !working-tree-encoding\n";
const NONE = /^0+$/;

export const isPlainFolder = (root: string) => !existsSync(path.join(root, ".git"));
const blobId = (bytes: Buffer) => createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");

/** Records the folder as it is now. Returns the private repository, whose HEAD is that record. */
export async function snapshotFolder(root: string, repository: string): Promise<void> {
  if (!existsSync(path.join(repository, ".git", "HEAD"))) {
    mkdirSync(repository, { recursive: true });
    await git(repository, ["init", "-b", "pasta", "--object-format=sha1"]);
  }
  const store = path.join(repository, ".git");
  mkdirSync(path.join(store, "info"), { recursive: true });
  writeFileSync(path.join(store, "info", "exclude"), EXCLUDED);
  writeFileSync(path.join(store, "info", "attributes"), ATTRIBUTES);
  const index = path.join(store, `leitura-${randomUUID()}`);
  try {
    await git(root, [`--git-dir=${store}`, `--work-tree=${root}`, "add", "-A"], { GIT_INDEX_FILE: index });
    // The rules above lose to a .gitignore that re-includes a file, so the record itself is checked.
    const secret = (await git(repository, ["ls-files", "-z"], { GIT_INDEX_FILE: index })).split("\0").filter(f => f && isSecretFile(f));
    for (let i = 0; i < secret.length; i += 200) await git(repository, ["update-index", "--force-remove", "--", ...secret.slice(i, i + 200)], { GIT_INDEX_FILE: index });
    const nested = (await git(repository, ["ls-files", "-s", "-z"], { GIT_INDEX_FILE: index })).split("\0").filter(l => l.startsWith("160000 ")).map(l => l.split("\t")[1]);
    if (nested.length) throw new GitError(`A pasta contém outros repositórios Git: ${nested.slice(0, 5).join(", ")}. Cadastre cada um como um projeto.`);
    const tree = (await git(repository, ["write-tree"], { GIT_INDEX_FILE: index })).trim();
    const parent = (await git(repository, ["rev-parse", "--verify", "-q", "HEAD"]).catch(() => "")).trim();
    if (parent && (await git(repository, ["rev-parse", "HEAD^{tree}"])).trim() === tree) return;
    const commit = (await git(repository, [...IDENTITY, "commit-tree", tree, ...(parent ? ["-p", parent] : []), "-m", "Cópia da pasta do projeto"])).trim();
    await git(repository, ["update-ref", "refs/heads/pasta", commit]);
  } finally { rmSync(index, { force: true }); rmSync(`${index}.lock`, { force: true }); }
}

export type FolderResult = Readonly<{ root: string; repository: string; base: string; candidate: string }>;
/**
 * Copies an approved result to the folders. Every file of all of them is
 * compared first: if any changed since the run started, nothing is written
 * anywhere. Repeating it is harmless.
 */
export async function applyToFolders(results: readonly FolderResult[]): Promise<number> {
  const plans = [];
  for (const result of results) plans.push(await planChanges(result));
  const conflicts = plans.flatMap(p => p.conflicts);
  if (conflicts.length) throw new GitError(`Estes arquivos mudaram na sua pasta depois do início da execução: ${conflicts.slice(0, 8).join(", ")}${conflicts.length > 8 ? ` e mais ${conflicts.length - 8}` : ""}. Nada foi alterado.`);
  for (const plan of plans) standing(plan.root);
  for (const plan of plans) writeChanges(plan);
  return plans.reduce((n, p) => n + p.removed.length + p.written.size, 0);
}

/** The registered folder itself, never a link or junction put in its place, nor in a folder above it. */
function standing(root: string): void {
  let real = "";
  try { if (lstatSync(root).isDirectory()) real = realpathSync.native(root); } catch { /* reported below */ }
  if (real !== path.resolve(root)) throw new GitError(`${root} não é mais a pasta cadastrada: foi trocada ou aponta para outro lugar. Nada foi alterado nela.`);
}
async function planChanges({ root, repository, base, candidate }: FolderResult) {
  standing(root);
  const raw = (await git(repository, ["diff", "--raw", "-z", "--no-renames", "--no-abbrev", base, candidate])).split("\0").filter(Boolean);
  const changes: { file: string; sha: string }[] = [];
  const conflicts: string[] = [];
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const [oldMode, newMode, oldSha, newSha] = raw[i]!.slice(1).split(" ") as [string, string, string, string];
    const name = raw[i + 1]!;
    const parts = name.split("/");
    if (![oldMode, newMode].every(m => ["000000", "100644", "100755"].includes(m)) || parts.some(p => !p || p === "." || p === ".." || /^\.git$/i.test(p) || /[\\:]/.test(p))) {
      throw new GitError(`“${name}” não é um arquivo comum e não pode ser aplicado. Nada foi alterado.`);
    }
    let folder = root;
    let blocked = false;
    for (const part of parts.slice(0, -1)) {
      folder = path.join(folder, part);
      const stat = lstatSync(folder, { throwIfNoEntry: false });
      if (stat && !stat.isDirectory()) blocked = true; // A link here could lead outside the project.
    }
    const file = path.join(root, ...parts);
    const stat = blocked ? undefined : lstatSync(file, { throwIfNoEntry: false });
    const current = !stat ? null : stat.isFile() ? blobId(readFileSync(file)) : "other";
    const wanted = NONE.test(newSha) ? null : newSha;
    if (!blocked && current === wanted) continue;
    if (blocked || current !== (NONE.test(oldSha) ? null : oldSha)) conflicts.push(name);
    else changes.push({ file, sha: newSha });
  }
  const written = new Map<string, Buffer>();
  if (!conflicts.length) for (const c of changes) if (!NONE.test(c.sha)) written.set(c.file, await gitBytes(repository, ["cat-file", "blob", c.sha]));
  return { root, conflicts, written, removed: changes.filter(c => NONE.test(c.sha)).map(c => c.file) };
}

function writeChanges({ root, removed, written }: Awaited<ReturnType<typeof planChanges>>): void {
  // Checked again right before each change: a folder may be swapped while others are written.
  const inside = (file: string) => {
    standing(root);
    const real = realpathSync.native(path.dirname(file));
    if (real !== path.dirname(path.resolve(file))) throw new GitError(`${file} passou a apontar para fora do projeto. A cópia parou ali.`);
  };
  for (const file of removed) {
    inside(file);
    unlinkSync(file);
    for (let folder = path.dirname(file); folder !== root && folder.startsWith(root); folder = path.dirname(folder)) {
      try { rmdirSync(folder); } catch { break; } // Only empty folders go.
    }
  }
  for (const [file, bytes] of written) {
    let folder = root;
    for (const part of path.relative(root, path.dirname(file)).split(path.sep).filter(Boolean)) {
      folder = path.join(folder, part);
      if (!existsSync(folder)) { inside(folder); mkdirSync(folder); }
    }
    inside(file);
    const temporary = `${file}.${randomUUID().slice(0, 8)}.tmp`;
    try { writeFileSync(temporary, bytes, { flag: "wx" }); renameSync(temporary, file); } finally { rmSync(temporary, { force: true }); }
  }
}
