/**
 * Git worktrees owned by the Primorion. Each real run works on its own branch
 * and folder; the operator's checkout is never edited, and nothing is merged
 * or pushed. A worktree separates changes, it is not a security sandbox.
 */
import { execFile } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { reducedEnvironment } from "../../execution/supervisor/supervisor.ts";
import { emptyTemplate, MAX_CHECKED, newSecrets } from "../../core/runs/credential-check.ts";
import { isPrivateFile, isSecretFile, isTemplate } from "../../telemetry/secret-files.ts";
import { redactSecrets } from "../../telemetry/secrets.ts";

export class GitError extends Error {}

/** Repository hooks and file watchers are programs; none of them runs here. The path never exists, also in Git for Windows. */
const SAFE = ["-c", "core.longpaths=true", "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "commit.gpgSign=false"];
export const IDENTITY = ["-c", "user.name=Primorion", "-c", "user.email=agent-harness@localhost"];

export const git = async (cwd: string, args: readonly string[], env: NodeJS.ProcessEnv = {}, maxBuffer = 16 * 1024 * 1024): Promise<string> =>
  (await gitBytes(cwd, args, env, maxBuffer)).toString("utf8");
export function gitBytes(cwd: string, args: readonly string[], env: NodeJS.ProcessEnv = {}, maxBuffer = 64 * 1024 * 1024): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile("git", [...SAFE, ...args], {
      cwd, maxBuffer, timeout: 120_000, windowsHide: true, encoding: "buffer",
      env: { ...reducedEnvironment(), ...env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", GIT_PAGER: "cat" },
    }, (error, stdout, stderr) => {
      if (error) reject(new GitError(redactSecrets((stderr.toString("utf8") || error.message).trim().split("\n").slice(0, 3).join(" ").slice(0, 500))));
      else resolve(stdout);
    });
  });
}

export type RepositoryState = Readonly<{ status: "ready" | "no-commits" | "not-a-repository" | "inside-another"; branch: string | null; dirty: boolean }>;
export async function inspectRepository(root: string): Promise<RepositoryState> {
  if (!existsSync(path.join(root, ".git"))) {
    const outer = await git(root, ["rev-parse", "--show-toplevel"]).catch(() => null);
    return { status: outer ? "inside-another" : "not-a-repository", branch: null, dirty: false };
  }
  const branch = (await git(root, ["symbolic-ref", "--short", "-q", "HEAD"]).catch(() => "")).trim() || null;
  const dirty = (await git(root, ["status", "--porcelain"])).trim() !== "";
  const head = await git(root, ["rev-parse", "--verify", "HEAD"]).catch(() => null);
  return { status: head ? "ready" : "no-commits", branch, dirty };
}

/** First commit of a new project folder, on explicit request. */
export async function initializeRepository(root: string): Promise<void> {
  const state = await inspectRepository(root);
  if (state.status === "ready") throw new GitError("A pasta já é um repositório com commits.");
  if (state.status === "inside-another") throw new GitError("A pasta fica dentro de outro repositório. Escolha uma pasta separada.");
  if (state.status === "not-a-repository") await git(root, ["init", "-b", "main"]);
  await git(root, ["add", "-A"]);
  await git(root, [...IDENTITY, "commit", "--allow-empty", "-m", "Início do projeto"]);
}

function plainText(bytes: Uint8Array): boolean {
  try { return !new TextDecoder("utf-8", { fatal: true }).decode(bytes).includes("\0"); } catch { return false; }
}
/** One working copy: its folder, the project behind it and the branch reserved for it. Null for a reference, which has no branch. */
export type Copy = Readonly<{ folder: string; root: string; branch: string | null }>;
type Change = Readonly<{ path: string; before: string | null; after: string | null; link: boolean }>;
/** Larger than this, a file cannot be searched for credentials. */
const MAX_FILE = 64 * 1024 * 1024;

export class Workspaces {
  private readonly directory: string;
  /** History of a project that is a plain folder, see folder.ts. */
  folderRepository(projectId: string): string { return path.join(this.directory, "_pastas", projectId); }
  constructor(directory: string) {
    if (!path.isAbsolute(directory)) throw new Error("Workspaces directory must be absolute");
    this.directory = directory;
  }

