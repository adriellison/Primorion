/**
 * Working copies of one run. A project with one folder uses the worktree
 * itself. With several, they sit side by side inside one folder, so the agent
 * sees all of them and nothing else. Folders marked as reference are put back
 * as they were after every stage.
 */
import { lstatSync, mkdirSync, readdirSync, rmdirSync, rmSync } from "node:fs";
import path from "node:path";
import { GitError, type Copy, type Workspaces } from "./workspace.ts";

/** `slug` is null for the single-folder layout. `root` is the repository behind the copy. */
export type WorkspacePart = Readonly<{ slug: string | null; root: string; write: boolean }>;

/** One commit, or `slug=commit` pairs. Stored as text so a run always points to one exact state. */
export function commitOf(state: string, slug: string | null): string {
  if (slug === null) return state;
  return state.split(";").find(p => p.startsWith(`${slug}=`))?.slice(slug.length + 1) ?? (() => { throw new GitError(`Falta o ponto de partida da pasta ${slug}.`); })();
}
const join = (parts: readonly WorkspacePart[], commits: readonly string[]) =>
  parts.length === 1 && parts[0]!.slug === null ? commits[0]! : parts.map((p, i) => `${p.slug}=${commits[i]}`).join(";");
export const shortState = (state: string) => state.split(";").map(p => p.includes("=") ? `${p.split("=")[0]} ${p.split("=")[1]!.slice(0, 7)}` : p.slice(0, 10)).join(", ");

export class RunWorkspace {
  readonly folder: string;
  /** Reserved for the run. Every folder it may change is on this branch, and references are on none. */
  readonly branch: string | null;
  readonly parts: readonly WorkspacePart[];
  private readonly git: Workspaces;
  constructor(git: Workspaces, folder: string, branch: string | null, parts: readonly WorkspacePart[]) {
    if (!parts.length || parts.some(p => (p.slug === null) !== (parts.length === 1 && parts[0]!.slug === null))) throw new Error("Invalid workspace parts");
    this.git = git;
    this.folder = folder;
    this.branch = branch;
    this.parts = parts;
  }

  /** Creates every copy, or none. References get no branch. */
  static async create(git: Workspaces, name: string, branch: string, parts: readonly WorkspacePart[]): Promise<Readonly<{ workspace: RunWorkspace; base: string }>> {
    if (parts.length === 1 && parts[0]!.slug === null) {
      const created = await git.create(parts[0]!.root, name, branch);
      return { workspace: new RunWorkspace(git, created.path, branch, parts), base: created.base };
    }
    const folder = git.prepareGroup(name);
    const workspace = new RunWorkspace(git, folder, branch, parts);
    const commits: string[] = [];
    try {
      for (const part of parts) commits.push((await git.create(part.root, path.join(name, part.slug!), part.write ? branch : null)).base);
    } catch (error) {
      for (const part of parts.slice(0, commits.length)) await git.discard(workspace.copy(part), part.write ? branch : null).catch(() => {});
      try { rmdirSync(folder); } catch { /* reported by the next attempt */ }
      throw error;
    }
    return { workspace, base: join(parts, commits) };
  }

  at(part: WorkspacePart): string { return part.slug === null ? this.folder : path.join(this.folder, part.slug); }
  private copy(part: WorkspacePart): Copy { return { folder: this.at(part), root: part.root, branch: part.write ? this.branch : null }; }
  async head(): Promise<string> {
    const commits: string[] = [];
    for (const part of this.parts) commits.push(await this.git.head(this.copy(part)));
    return join(this.parts, commits);
  }

  /** Every folder is where it should be. Checked for all of them before any is touched, so a refusal leaves none half done. */
  private async ready(): Promise<void> { await this.head(); }

