import { Skeleton } from "./motion.tsx";
import { useEffect, useState } from "react";
import { api } from "../api.ts";
import { Badge, Markdown, useApp } from "../ui.tsx";

type Release = Readonly<{ version: string; date: string; /** Only the versions that have one. */ title: string; groups: readonly Readonly<{ name: string; items: readonly string[] }>[] }>;
const TONE: Record<string, string> = { Adicionado: "new", Alterado: "changed", Corrigido: "fixed", Removido: "fixed" }, SAID: Record<string, string> = { Adicionado: "Novo", Alterado: "Mudou", Corrigido: "Corrigido", Removido: "Saiu" };
/** docs/CHANGELOG.md is the only source: versions, then groups in bold, then one item per line. */
export function releases(markdown: string): readonly Release[] {
  return markdown.replaceAll("\r\n", "\n").split(/^## /m).slice(1).map(part => {
    const [, version = "", date = "", title = ""] = /^(\S+)\s*\(?([^)\n]*)\)?(?::[ ]*(.+))?/.exec(part) ?? [];
    const groups = part.slice(part.indexOf("\n")).split(/^\*\*(.+?)\*\*\s*$/m), loose = groups[0]!.split("\n").filter(l => l.startsWith("- ")).map(l => l.slice(2));
    const named = Array.from({ length: (groups.length - 1) / 2 }, (_, i) => ({ name: groups[i * 2 + 1]!, items: groups[i * 2 + 2]!.split("\n").filter(l => l.startsWith("- ")).map(l => l.slice(2)) }));
    return { version, date, title: title.trim(), groups: [...(loose.length ? [{ name: "Alterado", items: loose }] : []), ...named] };
  });
}
/** The first sentence says what it is; the rest explains. */
const halves = (text: string) => { const cut = /[.:] (?=[A-ZÀ-Ú"“])/.exec(text); return cut ? [text.slice(0, cut.index + 1), text.slice(cut.index + 2)] as const : [text, ""] as const; };

export function Releases() {
  const { state } = useApp();
  const [all, setAll] = useState<readonly Release[] | null>(null), [error, setError] = useState(""), [many, setMany] = useState(5);
  useEffect(() => { void api<{ markdown: string }>("changelog").then(r => setAll(releases(r.markdown)), e => setError(e.message)); }, []);
  return <><header className="page-head"><div><h1>Novidades</h1><p>{state.version ? `Você usa a versão ${state.version}.` : "O que mudou em cada versão."}</p></div></header>
    {error ? <p className="notice bad" role="alert">{error}</p> : !all ? <Skeleton rows={6} /> : <div className="releases">{all.slice(0, many).map(r => <article key={r.version} className={`release ${r.version === state.version ? "now" : ""}`}>
      <header><h2>{r.version}</h2><small>{r.date}</small>{r.version === state.version ? <Badge tone="info">Você está aqui</Badge> : null}</header>
      <div className="card">{r.title && <h2 className="release-title">{r.title}</h2>}{r.groups.map(g => <section key={g.name}><h3 className={TONE[g.name] ?? "changed"}>{SAID[g.name] ?? g.name}</h3><ul>{g.items.map(text => { const [what, why] = halves(text); return <li key={text}><b>{/[`*[]/.test(what) ? <Markdown text={what} /> : what}</b>{why && <span> {/[`*[]/.test(why) ? <Markdown text={why} /> : why}</span>}</li>; })}</ul></section>)}</div></article>)}
      {all.length > many && <button className="secondary fit" onClick={() => setMany(many + 8)}>Ver versões anteriores</button>}</div>}
  </>;
}