  /** Without a branch the copy is only a reference. */
  async create(root: string, name: string, branch: string | null): Promise<Readonly<{ path: string; base: string }>> {
    const state = await inspectRepository(root);
    if (state.status !== "ready") throw new GitError("O projeto precisa ser um repositório Git com ao menos um commit.");
    if (!lstatSync(path.join(root, ".git")).isDirectory()) throw new GitError("Vincule o repositório principal, não uma worktree ou submódulo.");
    mkdirSync(this.directory, { recursive: true });
    const folder = path.join(realpathSync.native(this.directory), name);
    if (existsSync(folder)) throw new GitError(`A pasta de trabalho já existe: ${folder}`);
    const base = (await git(root, ["rev-parse", "HEAD"])).trim();
    const secret = (await git(root, ["ls-tree", "-r", "--name-only", "-z", base])).split("\0").filter(isPrivateFile);
    if (secret.length) throw new GitError(`O Git deste projeto guarda ${secret.slice(0, 3).join(", ")}, e a IA leria o conteúdo. Coloque no .gitignore, rode “git rm --cached ${secret[0]}” e faça um commit. Se há senhas nele, troque-as: elas continuam no histórico.`);
    await git(root, ["worktree", "add", ...(branch ? ["-b", branch] : ["--detach"]), folder, base]);
    return { path: folder, base };
  }

  /** Folder that will hold the copies of a project with several folders. */
  prepareGroup(name: string): string {
    mkdirSync(this.directory, { recursive: true });
    const folder = path.join(realpathSync.native(this.directory), name);
    try { mkdirSync(folder); } catch { throw new GitError(`A pasta de trabalho já existe: ${folder}`); }
    return folder;
  }
  async dirty(copy: Copy): Promise<boolean> { await this.own(copy); const { folder } = copy; return (await git(folder, ["status", "--porcelain"])).trim() !== ""; }
  /** Removes a copy created here and, when given, the branch created with it. */
  async discard({ folder, root }: Copy, branch: string | null): Promise<void> {
    this.linked(folder, root);
    await git(root, ["worktree", "remove", "--force", folder]);
    if (branch) await git(root, ["branch", "-D", branch]);
  }

  /**
   * Checked before any Git command in the folder: it was created by this class
   * and its `.git` file still points to the project. An agent that redirected
   * it could otherwise make Git run programs from another configuration.
   */
  private linked(folder: string, root: string): void {
    try {
      const pointer = path.join(folder, ".git");
      const target = /^gitdir: (.+)$/.exec(readFileSync(pointer, "utf8").trim())?.[1];
      const owner = realpathSync.native(this.directory);
      const parent = path.dirname(realpathSync.native(folder));
      if (lstatSync(pointer).isFile() && target && (parent === owner || path.dirname(parent) === owner) &&
          path.dirname(realpathSync.native(target)) === realpathSync.native(path.join(root, ".git", "worktrees")) &&
          // Git keeps the way back too: the copy of another run of the same project is not this one.
          realpathSync.native(readFileSync(path.join(target, "gitdir"), "utf8").trim()) === realpathSync.native(pointer)) return;
    } catch { /* reported below */ }
    throw new GitError("A pasta de trabalho não corresponde mais ao projeto. Nada foi executado nela.");
  }

  /**
   * Also checked right before writing: HEAD is still on the branch reserved for
   * the run. The same commit on another branch is not enough, because what is
   * recorded or undone would move that branch. Links between branches are followed.
   */
  private async own({ folder, root, branch }: Copy): Promise<void> {
    this.linked(folder, root);
    const expected = branch === null ? "HEAD" : `refs/heads/${branch}`;
    const found = (await git(folder, ["rev-parse", "--symbolic-full-name", "HEAD"])).trim();
    if (found !== expected) throw new GitError(`A cópia de trabalho está em ${found === "HEAD" ? "um commit sem ramo" : `“${found.replace("refs/heads/", "")}”`}, e não ${branch === null ? "no commit de referência" : `no ramo desta execução, “${branch}”`}. Nada foi gravado nem desfeito. Volte ${folder} para ${branch === null ? "o commit original" : "o ramo certo"} e tente de novo.`);
  }

  async head(copy: Copy): Promise<string> { await this.own(copy); const { folder } = copy; return (await git(folder, ["rev-parse", "HEAD"])).trim(); }

  /** Commits everything the agent left. Null when nothing changed. */
  async commit(copy: Copy, message: string): Promise<string | null> {
    await this.own(copy); const { folder } = copy;
    await git(folder, ["add", "-A"]);
    if (!(await git(folder, ["status", "--porcelain"])).trim()) return null;
    await this.keepClean(folder);
    if (!(await git(folder, ["diff", "--cached", "--name-only"])).trim()) return null;
    await this.own(copy);
    await git(folder, [...IDENTITY, "commit", "-m", message]);
    return this.head(copy);
  }

