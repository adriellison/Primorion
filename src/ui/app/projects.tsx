import { useEffect, useState } from "react";
import { api, type Folder, type PartKind, type Project, type ProjectContext, type RepositoryState, type RunDetail } from "./api.ts";
import { Area, Avatar, Badge, Card, Checks, clockTime, dateTime, Dialog, duration, Empty, Head, Input, isLive, Markdown, PROVIDER, Select, StateBadge, Tests, useApp } from "./ui.tsx";
import { MAIN_PART, PART_KINDS, projectParts } from "../../catalog/parts.ts";
import { ModuleForm } from "./modules.tsx";
import { NewRun, Steps } from "./runs.tsx";

export const OPEN = [
  ["workspace", "Workspace do VS Code", "Abre todas as pastas do projeto juntas. Usa o workspace que já existe na pasta do projeto ou cria um."], ["editor", "VS Code", "Abre uma janela nova do VS Code na pasta do projeto."],
  ["terminal", "Terminal", "Abre o terminal já na pasta do projeto."], ["folder", "Pasta", "Abre a pasta do projeto no explorador de arquivos."],
] as const;
export function Projects({ id }: { id?: string }) {
  const { state, go } = useApp();
  const [archived, setArchived] = useState(false);
  const project = state.projects.find(p => p.id === id);
  if (project) return <ProjectPage project={project} />;
  const shown = state.projects.filter(p => p.archived === archived);
  return <>
    <Head title="Projetos" sub="Cada projeto tem pasta, equipe e fluxo próprios. O Primorion só lê a pasta.">
      <button className="secondary" onClick={() => setArchived(!archived)}>{archived ? "Ver ativos" : "Ver arquivados"}</button>
      <button className="primary" onClick={() => go("projetos/novo")}>+ Novo projeto</button></Head>
    {id && id !== "novo" && <p className="notice bad">Este projeto não existe mais.</p>}
    <div className="grid cards">{shown.map(p => {
      const run = state.runs.find(r => r.projectId === p.id);
      return <button key={p.id} className="card tile" onClick={() => go(`projetos/${p.id}`)}><span className="who"><Avatar name={p.name} /><span><b>{p.name}</b><small>{p.rootPath ?? "Sem pasta vinculada"}</small></span></span>
        <p>{p.description || "Sem descrição."}</p><span className="row">{run ? <><StateBadge of={run.state} /><small>{run.id}</small></> : <Badge>Sem execução</Badge>}</span></button>;
    })}</div>
    {!shown.length && <Card><Empty title={archived ? "Nenhum projeto arquivado" : "Nenhum projeto cadastrado"}>{!archived && "Escolha a pasta de um projeto para ler o README e montar a equipe."}</Empty></Card>}
    {id === "novo" && <ProjectForm onClose={() => go("projetos")} />}
  </>;
}

type DraftPart = Readonly<{ id: string; name: string; kind: PartKind; path: string; checks: string }>;
const KINDS = Object.entries(PART_KINDS) as [PartKind, string][];
const lines = (value: string) => value.split("\n").map(c => c.trim()).filter(Boolean);

