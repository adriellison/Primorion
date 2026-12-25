import { useEffect, useRef, useState } from "react";
import { PART_KINDS, projectParts, slugify } from "../../catalog/parts.ts";
import { api, type Advice, type PartKind, type Project } from "./api.ts";
import { Area, Dialog, Input, Select, useApp } from "./ui.tsx";

type Place = Advice["opcao"];
const PLACES: Record<Place, readonly [string, string]> = {
  junto: ["Junto do projeto", "O código entra nas pastas que já existem."],
  separado: ["Separado, front e back juntos", "Uma pasta nova com os dois."],
  "front-e-back": ["Tudo separado", "Uma pasta nova para o front e outra para o back."],
  misto: ["Misto", "Você escolhe o lugar de cada um."],
};
const NEW = "nova";
const NONE = "nenhum";

export function ModuleForm({ project, onClose, onCreated }: { project: Project; onClose: () => void; onCreated: (id: string) => void }) {
  const { state, act, busy } = useApp();
  const parts = projectParts(project);
  const holder = (kind: "front" | "back") => (parts.find(p => p.kind === kind) ?? parts.find(p => p.kind === "completo") ?? parts[0]!).id;
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [place, setPlace] = useState<Place>("junto");
  const [front, setFront] = useState<string>(holder("front"));
  const [back, setBack] = useState<string>(holder("back"));
  const [paths, setPaths] = useState<Partial<Record<PartKind, string>>>({});
  const [checks, setChecks] = useState<Partial<Record<PartKind, string>>>({});
  const [advice, setAdvice] = useState<Advice | string | null>(null);
  const [asking, setAsking] = useState(false);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const separator = project.rootPath!.includes("\\") ? "\\" : "/";
  const parent = project.rootPath!.slice(0, project.rootPath!.lastIndexOf(separator));
  const suggested = (kind: PartKind) => `${parent}${separator}${slugify(`${project.name} ${name || "modulo"}`)}${kind === "completo" ? "" : `-${kind}`}`;
  const pathOf = (kind: PartKind) => paths[kind] ?? suggested(kind);

  const sides = place === "separado" ? [["completo", NEW]] as const : place === "front-e-back" ? [["front", NEW], ["back", NEW]] as const : [["front", front], ["back", back]] as const;
  const used = sides.filter(([, where]) => where !== NONE);
  const fresh = used.filter(([, where]) => where === NEW).map(([kind]) => kind);
  const choosePlace = (next: Place) => {
    setPlace(next);
    if (next === "junto") { setFront(holder("front")); setBack(holder("back")); }
    if (next === "misto") { setFront(holder("front")); setBack(NEW); }
  };
  const ask = async () => {
    abort.current = new AbortController();
    setAsking(true); setAdvice(null);
    try {
      const result = await api<Advice>(`projects/${project.id}/modules/advice`, { name, description }, abort.current.signal);
      setAdvice(result); choosePlace(result.opcao);
    } catch (e) { setAdvice(e instanceof Error ? e.message : "Não foi possível analisar."); } finally { setAsking(false); }
  };
  const save = async () => {
    let created: { id: string } | undefined;
    const targets = used.map(([kind, where]) => where === NEW ? { kind, path: pathOf(kind), checks: (checks[kind] ?? "").split("\n").map(c => c.trim()).filter(Boolean) } : { kind, partId: where });
    if (await act(async () => { created = await api(`projects/${project.id}/modules`, { name, description, targets }); }, "Módulo criado.")) onCreated(created!.id);
  };
  const existing = parts.map(p => [p.id, p.name] as const);
  const side = (label: string, value: string, set: (v: string) => void) =>
    <Select label={label} value={value} onChange={set} options={[...existing, ...(place === "misto" ? [[NEW, "Pasta nova"] as const] : []), [NONE, "Não tem"]]} />;

  return <Dialog title="Novo módulo" onClose={onClose}><form className="stack" onSubmit={e => { e.preventDefault(); void save(); }}>
    <Input label="Nome" value={name} onChange={setName} max={60} />
    <Area label="O que ele faz" value={description} onChange={setDescription} max={3000} rows={3} />
    {project.allowAgents && state.real.ready && <div className="stack">
      <div className="row"><button type="button" className="secondary" disabled={asking || !name.trim() || !description.trim()} onClick={() => void ask()}>{asking ? "Lendo o projeto…" : "Pedir recomendação à IA"}</button>
        {asking ? <button type="button" className="ghost" onClick={() => abort.current?.abort()}>Interromper</button> : <small className="muted">Opcional. Lê o projeto, não altera nada e usa a sua cota.</small>}</div>
      {typeof advice === "string" ? <p className="notice warn">{advice}</p> : advice && <div className="notice info"><p><b>Recomendação: {PLACES[advice.opcao][0]}.</b> {advice.motivo}</p>
        {!!advice.riscos.length && <ul>{advice.riscos.map(r => <li key={r}>{r}</li>)}</ul>}</div>}</div>}
    <fieldset className="places"><legend>Onde o código fica</legend>{(Object.keys(PLACES) as Place[]).map(p => <label key={p} className={place === p ? "on" : ""}><input type="radio" name="place" checked={place === p} onChange={() => choosePlace(p)} /><span><b>{PLACES[p][0]}</b><small>{PLACES[p][1]}</small></span></label>)}</fieldset>
    {(place === "junto" || place === "misto") && <div className="form2">{side("Front", front, setFront)}{side("Back", back, setBack)}</div>}
    {fresh.map(kind => <div key={kind} className="stack">
      <Input label={kind === "completo" ? "Pasta nova" : `Pasta nova do ${kind}`} hint="Criada ao salvar. A pasta acima dela precisa existir." value={pathOf(kind)} onChange={v => setPaths({ ...paths, [kind]: v })} max={500} />
      <Area label={kind === "completo" ? "Verificações da pasta nova" : `Verificações do ${kind}`} hint="Um comando por linha. Sem comando, só documentos são aceitos." value={checks[kind] ?? ""} onChange={v => setChecks({ ...checks, [kind]: v })} rows={2} placeholder={kind === "front" ? "npm ci\nnpm test" : "dotnet build\ndotnet test"} /></div>)}
    <p className="notice info">O módulo continua ligado a {project.name}. O agente lê todas as pastas do projeto para seguir o padrão, mas só altera as escolhidas aqui{used.length ? `: ${[...new Set(used.map(([kind, where]) => where === NEW ? pathOf(kind).split(/[\\/]/).pop() : parts.find(p => p.id === where)?.name))].join(", ")}` : ""}.</p>
    <footer className="row end"><button type="button" className="ghost" onClick={onClose}>Voltar</button><button className="primary" disabled={busy || asking || !name.trim() || !description.trim() || !used.length}>Criar módulo</button></footer>
  </form></Dialog>;
}