  /** What changed, as Git recorded it. A side is null only when Git says that there is no file there. */
  private async list(folder: string, args: readonly string[]): Promise<Change[]> {
    const raw = (await git(folder, ["diff", "--raw", "-z", "--no-renames", "--no-abbrev", "--no-ext-diff", "--ignore-submodules=none", ...args], {}, MAX_FILE)).split("\0").filter(Boolean);
    const found: Change[] = [];
    for (let i = 0; i + 1 < raw.length; i += 2) {
      const [oldMode, newMode, before, after] = raw[i]!.slice(1).split(" ") as [string, string, string, string];
      // Another repository inside this one has no content here before; after, it could not be searched.
      found.push({ path: raw[i + 1]!, before: /^(000000|160000)$/.test(oldMode) ? null : before, after: newMode === "000000" ? null : after, link: newMode === "160000" });
    }
    return found;
  }
  /** Content of one side. A failure is never taken for an absent file: whoever asked has to stop. */
  private async read(folder: string, name: string, id: string): Promise<Buffer> {
    try { return await gitBytes(folder, ["cat-file", "blob", id], {}, MAX_FILE); }
    catch { throw new GitError(`Não consegui ler ${name} para conferir se tem credencial. O arquivo pode ser grande demais ou estar danificado. Nada foi aceito sem essa conferência.`); }
  }
  private async both(folder: string, change: Change): Promise<Readonly<{ before: Buffer | null; after: Buffer | null }>> {
    if (change.link) throw new GitError(`${change.path} é outro repositório Git dentro da cópia de trabalho, e o conteúdo dele não pode ser conferido.`);
    // Of a removed file only the name matters.
    if (change.after === null) return { before: null, after: null };
    return { before: change.before === null ? null : await this.read(folder, change.path, change.before), after: await this.read(folder, change.path, change.after) };
  }

  /** What is about to be recorded, without credentials: a commit keeps them forever, even if a later one removes the file. */
  private async keepClean(folder: string): Promise<void> {
    const exposed: string[] = [];
    for (const change of await this.list(folder, ["--cached"])) {
      const name = change.path;
      if (change.after === null) continue;
      if (isSecretFile(name) && change.before === null && !change.link) {
        await git(folder, ["rm", "--cached", "-q", "--", `:(literal)${name}`]);
        rmSync(path.join(folder, ...name.split("/")), { force: true });
        this.dropped.push(name);
        continue;
      }
      const content = await this.both(folder, change), { before } = content;
      let after = content.after!;
      if (after.length > MAX_CHECKED) throw new GitError(`${name} é grande demais para conferir se tem credencial. Nada foi gravado.`);
      const clean = isTemplate(name) ? emptyTemplate(after.toString("utf8")) : null;
      if (clean !== null) {
        writeFileSync(path.join(folder, ...name.split("/")), clean);
        await git(folder, ["add", "--", `:(literal)${name}`]);
        after = Buffer.from(clean);
        this.dropped.push(`valores preenchidos em ${name}`);
      }
      if (newSecrets(before, after)) exposed.push(name);
    }
    if (exposed.length) throw new GitError(`Parece haver uma credencial de verdade em ${exposed.slice(0, 5).join(", ")}. Nada foi gravado.`);
  }
  private dropped: string[] = [];
  /** What the last commits left out for holding credentials. Reading it empties the list. */
  takeDropped(): string[] { return this.dropped.splice(0); }

  /** Exactly the last commit: ignored files, which no one sees in the changes, go too. */
  async pristine(copy: Copy): Promise<void> {
    await this.own(copy); const { folder } = copy;
    await git(folder, ["reset", "--hard", "HEAD"]);
    await git(folder, ["clean", "-ffdx"]);
    if ((await git(folder, ["status", "--porcelain", "--ignored"])).trim()) throw new GitError("Não foi possível limpar a cópia de trabalho antes dos testes.");
  }
  /** Whether a .gitignore of the project keeps this path out. Rules of this computer do not count. */
  async ignored(copy: Copy, file: string): Promise<boolean> {
    await this.own(copy); const { folder } = copy;
    const line = await git(folder, ["check-ignore", "-v", "--no-index", "--", file]).catch(() => "");
    const [, source, rule] = /^(.*?):\d+:(.*?)\t/.exec(line) ?? [];
    return !!source && /(^|\/)\.gitignore$/.test(source) && !rule!.startsWith("!");
  }
  /** Undoes commits of a stage whose result was refused. */
  async rewind(copy: Copy, commit: string): Promise<void> { await this.own(copy); const { folder } = copy; await git(folder, ["reset", "--hard", commit]); await git(folder, ["clean", "-fd"]); }

