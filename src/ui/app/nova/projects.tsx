import { useState } from "react";
import { ProjectForm } from "../projects.tsx";
import { Badge, dateTime, useApp } from "../ui.tsx";
import { ProjectPage } from "./project.tsx";
import { ago, Mark, situation } from "./common.tsx";
import { Icon } from "./icons.tsx";

const VIEWS = [["icons", "Ícones"], ["list", "Lista"], ["details", "Detalhes"]] as const;
type View = (typeof VIEWS)[number][0];
const COLUMNS = [["name", "Nome"], ["status", "Situação"], ["run", "Última execução"], ["folder", "Pasta"], ["date", "Data"]] as const;
type Column = (typeof COLUMNS)[number][0];
const remembered = (): View => { try { const v = localStorage.getItem("harness-ver-projetos"); return VIEWS.some(([id]) => id === v) ? v as View : "icons"; } catch { return "icons"; } };

export function Projects({ id }: { id?: string }) {
  const { state, go } = useApp();
  const [view, setView] = useState(remembered), [archived, setArchived] = useState(false), [search, setSearch] = useState("");
  const [order, setOrder] = useState<readonly [Column, 1 | -1]>(["date", -1]);
  const project = state.projects.find(p => p.id === id);
  if (project) return <ProjectPage key={project.id} project={project} />;
  const choose = (next: View) => { setView(next); try { localStorage.setItem("harness-ver-projetos", next); } catch { /* the choice holds until the page closes */ } };
  const all = state.projects.filter(p => p.archived === archived), plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const rows = all.filter(p => plain(p.name).includes(plain(search.trim()))).map(p => { const s = situation(state, p.id), last = state.runs.find(r => r.projectId === p.id); return { p, s, last, date: last ? last.finishedAt ?? last.startedAt ?? last.createdAt : 0 }; });
  const rank = { warn: 0, ok: 1, idle: 2 };
  const by: Record<Column, (a: typeof rows[number], b: typeof rows[number]) => number> = {
    name: (a, b) => a.p.name.localeCompare(b.p.name, "pt-BR"), status: (a, b) => rank[a.s.tone] - rank[b.s.tone], run: (a, b) => (a.last?.title ?? "").localeCompare(b.last?.title ?? "", "pt-BR"),
    folder: (a, b) => (a.p.rootPath ?? "").localeCompare(b.p.rootPath ?? ""), date: (a, b) => a.date - b.date,
  };
  rows.sort((a, b) => by[order[0]](a, b) * order[1] || by.name(a, b));
  return <>
    {id === "novo" && <ProjectForm onClose={() => go("projetos")} />}{id && id !== "novo" && <p className="notice bad" role="alert">Este projeto não existe mais.</p>}
    <header className="page-head"><h1>Projetos</h1><button className="primary" onClick={() => go("projetos/novo")}><Icon name="plus" />Novo projeto</button></header>
    <div className="toolbar"><label className="search"><Icon name="search" /><input aria-label="Buscar projeto" placeholder="Buscar projeto" value={search} onChange={e => setSearch(e.target.value)} /></label>
      <div className="seg" role="group" aria-label="Quais projetos">{[false, true].map(v => <button key={String(v)} aria-pressed={archived === v} onClick={() => setArchived(v)}>{v ? "Arquivados" : "Ativos"}</button>)}</div>
      {view !== "details" && <label className="order">Ordem <select value={order[0]} onChange={e => setOrder([e.target.value as Column, e.target.value === "date" ? -1 : 1])}><option value="date">Mais recentes</option><option value="name">Nome</option><option value="status">Esperando você primeiro</option>{["run", "folder"].includes(order[0]) && <option value={order[0]}>{COLUMNS.find(c => c[0] === order[0])![1]}</option>}</select></label>}
      <div className="seg right" role="group" aria-label="Forma de ver">{VIEWS.map(([key, label]) => <button key={key} aria-pressed={view === key} onClick={() => choose(key)}><Icon name={key} />{label}</button>)}</div></div>
    {!rows.length ? <div className="card empty"><strong>{search.trim() && all.length ? `Nenhum projeto com “${search.trim()}”` : archived ? "Nenhum projeto arquivado" : "Nenhum projeto cadastrado"}</strong>{search.trim() && all.length > 0 && <button className="link" onClick={() => setSearch("")}>Limpar a busca</button>}</div>
      : view === "icons" ? <div className="tiles">{rows.map(({ p, s }) => <button key={p.id} className="card project" onClick={() => go(`projetos/${p.id}`)}>{s.tone === "warn" ? <span className="wait"><i />{s.label}</span> : <span className="none" />}<Mark project={p} size="big" /><b>{p.name}</b><small>{s.text}</small></button>)}</div>
      : view === "list" ? <ul className="card lines">{rows.map(({ p, s }) => <li key={p.id}><button onClick={() => go(`projetos/${p.id}`)}><Mark project={p} /><b className="grow">{p.name}</b><small className={`t-${s.tone}`}>{s.text}</small></button></li>)}</ul>
      : <div className="card scroll"><table className="list"><thead><tr>{COLUMNS.map(([key, label]) => <th key={key} aria-sort={order[0] !== key ? "none" : order[1] === 1 ? "ascending" : "descending"}><button onClick={() => setOrder([key, order[0] === key ? (order[1] * -1) as 1 : key === "date" ? -1 : 1])}>{label}{order[0] === key && (order[1] === 1 ? " ↑" : " ↓")}</button></th>)}</tr></thead>
        <tbody>{rows.map(({ p, s, last, date }) => <tr key={p.id}><td><button className="who" onClick={() => go(`projetos/${p.id}`)}><Mark project={p} /><b>{p.name}</b></button></td><td><Badge tone={s.tone}>{s.label}</Badge>{s.tone !== "idle" && <small>{s.text}</small>}</td>
          <td>{last ? <button className="link" onClick={() => go(`execucoes/${last.id}`)}>{last.title}</button> : "Nenhuma"}</td><td className="path">{p.rootPath ?? "Sem pasta"}</td><td title={date ? dateTime(date) : undefined}>{date ? ago(state, date) : "Nunca"}</td></tr>)}</tbody></table></div>}
  </>;
}
