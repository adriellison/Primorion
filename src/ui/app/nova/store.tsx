import { useState } from "react";
import { AREAS, installed, needs, STORE, type StoreItem } from "../../../catalog/store.ts";
import { api } from "../api.ts";
import { Badge, Markdown, useApp } from "../ui.tsx";
import { Icon } from "./icons.tsx";

const KIND = { agent: "Agente", skill: "Skill" } as const;
/** The colour of each kind is the same everywhere: see “kinds” in nova.css. */
const Kind = ({ of }: { of: keyof typeof KIND }) => <span className={`kind k-${of}`}>{KIND[of]}</span>;
const SHELVES: Record<string, readonly [title: string, note: string, search: string]> = {
  "": ["Explorar", "Partes prontas para o seu Primorion. É tudo grátis, e nada roda só por ser instalado.", "Buscar na Loja"], agentes: ["Agentes", "Papéis prontos para a equipe dos seus projetos.", "Buscar agentes"],
  skills: ["Skills", "Instruções que um agente segue quando a tarefa pede.", "Buscar skills"], "meus-itens": ["Meus itens", "O que você já tem da Loja.", "Buscar nos meus itens"],
};
const useInstalled = () => { const { state } = useApp(); return (item: StoreItem) => item.kind === "agent" ? installed(item, state.agents) : installed(item, state.skills); };
const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export function Store({ id }: { id?: string }) {
  const { go } = useApp(), has = useInstalled();
  const [search, setSearch] = useState(""), [kind, setKind] = useState<"" | keyof typeof KIND>(""), [area, setArea] = useState<"" | keyof typeof AREAS>(""), [mine, setMine] = useState<"" | "sim" | "nao">(""), [order, setOrder] = useState<"loja" | "nome">("loja");
  const item = STORE.find(i => i.id === id);
  if (item) return <Item item={item} />;
  const shelf = SHELVES[id ?? ""] ? id ?? "" : "", [title, note, hint] = SHELVES[shelf]!, mixed = shelf === "" || shelf === "meus-itens";
  const all = STORE.filter(i => shelf === "agentes" ? i.kind === "agent" : shelf === "skills" ? i.kind === "skill" : shelf === "meus-itens" ? has(i) : true);
  // Each filter counts with the others already on, so a number never promises what is not there.
  const passes = (i: StoreItem, but = "") => (but === "kind" || !mixed || !kind || i.kind === kind) && (but === "area" || !area || i.area === area) && (shelf === "meus-itens" || !mine || !!has(i) === (mine === "sim")) && plain(`${i.title} ${i.summary} ${AREAS[i.area]}`).includes(plain(search.trim()));
  const shown = all.filter(i => passes(i)), count = (test: (i: StoreItem) => boolean, but: string) => all.filter(i => passes(i, but) && test(i)).length;
  if (order === "nome") shown.sort((a, b) => a.title.localeCompare(b.title, "pt-BR"));
  const filtered = !!(search.trim() || (mixed && kind) || area || (mine && shelf !== "meus-itens")), clear = () => { setSearch(""); setKind(""); setArea(""); setMine(""); };
  return <>
    <header className="page-head"><div><h1>{title}</h1><p>{note}</p></div></header>
    <div className="toolbar"><label className="search"><Icon name="search" /><input aria-label={hint} placeholder={hint} value={search} onChange={e => setSearch(e.target.value)} /></label>
      {mixed && <span className="seg" role="group" aria-label="Tipo"><button aria-pressed={!kind} onClick={() => setKind("")}>Tudo</button>{(["agent", "skill"] as const).map(k => <button key={k} className={`k-${k}`} aria-pressed={kind === k} onClick={() => setKind(k)}><i className="kind-dot" aria-hidden="true" />{k === "agent" ? "Agentes" : "Skills"} <small>{count(i => i.kind === k, "kind")}</small></button>)}</span>}
      {shelf !== "meus-itens" && <select aria-label="O que você já tem" value={mine} onChange={e => setMine(e.target.value as "")}><option value="">Instalados e novos</option><option value="nao">Só o que não tenho</option><option value="sim">Só os instalados</option></select>}
      <label className="order right">Ordem<select value={order} onChange={e => setOrder(e.target.value as "loja")}><option value="loja">Da Loja</option><option value="nome">Nome</option></select></label></div>
    <div className="chips" role="group" aria-label="Área"><button aria-pressed={!area} onClick={() => setArea("")}>Todas as áreas</button>{(Object.keys(AREAS) as (keyof typeof AREAS)[]).filter(a => a === area || count(i => i.area === a, "area")).map(a => <button key={a} aria-pressed={area === a} onClick={() => setArea(area === a ? "" : a)}>{AREAS[a]} <small>{count(i => i.area === a, "area")}</small></button>)}{filtered && <button className="link" onClick={clear}>Limpar filtros</button>}</div>
    {shown.length ? <div className="shelf">{shown.map(i => <button key={i.id} className={`card offer k-${i.kind}`} onClick={() => go(`loja/${i.id}`)}><span className="art"><Icon name={i.icon} /></span>
      <span className="about"><b>{i.title}</b><span>{i.summary}</span><small>{AREAS[i.area]} · Por Primorion</small></span><span className="row"><Kind of={i.kind} />{has(i) && <small className="t-ok have"><Icon name="check" />Instalado</small>}</span></button>)}</div>
      : <div className="card empty"><strong>{all.length ? "Nada com esses filtros" : "Você ainda não instalou nada"}</strong>{all.length ? <button className="link" onClick={clear}>Limpar filtros</button> : <button className="link" onClick={() => go("loja")}>Ver a Loja</button>}</div>}
  </>;
}