export function ProjectForm({ project, onClose }: { project?: Project; onClose: () => void }) {
  const { state, act, busy, go } = useApp();
  const [name, setName] = useState(project?.name ?? "");
  const [description, setDescription] = useState(project?.description ?? "");
  const [rootPath, setRootPath] = useState(project?.rootPath ?? "");
  const [workflowId, setWorkflow] = useState(project?.workflowId ?? state.workflows[0]!.id);
  const [team, setTeam] = useState<readonly string[]>(project?.team ?? state.agents.map(a => a.id));
  const [allowAgents, setAllow] = useState(project?.allowAgents ?? false);
  const [checks, setChecks] = useState(project?.checks.join("\n") ?? "");
  const [mainKind, setMainKind] = useState<PartKind>(project?.mainKind ?? "completo");
  const [parts, setParts] = useState<readonly DraftPart[]>(project?.parts.map(p => ({ ...p, checks: p.checks.join("\n") })) ?? []);
  const [picking, setPicking] = useState<"main" | number | null>(null);
  const change = (i: number, patch: Partial<DraftPart>) => setParts(parts.map((p, n) => n === i ? { ...p, ...patch } : p));
  const save = async () => {
    let saved: Project | undefined;
    if (await act(async () => { saved = await api<Project>(project ? `projects/${project.id}` : "projects", { name, description, rootPath, workflowId, team, allowAgents: allowAgents && !!rootPath, checks: lines(checks), mainKind, parts: parts.map(p => ({ ...p, checks: lines(p.checks) })) }); }, "Projeto salvo.")) {
      onClose(); go(`projetos/${saved!.id}`);
    }
  };
  if (picking !== null) return <FolderPicker start={(picking === "main" ? rootPath : parts[picking]!.path) || state.settings.projectsRoot || ""} onClose={() => setPicking(null)} onPick={path => {
    const last = path.split(/[\\/]/).filter(Boolean).pop() ?? "";
    if (picking === "main") { setRootPath(path); if (!name) setName(last); } else change(picking, { path, name: parts[picking]!.name || last });
    setPicking(null);
  }} />;
  return <Dialog title={project ? "Configurar projeto" : "Novo projeto"} onClose={onClose}><form className="stack" onSubmit={e => { e.preventDefault(); void save(); }}>
    <div className="with-action"><Input label="Pasta do projeto" hint="Opcional. O Primorion lê README.md, AGENTS.md e CLAUDE.md." value={rootPath} onChange={setRootPath} max={500} placeholder="C:\Repos\..." />
      <button type="button" className="secondary" onClick={() => setPicking("main")}>Procurar</button></div>
    {(!!parts.length || mainKind !== "completo") && <Select label="O que há nesta pasta" value={mainKind} onChange={setMainKind} options={KINDS} />}
    <Input label="Nome" value={name} onChange={setName} max={120} />
    <Area label="Descrição" value={description} onChange={setDescription} max={1500} rows={2} />
    <Select label="Fluxo" value={workflowId} onChange={setWorkflow} options={state.workflows.map(w => [w.id, `${w.body.name} v${w.version}`] as const)} />
    <Checks label="Equipe" value={team} onChange={setTeam} options={state.agents.map(a => [a.id, a.body.name] as const)} empty="Nenhum agente." />
    <label className="check"><input type="checkbox" checked={allowAgents && !!rootPath} disabled={!rootPath} onChange={e => setAllow(e.target.checked)} />Permitir que agentes trabalhem neste projeto</label>
    {allowAgents && !!rootPath && <p className="notice info">Funciona com ou sem Git. Os agentes trabalham em uma cópia separada, e os arquivos desta pasta não mudam durante a execução.</p>}
    <Area label="Verificações (um comando por linha)" hint="Rodam no seu computador, com o seu acesso, só depois que você autorizar em cada execução." value={checks} onChange={setChecks} rows={3} placeholder={"dotnet build\ndotnet test"} />
    {parts.map((p, i) => <fieldset key={p.id || i} className="stack part"><legend>Outra pasta · {p.name || i + 1}</legend>
      <div className="with-action"><Input label="Pasta" value={p.path} onChange={path => change(i, { path })} max={500} placeholder="C:\Repos\..." /><button type="button" className="secondary" onClick={() => setPicking(i)}>Procurar</button></div>
      <div className="form2"><Input label="Nome da pasta" value={p.name} onChange={n => change(i, { name: n })} max={60} /><Select label="O que há nela" value={p.kind} onChange={kind => change(i, { kind })} options={KINDS} /></div>
      <Area label="Verificações desta pasta" value={p.checks} onChange={c => change(i, { checks: c })} rows={2} />
      <button type="button" className="link" onClick={() => setParts(parts.filter((_, n) => n !== i))}>Desvincular pasta</button></fieldset>)}
    <button type="button" className="secondary" disabled={!rootPath || parts.length >= 12} onClick={() => setParts([...parts, { id: "", name: "", kind: parts.some(p => p.kind === "back") ? "front" : "back", path: "", checks: "" }])}>+ Vincular outra pasta</button>
    <footer className="row end"><button type="button" className="ghost" onClick={onClose}>Voltar</button><button className="primary" disabled={busy || !name.trim() || parts.some(p => !p.path.trim() || !p.name.trim())}>Salvar projeto</button></footer>
  </form></Dialog>;
}

