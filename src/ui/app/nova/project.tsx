import { useEffect, useState } from "react";
import { MAIN_PART, PART_KINDS, projectParts } from "../../../catalog/parts.ts";
import { api, type Project, type ProjectContext, type RepositoryState } from "../api.ts";
import { ModuleForm } from "../modules.tsx";
import { OPEN, ProjectForm } from "../projects.tsx";
import { NewRun } from "../runs.tsx";
import { Badge, Card, clockTime, dateTime, Dialog, Empty, isLive, Markdown, PROVIDER, StateBadge, useApp } from "../ui.tsx";
import { ago, doing, Mark, waitOf } from "./common.tsx";
import { Icon } from "./icons.tsx";
import { RunTable } from "./runs.tsx";

const TABS = [["resumo", "Resumo"], ["execucoes", "Execuções"], ["documentos", "Documentos"], ["configurar", "Configurar"]] as const;
type Tab = (typeof TABS)[number][0];
export function ProjectPage({ project }: { project: Project }) {
  const { state, go, act, busy } = useApp();
  const [tab, setTab] = useState<Tab>("resumo"), [doc, setDoc] = useState(0), [text, setText] = useState(""), [error, setError] = useState("");
  const [context, setContext] = useState<ProjectContext | null>(null), [repository, setRepository] = useState<RepositoryState | null>(null);
  const [dialog, setDialog] = useState<"edit" | "run" | "module" | "archive" | null>(null), [moduleId, setModuleId] = useState<string | null>(null);
  const load = () => { setError(""); api<ProjectContext>(`projects/${project.id}/context`).then(setContext, e => setError(e.message)); api<RepositoryState>(`projects/${project.id}/repository`).then(setRepository, () => setRepository(null)); };
  useEffect(load, [project.id, project.updatedAt]);
  const runs = state.runs.filter(r => r.projectId === project.id), waiting = runs.filter(waitOf), working = runs.filter(r => isLive(r) && !waitOf(r)), last = runs[0];
  const modules = state.modules.filter(m => m.projectId === project.id), parts = projectParts(project), team = state.agents.filter(a => project.team.includes(a.id));
  const docs = context?.documents ?? [], open = docs[doc], said = text.trim(), flow = state.workflows.find(w => w.id === project.workflowId);
  const incidents = state.incidents.filter(i => i.projectId === project.id && i.state !== "resolved");
  const archive = (archived: boolean) => { setDialog(null); void act(() => api(`projects/${project.id}/archive`, { archived }), archived ? "Projeto arquivado. A pasta não foi alterada." : "Projeto reativado."); };
  const ask = () => { if (said && !project.archived) { setModuleId(null); setDialog("run"); } };
  return <div className="project-page">
    <header className="run-head"><Mark project={project} size="mid" /><div className="grow"><h1>{project.name}</h1><p className="muted">{project.description || "Sem descrição."}</p></div>{project.archived && <Badge>Arquivado</Badge>}</header>
    <div className="tabs" role="tablist" aria-label="Partes do projeto">{TABS.map(([key, label]) => <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>{label}{key === "execucoes" && runs.length > 0 ? ` · ${runs.length}` : ""}</button>)}</div>
    {project.allowAgents && repository?.folder && <p className="notice info">Esta pasta não usa Git, e não precisa. Os agentes trabalham em uma cópia, e o resultado só entra aqui quando você clicar em “Aplicar na pasta”.</p>}
    {project.allowAgents && repository && !repository.folder && repository.status !== "ready" && <p className="notice warn row">{repository.status === "inside-another" ? "Esta pasta fica dentro de outro repositório Git. Para usar agentes, escolha uma pasta separada." : <>Para usar agentes, a pasta precisa de um repositório Git com um commit inicial. <button className="secondary" disabled={busy} onClick={() => void act(async () => setRepository(await api<RepositoryState>(`projects/${project.id}/repository`, {})), "Repositório criado com os arquivos atuais.")}>Criar repositório</button></>}</p>}
    {project.allowAgents && repository?.dirty && repository.status === "ready" && <p className="notice info">Há mudanças sem commit nesta pasta. Os agentes partem do último commit e não veem essas mudanças.</p>}
    {project.allowAgents && repository?.parts?.filter(r => !r.folder && (r.status !== "ready" || r.dirty)).map(r => <p key={r.id} className={`notice ${r.status === "ready" ? "info" : "warn"}`}><b>{parts.find(p => p.id === r.id)?.name}:</b> {r.status === "unavailable" ? "a pasta não está acessível." : r.status !== "ready" ? "o repositório ainda não tem um commit inicial." : "há mudanças sem commit, que os agentes não veem."}</p>)}
    {tab === "resumo" && <div className="project-grid"><div className="stack">
      {waiting.length > 0 && <section className="block"><h2>Esperando você neste projeto <span className="count">{waiting.length}</span></h2><div className="card rows">{waiting.slice(0, 4).map(run => <article key={run.id} className="item"><div className="grow"><b>{run.title}</b><small>{waitOf(run)![0]} · {run.id}</small></div><button className="secondary" aria-label={`${waitOf(run)![1]}: ${run.title}`} onClick={() => go(`execucoes/${run.id}`)}>{waitOf(run)![1]}<Icon name="leave" /></button></article>)}</div></section>}
      {working.length > 0 && <section className="block"><h2>Agora rodando</h2><div className="card rows">{working.map(run => <article key={run.id} className="item"><i className="pulse" aria-hidden="true" /><div className="grow"><b>{run.title}</b><small>{doing(run)}</small></div><button className="secondary" aria-label={`Acompanhar: ${run.title}`} onClick={() => go(`execucoes/${run.id}`)}>Acompanhar<Icon name="leave" /></button></article>)}</div></section>}
      <section className="card hero"><h2>O que vamos fazer em {project.name}?</h2>{project.archived ? <p className="muted">Este projeto está arquivado. Reative em Configurar para trabalhar nele.</p>
        : <form className="ask" onSubmit={e => { e.preventDefault(); ask(); }}><textarea aria-label="O que você quer fazer" rows={1} maxLength={4000} value={text} placeholder="Ex.: criar a tela de cadastro de produtos" onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); ask(); } }} /><button className="primary" disabled={!said}>Conferir o pedido</button></form>}</section>
      {!waiting.length && !working.length && <p className="muted">Nada espera você neste projeto.</p>}
      {incidents.length > 0 && <p className="notice warn row"><span>{incidents.length === 1 ? "1 erro aberto" : `${incidents.length} erros abertos`}: {incidents[0]!.title}</span><button className="link" onClick={() => go(`erros/${incidents[0]!.id}`)}>Ver</button></p>}
    </div><div className="stack">
      {project.rootPath && <Card title="Abrir em"><div className="open-in">{OPEN.map(([target, label, does]) => <span key={target}><button className="secondary" disabled={busy} onClick={() => void act(() => api(`projects/${project.id}/open`, { in: target }), `Abrindo: ${label}.`)}>{label}</button><i className="hint" tabIndex={0} role="note" aria-label={does} data-tip={does}>?</i></span>)}</div></Card>}
      <Card title="Última execução">{last ? <button className="last" onClick={() => go(`execucoes/${last.id}`)}><span><b>{last.title}</b><small>{waitOf(last)?.[0] ?? (isLive(last) ? doing(last) : ago(state, last.finishedAt ?? last.createdAt))}</small></span>{!waitOf(last) && !isLive(last) && <StateBadge of={last.state} />}<Icon name="leave" /></button> : <p className="muted">Nenhuma ainda.</p>}</Card>
    </div></div>}
    {tab === "execucoes" && <RunTable projectId={project.id} />}
    {tab === "documentos" && (error ? <p className="notice bad">{error}</p> : !context ? <p className="muted">Lendo a pasta…</p> : context.status !== "loaded" ? <Card><Empty title={context.detail}><button className="link" onClick={() => setDialog("edit")}>Vincular pasta</button></Empty></Card>
      : <div className="docs"><nav className="card" aria-label="Documentos">{docs.map((d, i) => <button key={d.name} aria-current={doc === i} onClick={() => setDoc(i)}>{d.name}{d.status !== "loaded" && <small>não há</small>}</button>)}</nav>
        <Card title={open?.name ?? "Documentos"} action={<span className="row">{open?.modifiedAt && <small className="muted">Alterado em {dateTime(open.modifiedAt)} · lido às {clockTime(context.loadedAt)}</small>}<button className="link" onClick={load}>Reler</button></span>}>{open?.status === "loaded" ? <div className="reading"><Markdown text={open.text} /></div> : <Empty title={open?.status === "refused" ? `${open.name} não foi lido: é um atalho ou passa de 256 KB.` : `Este projeto não tem ${open?.name ?? "documentos"}.`} />}</Card></div>)}
    {tab === "configurar" && <div className="halves"><div>
      <Card title="Projeto" action={<button className="secondary" onClick={() => setDialog("edit")}>Editar</button>}><dl className="facts"><dt>Pasta</dt><dd className="path">{project.rootPath ?? "Sem pasta vinculada"}</dd><dt>Agentes</dt><dd>{project.allowAgents ? "Podem trabalhar, em uma cópia" : "Não podem trabalhar neste projeto"}</dd><dt>Fluxo</dt><dd>{flow ? <button className="link" onClick={() => go(`workflows/${flow.id}`)}>{flow.body.name}</button> : "Nenhum"}</dd><dt>Testes</dt><dd>{project.checks.length ? project.checks.map(c => <code key={c}>{c}</code>) : "Nenhum comando cadastrado"}</dd></dl></Card>
      {parts.length > 1 && <Card title="Pastas"><ul className="plain">{parts.map(p => <li key={p.id}><div><b>{p.name}{p.id === MAIN_PART ? " (principal)" : ""}</b><small>{PART_KINDS[p.kind]} · {p.path}</small></div></li>)}</ul></Card>}
      {!!context?.repositories.length && <Card title="Repositórios"><ul className="plain repos">{context.repositories.map(r => <li key={r.name}><b>{r.name}</b><small>{r.branch}</small></li>)}</ul></Card>}
      <Card title={project.archived ? "Reativar" : "Arquivar"}><p className="muted">{project.archived ? "Ele volta para a lista e pode trabalhar de novo." : "Ele sai da lista e não pode ser executado. Nada é apagado."}</p><button className="secondary fit" disabled={busy} onClick={() => project.archived ? archive(false) : setDialog("archive")}>{project.archived ? "Reativar projeto" : "Arquivar projeto"}</button></Card>
    </div><div>
      <Card title="Equipe">{team.length ? <ul className="plain">{team.map(a => <li key={a.id}><div className="grow"><b>{a.body.name}</b><small>{a.body.role}</small></div><small>{PROVIDER[a.body.bindings[0]!.provider]}</small></li>)}</ul> : <p className="muted">Nenhum agente. Clique em Editar para montar a equipe.</p>}</Card>
      <Card title="Módulos" action={<button className="link" disabled={project.archived || !project.rootPath} onClick={() => setDialog("module")}>Novo módulo</button>}>{modules.length ? <ul className="plain">{modules.map(m => <li key={m.id}><div><b>{m.name}</b><small>{m.targets.map(t => `${PART_KINDS[t.kind]} em ${parts.find(p => p.id === t.partId)?.name ?? "pasta removida"}`).join(" · ")}</small><span className="row"><button className="link" onClick={() => { setModuleId(m.id); setText(""); setDialog("run"); }}>Executar</button><button className="link" disabled={busy} onClick={() => void act(() => api(`modules/${m.id}/remove`, {}), "Módulo removido da lista. As pastas continuam no lugar.")}>Remover</button></span></div></li>)}</ul> : <p className="muted">Uma parte nova do projeto, com o lugar do código definido.</p>}</Card>
    </div></div>}
    {dialog === "edit" && <ProjectForm project={project} onClose={() => setDialog(null)} />}
    {dialog === "archive" && <Dialog title={`Arquivar ${project.name}?`} onClose={() => setDialog(null)}><div className="stack"><p>Ele sai da lista e não pode ser executado. A pasta e o histórico continuam, e você pode reativar quando quiser.</p><footer className="row end"><button className="ghost" onClick={() => setDialog(null)}>Voltar</button><button className="primary" disabled={busy} onClick={() => archive(true)}>Arquivar</button></footer></div></Dialog>}
    {dialog === "run" && <NewRun projectId={project.id} moduleId={moduleId} {...(!moduleId && said ? { seed: { title: said.split("\n")[0]!.slice(0, 80), objective: said, criteria: "" } } : {})} onClose={() => setDialog(null)} />}
    {dialog === "module" && <ModuleForm project={project} onClose={() => setDialog(null)} onCreated={id => { setModuleId(id); setText(""); setDialog("run"); }} />}
  </div>;
}
