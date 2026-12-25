import type { PatchLine } from "./patch.ts";

/** Colours for the code view. Line by line, so a comment that spans lines is only recognised by its usual `*` margin. */
export type Token = Readonly<{ kind: "comment" | "string" | "keyword" | "number" | "name" | ""; text: string }>;
const C_LIKE = "abstract as async await base bool boolean break byte case catch char class const continue decimal default delete do double else enum export extends false finally float for foreach from function get if implements import in instanceof int interface internal is let lock long namespace new null object of operator out override params private protected public readonly record ref return sealed set short static string struct super switch this throw true try type typeof undefined using var virtual void when where while with yield";
const SQL = "add all alter and as asc begin between by cascade case check column commit constraint create cross default delete desc distinct drop else end exists false foreign from full function group having if in index inner insert into is join key left like limit not null on or order outer primary references return returning rollback schema select set table then trigger true union unique update using values view when where with";
const PYTHON = "and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield";
const words = (list: string) => new Set(list.split(" "));
type Language = Readonly<{ words: ReadonlySet<string>; comment: string; loose?: boolean; markup?: boolean }>;
const like = { words: words(C_LIKE), comment: String.raw`\/\/.*|\/\*.*?(?:\*\/|$)|^\s*\*(?:\s.*|\/|$)` };
const data = { words: words("true false null"), comment: String.raw`(?:^|\s)#.*` };
const LANGUAGES: Record<string, Language> = {
  ...Object.fromEntries("cs js jsx mjs cjs ts tsx java go rs kt swift php css scss less dart".split(" ").map(e => [e, like])),
  json: { words: data.words, comment: String.raw`\/\/.*` }, canvas: { words: data.words, comment: String.raw`\/\/.*` },
  sql: { words: words(SQL), comment: String.raw`--.*|\/\*.*?(?:\*\/|$)`, loose: true }, py: { words: words(PYTHON), comment: "#.*" },
  ...Object.fromEntries("yml yaml toml sh ps1 env".split(" ").map(e => [e, data])),
  ...Object.fromEntries("html xml csproj props targets config xaml svg razor cshtml vue".split(" ").map(e => [e, { words: new Set<string>(), comment: "<!--.*?(?:-->|$)", markup: true }])),
};
export function paint(path: string, text: string): readonly Token[] {
  const language = LANGUAGES[/\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? ""];
  if (!language || text.length > 2000) return [{ kind: "", text }];
  const out: Token[] = [];
  const pattern = new RegExp(String.raw`(?<comment>${language.comment})|(?<string>"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\x60(?:\\.|[^\x60\\])*\x60)|(?<number>(?<![\w.])\d[\d_.]*\w*)|(?<name>${language.markup ? String.raw`<\/?[\w:.-]+|` : ""}[A-Za-z_@$][\w$]*)`, "g");
  let from = 0;
  for (const match of text.matchAll(pattern)) {
    const { comment, string, number } = match.groups!;
    const word = match[0];
    const kind = comment !== undefined ? "comment" : string !== undefined ? "string" : number !== undefined ? "number" : word.startsWith("<") ? "keyword" : language.words.has(language.loose ? word.toLowerCase() : word) ? "keyword" : /^[A-Z]/.test(word) && language === like ? "name" : "";
    if (!kind) continue;
    if (match.index > from) out.push({ kind: "", text: text.slice(from, match.index) });
    out.push({ kind, text: word });
    from = match.index + word.length;
  }
  if (from < text.length) out.push({ kind: "", text: text.slice(from) });
  return out;
}