export function FolderPicker({ start, onClose, onPick }: { start: string; onClose: () => void; onPick: (path: string) => void }) {
  const [path, setPath] = useState(start);
  const [folder, setFolder] = useState<Folder | null>(null);
  const [error, setError] = useState("");
  const open = (target: string) => {
    setError("");
    api<Folder>("folders", { path: target }).then(f => { setFolder(f); setPath(f.path); }, e => setError(e.message));
  };
  // The window belongs to the computer, so the answer only comes when the person closes it.
  const [waiting, setWaiting] = useState(false);
  const native = () => { setError(""); setWaiting(true); api<{ path: string | null }>("folders/choose", { path }).then(r => { setWaiting(false); if (r.path) onPick(r.path); }, e => { setWaiting(false); setError(e.message); }); };
  useEffect(() => { if (start) open(start); }, []);
  return <Dialog title="Escolher pasta" onClose={onClose}><div className="stack">
    <div className="row"><button type="button" className="secondary" disabled={waiting} onClick={native}>{waiting ? "Escolha na janela que abriu…" : "Abrir a janela do computador"}</button><small className="muted">Ou escolha aqui mesmo:</small></div>
    <form className="with-action" onSubmit={e => { e.preventDefault(); open(path); }}><Input label="Caminho" value={path} onChange={setPath} max={500} placeholder="C:\Repos" /><button className="secondary">Abrir</button></form>
    {error && <p className="notice bad" role="alert">{error}</p>}
    {folder && <div className="folders"><button type="button" onClick={() => open(folder.parent)}>↑ Pasta acima</button>
      {folder.folders.map(f => <button type="button" key={f.path} onClick={() => open(f.path)}>▸ {f.name}</button>)}{!folder.folders.length && <small>Sem subpastas.</small>}</div>}
    <footer className="row end"><button type="button" className="ghost" onClick={onClose}>Voltar</button><button type="button" className="primary" disabled={!folder || folder.path !== path} onClick={() => onPick(folder!.path)}>Usar esta pasta</button></footer>
  </div></Dialog>;
}