function Item({ item }: { item: StoreItem }) {
  const { act, busy, go } = useApp(), has = useInstalled();
  const mine = has(item), extra = needs(item), agent = item.kind === "agent", missing = extra.filter(s => !has(s));
  const text = item.kind === "agent" ? item.body.instructions : item.body.files[0]!.content.replace(/^---\n[^]*?\n---\n+/, "").replace(/^# .+\n+/, "");
  return <div className={`offer-page k-${item.kind}`}>
    <section className="card reading"><h2>{agent ? "O que este agente vai seguir" : "Instruções da skill"}</h2><Markdown text={text} /></section>
    <div className="offer-side"><div><h1>{item.title}</h1><p className="muted">Por Primorion</p></div><Kind of={item.kind} /><p>{item.summary}</p>
      {mine ? <><p className="have t-ok"><Icon name="check" /><b>Instalado</b></p><button className="secondary fit" onClick={() => go(`${agent ? "agentes" : "skills"}/${mine.id}`)}>Abrir no Estúdio<Icon name="leave" /></button>
        <small>{agent ? "Para ele trabalhar, coloque-o na equipe do projeto e em uma etapa do fluxo." : "Para usar, marque esta skill em um agente. Se já estava marcada, não precisa fazer nada."}</small></>
        : <button className="primary fit" disabled={busy} onClick={() => void act(() => api(`store/${item.id}/install`, {}), `${item.title}: ${agent ? "instalado" : "instalada"}.`)}>Instalar</button>}
      {agent ? <section><h3>O que pode fazer</h3><ul className="bullets">{item.body.permissions.write === "allow" ? <li>Lê o projeto e escreve na cópia de trabalho.</li> : <li>Só lê o projeto. Não altera arquivos.</li>}<li>Não usa a internet para pesquisar.</li><li>Você pode mudar tudo isso depois, no Estúdio.</li></ul></section>
        : <section><h3>O que pode fazer</h3><p className="muted">É só texto. Ler, escrever e usar a internet dependem do agente que segue a skill.</p></section>}
      {extra.length > 0 && <section><h3>Vem junto</h3>{extra.map(s => <button key={s.id} className="link" onClick={() => go(`loja/${s.id}`)}>Skill {s.title}{!mine && !missing.includes(s) ? " (você já tem)" : ""}</button>)}</section>}
      {item.kind === "skill" && <section><h3>Em quais agentes faz sentido</h3><p className="row">{item.suits.map(name => <Badge key={name}>{name}</Badge>)}</p></section>}
    </div></div>;
}