  /** Commits what the agent left in the folders it may change. Anything else is undone and reported. */
  async commit(message: string): Promise<Readonly<{ changed: boolean; discarded: readonly string[] }>> {
    await this.ready();
    const discarded = this.removeStrays();
    let changed = false;
    for (const part of this.parts) {
      if (part.write) {
        changed = await this.git.commit(this.copy(part), message) !== null || changed;
        discarded.push(...this.git.takeDropped().map(f => `${part.slug ? `${part.slug}/` : ""}${f} (poderia guardar credenciais)`));
      }
      else if (await this.git.dirty(this.copy(part))) {
        discarded.push(`${part.slug}/ (só leitura)`);
        await this.git.restore(this.copy(part));
      }
    }
    return { changed, discarded };
  }
  /** The exact files of the current commits, with nothing else around. */
  async pristine(): Promise<void> { await this.ready(); for (const part of this.parts) await this.git.pristine(this.copy(part)); this.removeStrays(); }
  ignored(part: WorkspacePart, file: string): Promise<boolean> { return this.git.ignored(this.copy(part), file); }
  async rewind(state: string): Promise<void> { await this.ready(); for (const part of this.parts) await this.git.rewind(this.copy(part), commitOf(state, part.slug)); this.removeStrays(); }
  async restore(): Promise<void> {
    await this.ready();
    for (const part of this.parts) await this.git.restore(this.copy(part));
    this.removeStrays();
  }
  /** Ends the copies. Only for work that produced nothing to keep. */
  async discard(): Promise<void> {
    for (const part of this.parts) await this.git.discard(this.copy(part), null);
    if (this.parts[0]!.slug !== null) { this.removeStrays(); rmdirSync(this.folder); }
  }
  private removeStrays(): string[] {
    if (this.parts[0]!.slug === null) return [];
    const known = new Set(this.parts.map(p => p.slug));
    const strays = readdirSync(this.folder).filter(name => !known.has(name));
    for (const name of strays) rmSync(path.join(this.folder, name), { recursive: true, force: true });
    return strays;
  }

  async diff(base: string, limit = 300_000): Promise<Readonly<{ files: readonly string[]; patch: string; truncated: boolean }>> {
    const files: string[] = [];
    let patch = "";
    let truncated = false;
    for (const part of this.parts.filter(p => p.write)) {
      const one = await this.git.diff(this.copy(part), commitOf(base, part.slug), Math.max(0, limit - patch.length), part.slug ?? "");
      files.push(...one.files);
      patch += one.patch;
      truncated ||= one.truncated;
    }
    return { files, patch, truncated };
  }
  /** One changed file, by the path that `diff` lists. */
  async file(base: string, name: string) {
    for (const part of this.parts.filter(p => p.write && (p.slug === null || name.startsWith(`${p.slug}/`)))) {
      const found = await this.git.file(this.copy(part), commitOf(base, part.slug), part.slug === null ? name : name.slice(part.slug.length + 1));
      if (found) return found;
    }
    return null;
  }
  /** Writes the operator's version of a file that `file` lists as editable. Not committed yet. */
  async write(base: string, name: string, content: string): Promise<void> {
    if (!(await this.file(base, name))?.editable) throw new GitError("Este arquivo não pode ser editado aqui.");
    const part = this.parts.find(p => p.write && (p.slug === null || name.startsWith(`${p.slug}/`)))!;
    await this.git.write(this.copy(part), part.slug === null ? name : name.slice(part.slug.length + 1), content);
  }
  changes(part: WorkspacePart, base: string) { return this.git.changes(this.copy(part), commitOf(base, part.slug)); }
}

/** A folder with nothing in it, created when missing. Its parent must exist. */
export function newFolder(target: string): () => void {
  const stat = lstatSync(target, { throwIfNoEntry: false });
  if (stat) {
    if (!stat.isDirectory() || readdirSync(target).length) throw new GitError(`Já existe conteúdo em ${target}. Escolha uma pasta nova ou vazia.`);
    return () => {};
  }
  try { mkdirSync(target); } catch { throw new GitError(`Não foi possível criar ${target}. Confira se a pasta acima existe.`); }
  return () => { try { rmdirSync(target); } catch { /* no longer empty */ } };
}
