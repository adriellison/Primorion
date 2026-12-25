import type { ReactNode } from "react";

/** What a link to another document does. Null when it leads nowhere from here. */
export type OpenDocument = (target: string) => (() => void) | null;
type Options = Readonly<{ open?: OpenDocument | undefined; changed?: ReadonlySet<number> | undefined }>;
const ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const SPECIAL = /^(#{1,6}\s|\s*([-*+]|\d+[.)])\s|\s*(```|~~~)|>|\s*\|.*\|\s*$|\s*([-*_]\s*){3,}$)/;
const NOTES: Record<string, readonly [string, string]> = { note: ["Nota", "info"], info: ["Informação", "info"], tip: ["Dica", "ok"], success: ["Certo", "ok"], important: ["Importante", "warn"], warning: ["Atenção", "warn"], caution: ["Cuidado", "bad"], danger: ["Perigo", "bad"], question: ["Pergunta", "info"], todo: ["A fazer", "info"] };

/** Document as a page. `changed` holds the numbers of the lines to point out, counted from 1. */
export function Markdown({ text, open, changed }: { text: string } & Options) {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const end = lines[0] === "---" ? lines.indexOf("---", 1) : -1;
  const properties = lines.slice(1, Math.max(end, 1)).flatMap(l => { const m = /^([\w-]+):\s*(.+)$/.exec(l); return m && m[1] !== "title" ? [[m[1]!, m[2]!.replace(/^["']|["']$/g, "")] as const] : []; });
  return <div className="markdown">
    {!!properties.length && <dl className="properties">{properties.map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{/^\[.*\]$/.test(value) ? value.slice(1, -1).split(",").map(v => <span className="tag" key={v}>{v.trim()}</span>) : value}</dd></div>)}</dl>}
    {blocks(lines, end + 1, { open, changed })}</div>;
}
function blocks(lines: readonly string[], first: number, options: Options): ReactNode[] {
  const out: ReactNode[] = [];
  let hidden = false;
  for (let i = first; i < lines.length;) {
    const line = lines[i]!, start = i;
    let block: ReactNode = null;
    const heading = /^(#{1,6})\s+(.*?)\s*#*$/.exec(line), fence = /^\s*(```|~~~)\s*(\w*)/.exec(line);
    if (hidden || /^\s*<!--/.test(line)) { hidden = !line.includes("-->"); i++; continue; }
    if (fence) {
      const code: string[] = [];
      for (i++; i < lines.length && !lines[i]!.trim().startsWith(fence[1]!); i++) code.push(lines[i]!);
      i++;
      block = <pre><code>{code.join("\n")}</code></pre>;
    } else if (heading) {
      const Tag = `h${Math.min(heading[1]!.length + 2, 6)}` as "h3";
      block = <Tag className={`md-${heading[1]!.length}`}>{inline(heading[2]!, options)}</Tag>; i++;
    } else if (/^\s*([-*_]\s*){3,}$/.test(line)) { block = <hr />; i++;
    } else if (/^\s*\|.*\|\s*$/.test(line)) {
      const rows: string[][] = [];
      for (; i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]!); i++) rows.push(lines[i]!.trim().slice(1, -1).split(/(?<!\\)\|/).map(c => c.trim().replaceAll("\\|", "|")));
      const [head, ...rest] = rows;
      block = <div className="scroll"><table><thead><tr>{head!.map((c, n) => <th key={n}>{inline(c, options)}</th>)}</tr></thead>
        <tbody>{rest.filter(r => !r.every(c => /^:?-+:?$/.test(c))).map((r, n) => <tr key={n}>{r.map((c, m) => <td key={m}>{inline(c, options)}</td>)}</tr>)}</tbody></table></div>;
    } else if (ITEM.test(line)) {
      for (; i < lines.length && lines[i]!.trim() && (ITEM.test(lines[i]!) || /^\s+/.test(lines[i]!)); i++);
      block = list(lines.slice(start, i), options);
    } else if (line.startsWith(">")) {
      const quote: string[] = [];
      for (; i < lines.length && lines[i]!.startsWith(">"); i++) quote.push(lines[i]!.replace(/^>\s?/, ""));
      const note = /^\[!(\w+)\][-+]?\s*(.*)$/.exec(quote[0]!);
      const [label, tone] = note ? NOTES[note[1]!.toLowerCase()] ?? [note[1]!, "info"] : ["", ""];
      block = note ? <div className={`callout ${tone}`}><b>{note[2] || label}</b>{blocks(quote.slice(1), 0, { open: options.open })}</div> : <blockquote>{blocks(quote, 0, { open: options.open })}</blockquote>;
    } else if (!line.trim()) { i++; continue;
    } else {
      for (i++; i < lines.length && lines[i]!.trim() && !SPECIAL.test(lines[i]!); i++);
      block = <p>{inline(lines.slice(start, i).join(" "), options)}</p>;
    }
    let touched = false;
    for (let n = start + 1; n <= i; n++) touched ||= !!options.changed?.has(n);
    out.push(<div key={start} className={touched ? "touched" : undefined}>{block}</div>);
  }
  return out;
}
function list(lines: readonly string[], options: Options): ReactNode {
  const depth = (l: string) => ITEM.exec(l)?.[1]!.replaceAll("\t", "    ").length ?? Infinity;
  const base = depth(lines[0]!);
  const items: { text: string; nested: string[] }[] = [];
  for (const line of lines) {
    const item = ITEM.exec(line), last = items.at(-1);
    if (item && (!last || depth(line) <= base)) items.push({ text: item[3]!, nested: [] });
    else if (item || last!.nested.length) last!.nested.push(line);
    else last!.text += ` ${line.trim()}`;
  }
  const Tag = /^\s*\d/.test(lines[0]!) ? "ol" : "ul";
  return <Tag start={Tag === "ol" ? parseInt(lines[0]!.trim(), 10) : undefined}>{items.map(({ text, nested }, n) => {
    const task = /^\[([ xX])\]\s+(.*)$/.exec(text);
    return <li key={n} className={task ? "task" : undefined}>{task && <input type="checkbox" checked={task[1] !== " "} readOnly tabIndex={-1} aria-label={task[1] === " " ? "Pendente" : "Feito"} />}{inline(task ? task[2]! : text, options)}{!!nested.length && list(nested, options)}</li>;
  })}</Tag>;
}
function inline(text: string, options: Options): ReactNode[] {
  return text.split(/(`[^`]+`|!?\[\[[^\]]+\]\]|!?\[[^\]]*\]\([^)]*\)|\*\*.+?\*\*|~~.+?~~|==.+?==|(?<![\w*])\*[^*\s](?:[^*]*[^*\s])?\*(?![\w*])|(?<!\w)_[^_\s](?:[^_]*[^_\s])?_(?!\w))/).map((part, i) => {
    if (i % 2 === 0) return part.replace(/<br\s*\/?>/gi, " ").replace(/<\/?[a-z][^>]*>/gi, "");
    if (part.startsWith("`")) return <code key={i}>{part.slice(1, -1)}</code>;
    const wiki = /^!?\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/.exec(part), link = /^!?\[([^\]]*)\]\(([^)]*)\)$/.exec(part);
    if (wiki || link) {
      const target = (wiki ? wiki[1]! : link![2]!).replace(/\\$/, "");
      const label = wiki ? wiki[2] ?? target.split("/").pop()! : link![1]!;
      const go = options.open?.(target);
      return go ? <button key={i} type="button" className="link" onClick={go}>{label}</button> : <span key={i} className="md-link" title={target}>{label}</span>;
    }
    if (part.startsWith("**")) return <strong key={i}>{inline(part.slice(2, -2), options)}</strong>;
    if (part.startsWith("~~")) return <del key={i}>{inline(part.slice(2, -2), options)}</del>;
    if (part.startsWith("==")) return <mark key={i}>{inline(part.slice(2, -2), options)}</mark>;
    return <em key={i}>{inline(part.slice(1, -1), options)}</em>;
  });
}