  /** Back to the last commit. Ignored files, such as installed packages, stay. */
  async restore(copy: Copy): Promise<void> {
    await this.own(copy); const { folder } = copy;
    await git(folder, ["reset", "--hard", "HEAD"]);
    await git(folder, ["clean", "-fd"]);
  }

  async diff(copy: Copy, base: string, limit = 300_000, label = ""): Promise<Readonly<{ files: readonly string[]; patch: string; truncated: boolean }>> {
    await this.own(copy); const { folder } = copy;
    const files = (await git(folder, ["-c", "core.quotePath=false", "diff", "--name-status", "--no-renames", "--no-ext-diff", `${base}..HEAD`])).trim().split("\n").filter(Boolean)
      .map(line => label ? line.replace(/\t/g, `\t${label}/`) : line);
    const patch = await git(folder, ["-c", "core.quotePath=false", "diff", "--no-renames", "--no-ext-diff", "--no-textconv", "--no-color", ...(label ? [`--src-prefix=a/${label}/`, `--dst-prefix=b/${label}/`] : []), `${base}..HEAD`], {}, 64 * 1024 * 1024);
    return { files, patch: redactSecrets(patch.slice(0, limit)), truncated: patch.length > limit };
  }

  /** One changed file, in full. Null when the run did not change it. */
  async file(copy: Copy, base: string, name: string, limit = 1_000_000) {
    await this.own(copy); const { folder } = copy;
    const change = (await this.list(folder, [`${base}..HEAD`])).find(c => c.path === name);
    if (!name || !change) return null;
    const sides = change.link ? [] : [change.before, change.after];
    const sizes = await Promise.all(sides.map(async id => id === null ? 0 : Number(await git(folder, ["cat-file", "-s", id]))));
    if (sizes.some(size => size > limit)) return { before: null, after: null, patch: "", tooBig: true, editable: false, image: null };
    const [before = null, after = null] = await Promise.all(sides.map(id => id === null ? null : this.read(folder, name, id)));
    const patch = await git(folder, ["diff", "--no-renames", "--no-ext-diff", "--no-textconv", "--no-color", `${base}..HEAD`, "--", `:(literal)${name}`], {}, 64 * 1024 * 1024);
    const text = (bytes: Uint8Array | null) => bytes && redactSecrets(Buffer.from(bytes).toString("utf8"));
    const kind = /\.(png|jpe?g|webp|gif)$/i.exec(name)?.[1]?.toLowerCase();
    if (kind) return { before: null, after: null, patch: "", tooBig: false, editable: false, image: after && `data:image/${kind === "jpg" ? "jpeg" : kind};base64,${Buffer.from(after).toString("base64")}` };
    // What the screen shows must be exactly what is in the file, or saving it would write the redaction.
    return { before: text(before), after: text(after), patch: redactSecrets(patch), tooBig: false, editable: after !== null && plainText(after) && text(after) === Buffer.from(after).toString("utf8") && (await git(folder, ["ls-tree", "HEAD", "--", `:(literal)${name}`])).startsWith("100"), image: null as string | null };
  }

  /** The operator's own version of one changed text file. Line endings and the initial mark of the file are kept. */
  async write(copy: Copy, name: string, content: string): Promise<void> {
    await this.own(copy); const { folder } = copy;
    const file = path.join(folder, ...name.split("/"));
    if (path.relative(realpathSync.native(folder), realpathSync.native(path.dirname(file))).split(path.sep)[0] === ".." || !lstatSync(file).isFile()) throw new GitError(`${name} não pode ser editado aqui.`);
    const old = readFileSync(file, "utf8");
    const lines = content.replace(/^\uFEFF/, "").replaceAll("\r\n", "\n");
    writeFileSync(file, (old.startsWith("\uFEFF") ? "\uFEFF" : "") + (old.includes("\r\n") ? lines.replaceAll("\n", "\r\n") : lines));
  }

  /** Changed files with their content before and after, and every file of the result. */
  async changes(copy: Copy, base: string) {
    await this.own(copy); const { folder } = copy;
    const all = (await git(folder, ["ls-tree", "-r", "--name-only", "-z", "HEAD"])).split("\0").filter(Boolean);
    const changed = [];
    for (const change of await this.list(folder, [`${base}..HEAD`])) changed.push({ path: change.path, ...await this.both(folder, change) });
    return { changed, all };
  }
}
