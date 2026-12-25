/** The VS Code workspace of a project. It lives in the project's own folder, so that whoever is looking at the files finds it there. */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

type Folder = Readonly<{ name: string; path: string }>;
const EXTENSION = ".code-workspace";

/** VS Code shows the name of the file as the title of the window. */
export function workspaceName(name: string): string {
  const clean = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ").replace(/\s+/g, " ").slice(0, 60).replace(/^[. ]+|[. ]+$/g, "");
  return !clean || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(clean) ? "Projeto" : clean;
}
const write = (file: string, content: unknown) => {
  // A file with this name that is not ours to touch is never replaced halfway.
  const partial = `${file}.novo`;
  try { writeFileSync(partial, `${JSON.stringify(content, null, 2)}\n`); renameSync(partial, file); } catch (error) { rmSync(partial, { force: true }); throw error; }
};
/** Relative, so the workspace still works when the folders move together or go to another computer. Another drive has no relative path. */
const entry = (root: string, folder: Folder) => { const way = path.relative(root, folder.path); return { name: folder.name, path: path.isAbsolute(way) ? folder.path : way.split(path.sep).join("/") || "." }; };

/** A folder that the project gained later goes into our own file. One that VS Code left with comments stays as it is. */
function complete(file: string, root: string, folders: readonly Folder[]): void {
  try {
    const content = JSON.parse(readFileSync(file, "utf8"));
    if (!Array.isArray(content?.folders)) return;
    const known = content.folders.map((f: any) => path.resolve(root, String(f?.path ?? "")).toLowerCase());
    const missing = folders.filter(f => !known.includes(path.resolve(f.path).toLowerCase()));
    if (missing.length) write(file, { ...content, folders: [...content.folders, ...missing.map(f => entry(root, f))] });
  } catch { /* the operator's own way of writing it */ }
}

/** `aside` is where it goes when the project's folder does not accept new files. */
export function workspaceFile(aside: string, project: Readonly<{ id: string; name: string }>, folders: readonly Folder[]): string {
  const root = folders[0]!.path, name = workspaceName(project.name) + EXTENSION, own = path.join(root, name);
  const found = readdirSync(root, { withFileTypes: true }).filter(e => e.isFile() && e.name.toLowerCase().endsWith(EXTENSION)).map(e => path.join(root, e.name));
  if (found.includes(own)) { complete(own, root, folders); return own; }
  if (found.length) return found.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0]!;
  const content = { folders: folders.map(f => entry(root, f)), settings: {} };
  try { if (existsSync(own)) throw new Error("taken"); write(own, content); return own; } catch { /* read-only, or the name is taken by something else */ }
  const dir = path.join(aside, project.id);
  mkdirSync(dir, { recursive: true });
  write(path.join(dir, name), { ...content, folders: folders.map(({ name, path: at }) => ({ name, path: at })) });
  return path.join(dir, name);
}
