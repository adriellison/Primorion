import { useEffect, useState } from "react";
import { api, type Folder, type PartKind, type Project } from "./api.ts";
import { Area, Checks, Dialog, Input, Select, useApp } from "./ui.tsx";
import { PART_KINDS } from "../../catalog/parts.ts";

export const OPEN = [
  ["workspace", "Workspace do VS Code", "Abre todas as pastas do projeto juntas. Usa o workspace que já existe na pasta do projeto ou cria um."], ["editor", "VS Code", "Abre uma janela nova do VS Code na pasta do projeto."],
  ["terminal", "Terminal", "Abre o terminal já na pasta do projeto."], ["folder", "Pasta", "Abre a pasta do projeto no explorador de arquivos."],
] as const;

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