function ProjectPage({ project }: { project: Project }) {
  const { state, go, act, busy } = useApp();
  const [context, setContext] = useState<ProjectContext | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState(0);
  const [dialog, setDialog] = useState<"edit" | "run" | "module" | "archive" | null>(null);
  const [moduleId, setModuleId] = useState<string | null>(null);
  const modules = state.modules.filter(m => m.projectId === project.id);
  const parts = projectParts(project);
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [repository, setRepository] = useState<RepositoryState | null>(null);
  const runs = state.runs.filter(r => r.projectId === project.id);
  const run = runs[0];
  const load = () => { setError(""); api<ProjectContext>(`projects/${project.id}/context`).then(setContext, e => setError(e.message)); api<RepositoryState>(`projects/${project.id}/repository`).then(setRepository, () => setRepository(null)); };
  useEffect(load, [project.id, project.updatedAt]);
  useEffect(() => { setDetail(null); if (run) api<RunDetail>(`runs/${run.id}`).then(setDetail, () => setDetail(null)); }, [run?.id, run?.version]);
  const incidents = state.incidents.filter(i => i.projectId === project.id && i.state !== "resolved");
  const docs = context?.documents ?? [];
  const doc = docs[tab];
  return <>
    <section className="card project-top"><Avatar name={project.name} large /><div><h1>{project.name}</h1><p>{project.description || "Sem descrição."}</p>
      <small>{project.rootPath ?? "Sem pasta vinculada"}{context?.repositories.length ? ` · ${context.repositories.length} ${context.repositories.length === 1 ? "repositório" : "repositórios"}` : ""}</small></div>
      <div className="stack tight">{project.archived ? <Badge>Arquivado</Badge> : run && isLive(run) ? <StateBadge of={run.state} /> : <Badge>Sem execução ativa</Badge>}
        <div className="row"><button className="link" onClick={() => setDialog("edit")}>Configurar</button>
          <button className="link" disabled={busy} onClick={() => !project.archived ? setDialog("archive") : void act(() => api(`projects/${project.id}/archive`, { archived: !project.archived }), project.archived ? "Projeto reativado." : "Projeto arquivado. A pasta não foi alterada.")}>{project.archived ? "Reativar" : "Arquivar"}</button></div>
        {project.rootPath && <span className="row"><small className="muted">Abrir em:</small>{OPEN.map(([target, label, does]) => <button key={target} className="link" disabled={busy} title={does} onClick={() => void act(() => api(`projects/${project.id}/open`, { in: target }), `Abrindo: ${label}.`)}>{label}</button>)}</span>}
        <button className="primary" disabled={project.archived} onClick={() => { setModuleId(null); setDialog("run"); }}>Executar projeto</button></div></section>
    {project.allowAgents && repository?.folder && <p className="notice info">Esta pasta não usa Git, e não precisa. Os agentes trabalham em uma cópia. Depois que você aprovar, o resultado só entra aqui quando você clicar em “Aplicar na pasta”.</p>}
    {project.allowAgents && repository && !repository.folder && repository.status !== "ready" && <p className="notice warn row">{repository.status === "inside-another" ? "Esta pasta fica dentro de outro repositório Git. Para usar agentes, escolha uma pasta separada." : <>Para usar agentes, a pasta precisa de um repositório Git com um commit inicial.
      <button className="secondary" disabled={busy} onClick={() => void act(async () => setRepository(await api<RepositoryState>(`projects/${project.id}/repository`, {})), "Repositório criado com os arquivos atuais.")}>Criar repositório</button></>}</p>}
    {project.allowAgents && repository?.dirty && repository.status === "ready" && <p className="notice info">Há mudanças sem commit nesta pasta. Os agentes partem do último commit e não veem essas mudanças.</p>}
    {project.allowAgents && repository?.parts?.filter(r => !r.folder && (r.status !== "ready" || r.dirty)).map(r => <p key={r.id} className={`notice ${r.status === "ready" ? "info" : "warn"}`}><b>{parts.find(p => p.id === r.id)?.name}:</b> {r.status === "unavailable" ? "a pasta não está acessível." : r.status !== "ready" ? "o repositório ainda não tem um commit inicial." : "há mudanças sem commit, que os agentes não veem."}</p>)}
    <div className="grid main-side">
      <Card title={<span className="tabs" role="tablist">{(docs.length ? docs.map(d => d.name) : ["README.md"]).map((name, i) => <button key={name} role="tab" aria-selected={tab === i} onClick={() => setTab(i)}>{name}</button>)}</span>}
        action={<button className="link" onClick={load}>Reler</button>} className="doc">
        {error ? <p className="notice bad">{error}</p> : !context ? <p className="muted">Lendo a pasta…</p>
          : context.status !== "loaded" ? <Empty title={context.detail}><button className="link" onClick={() => setDialog("edit")}>Vincular pasta</button></Empty>
          : doc?.status === "loaded" ? <div className="doc-body"><Markdown text={doc.text} /></div>
          : <Empty title={doc?.status === "refused" ? `${doc.name} não foi lido: é um atalho ou passa de 256 KB.` : `Este projeto não tem ${doc?.name}.`} />}
        {context?.status === "loaded" && <small className="foot">Lido às {clockTime(context.loadedAt)}{doc?.modifiedAt ? ` · arquivo de ${dateTime(doc.modifiedAt)}` : ""}</small>}
      </Card>
      <div className="stack">
        <Card title={`Equipe · ${project.team.length}`}><ul className="plain">{state.agents.filter(a => project.team.includes(a.id)).map(a => {
          const task = runs.find(r => isLive(r) && r.agentId === a.id);
          return <li key={a.id}><i className={`dot ${task ? "info" : "ok"}`} /><div><b>{a.body.name} · {PROVIDER[a.body.bindings[0]!.provider]}</b><small>{task ? `${task.id} · ${task.nodeName}` : "Disponível"}</small></div></li>;
        })}</ul></Card>
        <Card title={`Módulos${modules.length ? ` · ${modules.length}` : ""}`} action={<button className="link" disabled={project.archived || !project.rootPath} onClick={() => setDialog("module")}>+ Novo módulo</button>}>
          {modules.length ? <ul className="plain">{modules.map(m => <li key={m.id}><div><b>{m.name}</b><small>{m.targets.map(t => `${PART_KINDS[t.kind]} em ${parts.find(p => p.id === t.partId)?.name ?? "pasta removida"}`).join(" · ")}</small>
            <span className="row"><button className="link" onClick={() => { setModuleId(m.id); setDialog("run"); }}>Executar</button><button className="link" disabled={busy} onClick={() => void act(() => api(`modules/${m.id}/remove`, {}), "Módulo removido da lista. As pastas continuam no lugar.")}>Remover</button></span></div></li>)}</ul>
            : <p className="muted">Crie uma parte nova dentro do projeto ou em pasta separada.</p>}</Card>
        {parts.length > 1 && <Card title={`Pastas · ${parts.length}`}><ul className="plain">{parts.map(p => <li key={p.id}><div><b>{p.name}{p.id === MAIN_PART ? " (principal)" : ""}</b><small>{PART_KINDS[p.kind]} · {p.path}</small></div></li>)}</ul></Card>}
        {!!context?.repositories.length && <Card title="Repositórios"><ul className="plain repos">{context.repositories.map(r => <li key={r.name}><b>{r.name}</b><small>{r.branch}</small></li>)}</ul></Card>}
      </div>
      <Card title={run ? `Última execução · ${run.id}` : "Última execução"} action={run && <button className="link" onClick={() => go(`execucoes/${run.id}`)}>Abrir</button>}>
        {run ? detail ? <><Steps detail={detail} /><p className="muted">{run.title} · {run.startedAt ? `${duration((run.finishedAt ?? state.now) - run.startedAt)} decorridos` : "não iniciada"}</p>
          <h3>Checkpoints recentes</h3><ul className="log">{detail.checkpoints.slice(0, 4).map(c => <li key={c.sequence}><time>{clockTime(c.at)}</time><b>CP-{String(c.sequence).padStart(3, "0")}</b><span>{c.label}</span></li>)}</ul></> : <p className="muted">Carregando…</p>
          : <Empty title="Nenhuma execução neste projeto" />}
      </Card>
      <Card title="Qualidade da execução">{run?.tests ? <><div className="numbers"><div><strong>{run.tests.total}</strong><small>Total</small></div><div><strong className="t-ok">{run.tests.passed}</strong><small>Passaram</small></div>
        <div><strong className="t-bad">{run.tests.failed}</strong><small>Falharam</small></div><div><strong className="t-warn">{run.tests.pending}</strong><small>Pendentes</small></div></div><Tests tests={run.tests} />{run.mode === "simulation" && <small className="muted">Resultado simulado</small>}</> : <p className="muted">Nenhum teste registrado.</p>}
        <hr />{incidents.length ? <><b className="t-bad">{incidents.length} {incidents.length === 1 ? "erro aberto" : "erros abertos"}</b><button className="link" onClick={() => go(`erros/${incidents[0]!.id}`)}>{incidents[0]!.id} · {incidents[0]!.title}</button></> : <p className="muted">Nenhum erro aberto.</p>}
      </Card>
    </div>
    {dialog === "edit" && <ProjectForm project={project} onClose={() => setDialog(null)} />}
    {dialog === "archive" && <Dialog title={`Arquivar ${project.name}?`} onClose={() => setDialog(null)}><div className="stack"><p>Ele sai da lista e não pode ser executado. Nada é apagado: a pasta e o histórico continuam, e você pode reativar em “Ver arquivados”.</p>
      <footer className="row end"><button className="ghost" onClick={() => setDialog(null)}>Voltar</button><button className="primary" disabled={busy} onClick={() => { setDialog(null); void act(() => api(`projects/${project.id}/archive`, { archived: true }), "Projeto arquivado. A pasta não foi alterada."); }}>Arquivar</button></footer></div></Dialog>}
    {dialog === "run" && <NewRun projectId={project.id} moduleId={moduleId} onClose={() => setDialog(null)} />}
    {dialog === "module" && <ModuleForm project={project} onClose={() => setDialog(null)} onCreated={id => { setModuleId(id); setDialog("run"); }} />}
  </>;
}
