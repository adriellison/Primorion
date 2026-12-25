import { useState } from "react";
import { installed, needs, STORE, type StoreItem } from "../../../catalog/store.ts";
import { api } from "../api.ts";
import { Badge, Markdown, useApp } from "../ui.tsx";
import { Icon } from "./icons.tsx";

const KIND = { agent: ["Agente", "info"], skill: ["Skill", "ok"] } as const;
const SHELVES: Record<string, readonly [title: string, note: string, search: string]> = {
  "": ["Explorar", "Partes prontas para o seu Primorion. É tudo grátis, e nada roda só por ser instalado.", "Buscar na Loja"], agentes: ["Agentes", "Papéis prontos para a equipe dos seus projetos.", "Buscar agentes"],
  skills: ["Skills", "Instruções que um agente segue quando a tarefa pede.", "Buscar skills"], "meus-itens": ["Meus itens", "O que você já tem da Loja.", "Buscar nos meus itens"],
};
const useInstalled = () => { const { state } = useApp(); return (item: StoreItem) => item.kind === "agent" ? installed(item, state.agents) : installed(item, state.skills); };
const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export function Store({ id }: { id?: string }) {
  const { go } = useApp(), has = useInstalled();
  const [search, setSearch] = useState("");
  const item = STORE.find(i => i.id === id);
  if (item) return <Item item={item} />;
  const shelf = SHELVES[id ?? ""] ? id ?? "" : "", [title, note, hint] = SHELVES[shelf]!;
  const all = STORE.filter(i => shelf === "agentes" ? i.kind === "agent" : shelf === "skills" ? i.kind === "skill" : shelf === "meus-itens" ? has(i) : true);
  const shown = all.filter(i => plain(`${i.title} ${i.summary}`).includes(plain(search.trim())));
  return <>
    <header className="page-head"><div><h1>{title}</h1><p>{note}</p></div></header>
    <div className="toolbar"><label className="search"><Icon name="search" /><input aria-label={hint} placeholder={hint} value={search} onChange={e => setSearch(e.target.value)} /></label></div>
    {shown.length ? <div className="shelf">{shown.map(i => <button key={i.id} className="card offer" onClick={() => go(`loja/${i.id}`)}><span className={`art ${i.kind}`}><Icon name={i.icon} /></span>
      <span className="about"><b>{i.title}</b><span>{i.summary}</span><small>Por Primorion</small></span><span className="row"><Badge tone={KIND[i.kind][1]}>{KIND[i.kind][0]}</Badge>{has(i) && <small className="t-ok have"><Icon name="check" />Instalado</small>}</span></button>)}</div>
      : <div className="card empty"><strong>{all.length ? `Nada com “${search.trim()}”` : "Você ainda não instalou nada"}</strong>{all.length ? <button className="link" onClick={() => setSearch("")}>Limpar a busca</button> : <button className="link" onClick={() => go("loja")}>Ver a Loja</button>}</div>}
  </>;
}

function Item({ item }: { item: StoreItem }) {
  const { act, busy, go } = useApp(), has = useInstalled();
  const mine = has(item), extra = needs(item), agent = item.kind === "agent", missing = extra.filter(s => !has(s));
  const text = item.kind === "agent" ? item.body.instructions : item.body.files[0]!.content.replace(/^---\n[^]*?\n---\n+/, "").replace(/^# .+\n+/, "");
  return <div className="offer-page">
    <section className="card reading"><h2>{agent ? "O que este agente vai seguir" : "Instruções da skill"}</h2><Markdown text={text} /></section>
    <div className="offer-side"><div><h1>{item.title}</h1><p className="muted">Por Primorion</p></div><Badge tone={KIND[item.kind][1]}>{KIND[item.kind][0]}</Badge><p>{item.summary}</p>
      {mine ? <><p className="have t-ok"><Icon name="check" /><b>Instalado</b></p><button className="secondary fit" onClick={() => go(`${agent ? "agentes" : "skills"}/${mine.id}`)}>Abrir no Estúdio<Icon name="leave" /></button>
        <small>{agent ? "Para ele trabalhar, coloque-o na equipe do projeto e em uma etapa do fluxo." : "Para usar, marque esta skill em um agente. Se já estava marcada, não precisa fazer nada."}</small></>
        : <button className="primary fit" disabled={busy} onClick={() => void act(() => api(`store/${item.id}/install`, {}), `${item.title}: ${agent ? "instalado" : "instalada"}.`)}>Instalar</button>}
      {agent ? <section><h3>O que pode fazer</h3><ul className="bullets">{item.body.permissions.write === "allow" ? <li>Lê o projeto e escreve na cópia de trabalho.</li> : <li>Só lê o projeto. Não altera arquivos.</li>}<li>Não usa a internet para pesquisar.</li><li>Você pode mudar tudo isso depois, no Estúdio.</li></ul></section>
        : <section><h3>O que pode fazer</h3><p className="muted">É só texto. Ler, escrever e usar a internet dependem do agente que segue a skill.</p></section>}
      {extra.length > 0 && <section><h3>Vem junto</h3>{extra.map(s => <button key={s.id} className="link" onClick={() => go(`loja/${s.id}`)}>Skill {s.title}{!mine && !missing.includes(s) ? " (você já tem)" : ""}</button>)}</section>}
      {item.kind === "skill" && <section><h3>Em quais agentes faz sentido</h3><p className="row">{item.suits.map(name => <Badge key={name}>{name}</Badge>)}</p></section>}
    </div></div>;
}