/** Fills what the patch left out with the full text, so the reader can open the lines around a change. */
export function whole(lines: readonly PatchLine[], after: string | null): readonly PatchLine[] {
  const text = after?.split(/\r?\n/) ?? [];
  if (text.at(-1) === "") text.pop();
  if (after === null || !lines.length || lines.some(l => l.after !== null && text[l.after - 1] !== l.text)) return lines;
  const out: PatchLine[] = [];
  let before = 1, next = 1;
  const upTo = (end: number) => { while (next < end) out.push({ kind: "same", before: before++, after: next, text: text[next++ - 1]! }); };
  lines.forEach((l, i) => {
    if (l.kind === "hunk") return;
    if (l.after !== null) upTo(l.after);
    else if (lines[i - 1]?.kind === "hunk") upTo(next + l.before! - before);
    out.push(l);
    if (l.before !== null) before = l.before + 1;
    if (l.after !== null) next = l.after + 1;
  });
  upTo(text.length + 1);
  return out;
}

export type Row = Readonly<{ left: PatchLine | null; right: PatchLine | null }>;
/** Old on the left and new on the right; an edited line sits beside what replaced it. */
export function sideBySide(lines: readonly PatchLine[]): Row[] {
  const out: Row[] = [];
  for (let i = 0; i < lines.length;) {
    if (lines[i]!.kind !== "add" && lines[i]!.kind !== "del") { out.push({ left: lines[i]!, right: lines[i++]! }); continue; }
    const old: PatchLine[] = [], fresh: PatchLine[] = [];
    for (; lines[i]?.kind === "del" || lines[i]?.kind === "add"; i++) (lines[i]!.kind === "del" ? old : fresh).push(lines[i]!);
    // An edited line goes beside its new version, even when lines were added above it.
    let n = 0;
    old.forEach((left, at) => {
      const spare = fresh.length - n - (old.length - at);
      const match = fresh.slice(n, n + Math.max(spare, 0) + 1).findIndex(l => edited(left.text, l.text));
      for (let skip = 0; skip < match; skip++) out.push({ left: null, right: fresh[n++]! });
      out.push({ left, right: fresh[n++] ?? null });
    });
    for (; n < fresh.length; n++) out.push({ left: null, right: fresh[n]! });
  }
  return out;
}
/** The part that differs between two versions of a line, as [start, end] in each. Null when they have little in common. */
export function edited(before: string, after: string): readonly [readonly [number, number], readonly [number, number]] | null {
  let start = 0, end = 0;
  const most = Math.min(before.length, after.length);
  while (start < most && before[start] === after[start]) start++;
  while (end < most - start && before.at(-1 - end) === after.at(-1 - end)) end++;
  return (before.slice(0, start) + before.slice(before.length - end)).trim().length * 3 < most ? null : [[start, before.length - end], [start, after.length - end]];
}
export type Fold<T> = Readonly<{ rows: readonly T[]; hidden: boolean; from: number }>;
/** Groups rows, hiding long stretches without changes but keeping a few lines around each change. */
export function fold<T>(rows: readonly T[], same: (row: T) => boolean, around = 4): Fold<T>[] {
  const out: Fold<T>[] = [];
  for (let i = 0; i < rows.length;) {
    let end = i;
    const quiet = same(rows[i]!);
    while (end < rows.length && same(rows[end]!) === quiet) end++;
    const head = i === 0 ? 0 : around, tail = end === rows.length ? 0 : around;
    if (quiet && end - i > head + tail + 3) {
      if (head) out.push({ rows: rows.slice(i, i + head), hidden: false, from: i });
      out.push({ rows: rows.slice(i + head, end - tail), hidden: true, from: i + head });
      if (tail) out.push({ rows: rows.slice(end - tail, end), hidden: false, from: end - tail });
    } else out.push({ rows: rows.slice(i, end), hidden: false, from: i });
    i = end;
  }
  return out;
}

/** Where a commented line is now: the same place, or the closest line with the same text. Null when it is gone. */
export function place(quote: string, line: number, text: string): number | null {
  const lines = text.split(/\r?\n/).map(l => l.slice(0, 500));
  if (lines[line - 1] === quote) return line;
  if (!quote.trim()) return null;
  return lines.flatMap((l, i) => l === quote ? [i + 1] : []).sort((a, b) => Math.abs(a - line) - Math.abs(b - line))[0] ?? null;
}
