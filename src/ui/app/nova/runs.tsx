import { useState } from "react";
import { dateTime, isLive, projectName, StateBadge, useApp } from "../ui.tsx";
import { NewRun } from "../runs.tsx";
import { ago, Mark, waitOf } from "./common.tsx";
import { Icon } from "./icons.tsx";

const SHOW = [["all", "Todas"], ["waiting", "Esperando você"], ["live", "Em andamento"], ["done", "Encerradas"]] as const;
const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
export function RunTable({ projectId }: { projectId?: string }) {
  const { state, go } = useApp();
  const [show, setShow] = useState<(typeof SHOW)[number][0]>("all"), [project, setProject] = useState(""), [search, setSearch] = useState(""), [many, setMany] = useState(30);
  const all = state.runs.filter(r => !projectId || r.projectId === projectId);
  const rows = all.filter(r => (show === "all" || (show === "waiting" ? !!waitOf(r) : show === "live" ? isLive(r) : !isLive(r))) && (!project || r.projectId === project) && plain(`${r.id} ${r.title} ${projectName(state.projects, r.projectId)}`).includes(plain(search.trim())));
  const owner = (id: string) => state.projects.find(p => p.id === id) ?? { id, name: projectName(state.projects, id) };
  if (!all.length) return <div className="card empty"><strong>Nenhuma execução ainda</strong><p>Uma execução é um pedido de trabalho, do plano à aprovação.</p></div>;
  return <>
    <div className="toolbar"><label className="search"><Icon name="search" /><input aria-label="Buscar execução" placeholder="Buscar execução" value={search} onChange={e => setSearch(e.target.value)} /></label>
      <div className="seg" role="group" aria-label="Situação">{SHOW.map(([key, label]) => <button key={key} aria-pressed={show === key} onClick={() => setShow(key)}>{label}</button>)}</div>
      {!projectId && <label className="order">Projeto <select value={project} onChange={e => setProject(e.target.value)}><option value="">Todos</option>{state.projects.filter(p => all.some(r => r.projectId === p.id)).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}</div>
    {rows.length ? <div className="card scroll runs-table"><table className="list"><thead><tr><th>Execução</th>{!projectId && <th>Projeto</th>}<th>Situação</th><th>Etapa</th><th>Quando</th></tr></thead>
      <tbody>{rows.slice(0, many).map(r => { const wait = waitOf(r), at = r.finishedAt ?? r.startedAt ?? r.createdAt; return <tr key={r.id}><td><button className="who" onClick={() => go(`execucoes/${r.id}`)}><span><b>{r.title}</b><small>{r.id}{r.mode === "simulation" ? " · simulação" : ""}</small></span></button></td>
        {!projectId && <td><span className="who"><Mark project={owner(r.projectId)} /><span>{owner(r.projectId).name}</span></span></td>}
        <td>{wait ? <span className="wait"><i />{wait[0]}</span> : <StateBadge of={r.state} />}</td><td>{isLive(r) && r.nodeName ? <>{r.nodeName}{r.step && <small>{r.step[0]} de {r.step[1]}</small>}</> : <small>Encerrada</small>}</td><td title={dateTime(at)}>{ago(state, at)}</td></tr>; })}</tbody></table>
        {rows.length > many && <button className="link fit" onClick={() => setMany(many + 30)}>Mostrar mais {Math.min(30, rows.length - many)}</button>}</div>
      : <div className="card empty"><strong>Nenhuma execução com esse filtro</strong><button className="link" onClick={() => { setSearch(""); setShow("all"); setProject(""); }}>Limpar os filtros</button></div>}
  </>;
}
export function RunList() {
  const [creating, setCreating] = useState(false);
  return <><header className="page-head"><h1>Execuções</h1><button className="primary" onClick={() => setCreating(true)}><Icon name="plus" />Nova execução</button></header><RunTable />{creating && <NewRun onClose={() => setCreating(false)} />}</>;
}
