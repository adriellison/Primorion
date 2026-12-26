import { useState } from "react";
import { isLive, projectName, useApp } from "../ui.tsx";
import { api, type RunSummary } from "../api.ts";
import { NewRun } from "../runs.tsx";
import { ago, doing, Mark, situation, waitOf } from "./common.tsx";
import { Icon } from "./icons.tsx";

export function Home() {
  const { state, go, act } = useApp();
  const projects = state.projects.filter(p => !p.archived);
  const [text, setText] = useState("");
  const [projectId, setProject] = useState(() => state.runs.find(r => projects.some(p => p.id === r.projectId))?.projectId ?? projects[0]?.id ?? "");
  const [creating, setCreating] = useState(false);
  const waiting = state.runs.filter(waitOf).sort((a, b) => Number(a.waits === "start") - Number(b.waits === "start")), working = state.runs.filter(r => isLive(r) && !waitOf(r));
  const owner = (run: RunSummary) => state.projects.find(p => p.id === run.projectId) ?? { id: run.projectId, name: projectName(state.projects, run.projectId) };
  const said = text.trim(), title = said.split("\n")[0]!.slice(0, 80);
  const remind = state.settings.setup === "depois" && !state.real.ready && <div className="remind" role="status"><Icon name="alert" /><div className="grow"><b>Falta ativar uma IA</b><small>Você pode olhar tudo e simular. Para trabalhar nos projetos, ative uma.</small></div><button className="primary" onClick={() => go("comecar/ia")}>Continuar a configuração</button><button className="icon" aria-label="Fechar o lembrete" onClick={() => void act(() => api("settings", { setup: "feita" }))}>✕</button></div>;
  if (!projects.length) return <>{remind}<div className="home"><h1>Vamos começar?</h1><p className="lead">Escolha a pasta de um software seu. O Primorion lê a apresentação do projeto e monta uma equipe de agentes. Nada na pasta muda sem você aprovar.</p>
    <button className="primary" onClick={() => go("projetos/novo")}>Cadastrar o primeiro projeto</button></div></>;
  const recent = projects.map(p => ({ p, s: situation(state, p.id), at: Math.max(0, ...state.runs.filter(r => r.projectId === p.id).map(r => r.finishedAt ?? r.startedAt ?? r.createdAt)) })).sort((a, b) => b.at - a.at).slice(0, 4);
  const line = (run: RunSummary, text: string, button: string, going = false) => <article key={run.id} className="item">{going ? <i className="pulse" aria-hidden="true" /> : <Mark project={owner(run)} />}<div className="grow"><b>{owner(run).name} · {run.title}</b><small>{text}</small></div>
    <button className="secondary" onClick={() => go(`execucoes/${run.id}`)} aria-label={`${button}: ${run.title}`}>{button}<Icon name="leave" /></button></article>;
  return <>{remind}<div className="start">
    <section className="card hero"><h1>O que vamos fazer hoje?</h1>
    <form className="ask" onSubmit={e => { e.preventDefault(); if (said) setCreating(true); }}>
      <select aria-label="Projeto" value={projectId} onChange={e => setProject(e.target.value)}>{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
      <textarea aria-label="O que você quer fazer" value={text} maxLength={4000} rows={1} placeholder="Ex.: criar a tela de cadastro de produtos" onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (said) setCreating(true); } }} />
      <button className="primary" disabled={!said}>Conferir o pedido</button>
    </form></section>
    <div className="halves"><div>
      <section><h2>Precisa de você {waiting.length > 0 && <span className="count">{waiting.length}</span>}</h2>
        {waiting.length ? <div className="card rows">{waiting.slice(0, 3).map(run => line(run, `${waitOf(run)![0]} · ${run.id}`, waitOf(run)![1]))}</div> : <p className="card quiet">Tudo em dia. Nada espera você.</p>}
        {waiting.length > 3 && <button className="link" onClick={() => go("execucoes")}>Ver os {waiting.length}</button>}</section>
      {working.length > 0 && <section><h2>Agora rodando</h2><div className="card rows">{working.slice(0, 3).map(run => line(run, `${doing(run)}${run.startedAt ? ` · ${ago(state, run.startedAt)}` : ""}`, "Acompanhar", true))}</div></section>}
    </div>
      <section><h2>Projetos recentes<button className="link more" onClick={() => go("projetos")}>Ver todos</button></h2><div className="pair-grid">{recent.map(({ p, s, at }) => <button key={p.id} className="mini" onClick={() => go(`projetos/${p.id}`)}><Mark project={p} /><span><b>{p.name}</b><small className={`t-${s.tone}`}>{s.text}</small>{at > 0 && <small>{ago(state, at)}</small>}</span></button>)}</div></section></div>
    </div>{creating && <NewRun projectId={projectId} seed={{ title, objective: said, criteria: "" }} onClose={() => setCreating(false)} />}
  </>;
}
