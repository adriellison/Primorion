/** Reads a Git patch into files and numbered lines, for the changes view. */
export type PatchLine = Readonly<{ kind: "add" | "del" | "same" | "hunk"; before: number | null; after: number | null; text: string }>;
export type PatchFile = Readonly<{ path: string; status: "new" | "edited" | "deleted"; added: number; removed: number; binary: boolean; lines: readonly PatchLine[] }>;

/** `files` is the `status<TAB>path` list; its order is the order of the patch. Files past a cut patch come without lines. */
export function readPatch(files: readonly string[], patch: string): PatchFile[] {
  const sections = patch.split(/^(?=diff --git )/m).filter(s => s.startsWith("diff --git "));
  return files.map((entry, i) => {
    const [code, path] = [entry.split("\t")[0]!, unquote(entry.slice(entry.indexOf("\t") + 1))];
    const lines: PatchLine[] = [];
    let added = 0, removed = 0, before = 0, after = 0, body = false;
    for (const line of (sections[i] ?? "").split("\n")) {
      const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line);
      if (hunk) { body = true; before = Number(hunk[1]); after = Number(hunk[2]); lines.push({ kind: "hunk", before: null, after: null, text: hunk[3]!.trim() }); continue; }
      if (!body || line === "" || line.startsWith("\\")) continue;
      const text = line.slice(1).replace(/\r$/, "");
      if (line[0] === "+") { added++; lines.push({ kind: "add", before: null, after: after++, text }); }
      else if (line[0] === "-") { removed++; lines.push({ kind: "del", before: before++, after: null, text }); }
      else lines.push({ kind: "same", before: before++, after: after++, text });
    }
    return { path, status: code[0] === "A" ? "new" : code[0] === "D" ? "deleted" : "edited", added, removed, binary: /^(Binary files|GIT binary patch)/m.test(sections[i] ?? ""), lines };
  });
}
/** Git writes unusual names between quotes, with octal bytes. */
function unquote(name: string): string {
  if (!name.startsWith('"')) return name;
  const bytes: number[] = [];
  const encoder = new TextEncoder();
  for (const [, octal, escaped, plain] of name.slice(1, -1).matchAll(/\\([0-7]{3})|\\(.)|([^\\]+)/g)) {
    if (octal) bytes.push(parseInt(octal, 8));
    else bytes.push(...encoder.encode(escaped ? { n: "\n", t: "\t" }[escaped] ?? escaped : plain!));
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}
