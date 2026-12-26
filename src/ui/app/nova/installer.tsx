/** The installer of the Primorion: one window for what comes from the Loja, from a file chosen here, dropped here or opened with two clicks. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { needs, STORE, type StoreItem } from "../../../catalog/store.ts";
import type { Preview } from "../../../catalog/items.ts";
import type { ColourTheme } from "../../../catalog/themes.ts";
import { api } from "../api.ts";
import { Dialog, Input, Markdown, useApp } from "../ui.tsx";
import { ask } from "./titlebar.tsx";
import { Icon, Symbol, type IconName } from "./icons.tsx";
import { isStill } from "./still.ts";
import { isDark, Sample, useTheme } from "./themes.tsx";

export type Kind = StoreItem["kind"];
export const KIND: Readonly<Record<Kind, readonly [one: string, many: string, icon: IconName, colour: string, route: string]>> = {
  theme: ["Tema", "Temas", "palette", "k-theme", "configuracoes/aparencia"], agent: ["Agente", "Agentes", "people", "k-agent", "agentes"], skill: ["Skill", "Skills", "book", "k-skill", "skills"], workflow: ["Fluxo", "Fluxos", "flow", "k-flow", "workflows"],
};
export const Tag = ({ of }: { of: Kind }) => <span className={`kind ${KIND[of][3]}`}>{KIND[of][0]}</span>;

/** The box of the Primorion. It opens, and what is inside comes out. */
function Box({ open, icon, done }: { open: boolean; icon: IconName; done: boolean }) {
  return <div className={`box ${open ? "open" : ""} ${done ? "done" : ""}`} aria-hidden="true"><span className="box-out"><Icon name={done ? "check" : icon} /></span>
    <svg viewBox="0 0 160 140"><path className="b-in" d="M80 46l58 22-58 22-58-22z" /><path className="b-left" d="M22 68l58 22v44L22 112z" /><path className="b-right" d="M138 68L80 90v44l58-22z" /><path className="lid l1" d="M22 68l58-22-18-20-58 22z" /><path className="lid l2" d="M138 68L80 46l18-20 58 22z" /><path className="lid l3" d="M22 68l58 22-16 20-58-22z" /><path className="lid l4" d="M138 68L80 90l16 20 58-22z" /></svg></div>;
}
/** A file opened with two clicks has a window only for the installer: the rest of the Primorion stays where it was. */
export const ALONE = location.hash === "#/instalador";
const STEPS = ["Conferir", "Instalar", "Pronto"] as const;
function Window({ step, kind, done, onClose, children }: { step: 0 | 1 | 2; kind: Kind | null; done: boolean; onClose: () => void; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  useEffect(() => { const t = setTimeout(() => setOpen(true), 350); return () => clearTimeout(t); }, []);
  useEffect(() => { if (!ALONE) return; const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; addEventListener("keydown", key); return () => removeEventListener("keydown", key); }, []);
  const inside = <div className={`installer ${kind ? KIND[kind][3] : ""}`}>
    <aside className="i-face"><span className="i-brand"><Symbol /><b>Primorion</b></span><Box open={open} done={done} icon={kind ? KIND[kind][2] : "box"} /><ol>{STEPS.map((s, i) => <li key={s} aria-current={i === step ? "step" : undefined} className={i < step || done ? "past" : ""}>{s}</li>)}</ol></aside>
    <div className="i-body">{children}</div></div>;
  if (!ALONE) return <Dialog title="Instalador do Primorion" onClose={onClose} wide>{inside}</Dialog>;
  return <div className="alone nova" role="dialog" aria-label="Instalador do Primorion"><header onMouseDown={e => { if (e.button === 0 && !(e.target as Element).closest("button")) { e.preventDefault(); ask("arrastar"); } }}><b>Instalador do Primorion</b><button className="icon" aria-label="Fechar" onClick={onClose}>✕</button></header>{inside}</div>;
}
/** Each part appears as it is put in place. The work itself is short, so the parts have the time to be read. */
function useParts(parts: readonly string[], working: boolean, still: boolean) {
  const [at, setAt] = useState(0);
  useEffect(() => { if (!working) return; if (still) { setAt(parts.length); return; } const t = setInterval(() => setAt(n => Math.min(n + 1, parts.length)), Math.max(220, 900 / parts.length)); return () => clearInterval(t); }, [working]);
  return at;
}
type Source = Readonly<{ item: StoreItem }> | Readonly<{ content: string }> | Readonly<{ error: string }>;
export function Installer({ source, onClose }: { source: Source; onClose: () => void }) {
  const { state, refresh, go, busy } = useApp(), use = useTheme(), still = isStill(state.settings.motion);
  const store = "item" in source ? source.item : null;
  const [preview, setPreview] = useState<Preview | null>(null), [fault, setFault] = useState("error" in source ? source.error : ""), [reading, setReading] = useState<number | null>(null);
  const [working, setWorking] = useState(!!store), [made, setMade] = useState<Readonly<{ id: string; name: string }> | null>(null);
  const kind = store?.kind ?? preview?.kind ?? null, name = store?.title ?? preview?.name ?? "";
  const colours: ColourTheme | null = store?.kind === "theme" ? store.body : preview?.colours ?? null;
  const parts = kind ? [...(store ? needs(store).flatMap(n => [...needs(n).map(s => `Skill ${s.title}`), `${KIND[n.kind][0]} ${n.title}`]) : preview!.brings), `${KIND[kind][0]} ${name}`] : [""], at = useParts(parts, working, still), once = useRef(false);
  const run = async (work: () => Promise<Readonly<{ id: string; name?: string; body?: Readonly<{ name: string }> }>>) => { setFault(""); setWorking(true); try { const saved = await work(); setMade({ id: saved.id, name: saved.name ?? saved.body?.name ?? name }); await refresh(); } catch (e) { setFault((e as Error).message); setWorking(false); } };
  useEffect(() => {
    if (once.current) return; once.current = true;
    if (store) void run(() => api(`store/${store.id}/install`, {}));
    else if ("content" in source) api<Preview>("items/read", { content: source.content }).then(setPreview, e => setFault(e.message));
  }, []);
  const done = !!made && at >= parts.length, install = (how?: "trocar" | "manter") => void run(() => api("items/install", { content: (source as { content: string }).content, ...(how ? { how } : {}) }));
  const head = kind && <header><Tag of={kind} /><h2>{name}</h2><p className="muted">{store ? "Por Primorion" : preview!.author ? `Por ${preview!.author}` : "Sem o nome de quem fez"}</p></header>;
  if (fault && !preview) return <Window step={0} kind={kind} done={false} onClose={onClose}><header><h2>Não deu para instalar</h2></header><p className="notice bad" role="alert">{fault}</p><p className="muted">Nada foi alterado no seu Primorion.</p><footer className="row end"><button className="primary" onClick={onClose}>Fechar</button></footer></Window>;
  if (!kind) return <Window step={0} kind={null} done={false} onClose={onClose}><p className="muted" role="status">Conferindo o arquivo…</p></Window>;
  if (working || made) return <Window step={done ? 2 : 1} kind={kind} done={done} onClose={onClose}>{head}
    <ul className="i-parts">{parts.map((p, i) => <li key={p} className={i < at ? "in" : ""}><Icon name="check" />{p}</li>)}</ul>
    <div className="i-line" role="progressbar" aria-label="Instalação" aria-valuenow={Math.round((done ? 1 : Math.min(at / parts.length, .95)) * 100)} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${(done ? 1 : Math.min(at / parts.length, .95)) * 100}%` }} /></div>
    <p role="status"><b>{done ? "Pronto para usar." : "Instalando…"}</b>{done && <span className="muted"> {{ theme: "Ele também fica em Meus itens e em Aparência.", agent: "Para trabalhar, ele precisa estar na equipe do projeto e em um componente do fluxo.", skill: "Para usar, marque esta skill em um agente.", workflow: "Escolha este fluxo no projeto, em Configurar." }[kind]}</span>}</p>
    <footer className="row end">{done && <><button className="ghost" onClick={onClose}>Fechar</button>{kind === "theme" ? <button className="primary" disabled={busy} onClick={() => void use(made!.id, made!.name).then(onClose)}>Usar agora</button> : <button className="primary" onClick={() => { onClose(); go(`${KIND[kind][4]}/${made!.id}`); }}>Abrir no Estúdio</button>}</>}</footer></Window>;
  const p = preview!;
  return <Window step={0} kind={kind} done={false} onClose={onClose}>{head}{p.about && <p>{p.about}</p>}{colours && <Sample body={colours} dark={isDark()} large />}
    <p className="notice info">Este item veio de um arquivo e não passou por nenhuma conferência da Loja. Instale só se confiar em quem enviou.</p>
    {fault && <p className="notice bad" role="alert">{fault}</p>}
    <section><h3>O que pode fazer</h3><ul className="bullets">{p.can.map(c => <li key={c}>{c}</li>)}</ul></section>
    {p.brings.length > 0 && <section><h3>Vem junto</h3><ul className="bullets">{p.brings.map(b => <li key={b}>{b}</li>)}</ul></section>}
    {p.read.length > 0 && <section><h3>Ler o texto inteiro</h3>{p.read.map((r, i) => <div key={r.title} className="i-read"><button className="link" aria-expanded={reading === i} onClick={() => setReading(reading === i ? null : i)}>{r.title}</button>{reading === i && <div className="i-text"><Markdown text={r.text.replace(/^---\n[^]*?\n---\n+/, "")} /></div>}</div>)}</section>}
    {p.exists && <p className="notice warn">Já existe {kind === "skill" ? "uma" : "um"} {KIND[kind][0].toLowerCase()} com esse nome aqui. {kind === "theme" ? "Trocar muda as cores e os enfeites do seu." : "Trocar cria uma versão nova do seu, e a atual fica no histórico."}</p>}
    <footer className="row end"><button className="ghost" onClick={onClose}>Cancelar</button>{p.exists ? <><button className="secondary" disabled={busy} onClick={() => install("trocar")}>Trocar</button><button className="primary" disabled={busy} onClick={() => install("manter")}>Manter os dois</button></> : <button className="primary" disabled={busy} onClick={() => install()}>Instalar</button>}</footer></Window>;
}

export const FILES = ".ptema,.pagente,.pskill,.pfluxo,.primorion-tema,.primorion-agente,.primorion-skill,.primorion-fluxo,.json";
const read = (file: File, then: (source: Source) => void) => file.size > 3 * 1024 * 1024 ? then({ error: "Este arquivo é grande demais para ser um item do Primorion." }) : void file.text().then(content => then({ content }), () => then({ error: "Não consegui abrir este arquivo." }));
/** One installer for each arrival: one that is still leaving never takes the next one away. */
function useArrivals() {
  const [now, setNow] = useState<Readonly<{ n: number; source: Source }> | null>(null), last = useRef(0);
  return [now && <Installer key={now.n} source={now.source} onClose={() => setNow(at => at?.n === now.n ? null : at)} />, (source: Source) => setNow({ n: ++last.current, source })] as const;
}
export function FromFile({ className = "secondary", label = "Instalar de um arquivo" }: { className?: string; label?: string }) {
  const picker = useRef<HTMLInputElement>(null), [installer, arrive] = useArrivals();
  return <><button className={className} onClick={() => picker.current?.click()}><Icon name="download" />{label}</button><input ref={picker} type="file" accept={FILES} hidden aria-label="Arquivo de um item do Primorion" onChange={e => { const file = e.target.files?.[0]; e.target.value = ""; if (file) read(file, arrive); }} />{installer}</>;
}
/** What fills that window: the file that the program delivered, and the next one if it comes while this is open. */
export function Alone() {
  const { state } = useApp(), [now, setNow] = useState<Readonly<{ n: number; source: Source }> | null>(null), incoming = state.incoming ?? 0, close = () => ask("fechar-caixa");
  useEffect(() => { void (incoming ? api<{ content: string; error: string }>("items/incoming", {}) : Promise.resolve({ content: "", error: "" })).then(i => { if (i.content || i.error) setNow({ n: incoming, source: i.error ? { error: i.error } : { content: i.content } }); else setNow(old => old ?? { n: 0, source: { error: "Nenhum arquivo chegou aqui. Abra o arquivo de novo com dois cliques." } }); }, e => setNow({ n: incoming, source: { error: (e as Error).message } })); }, [incoming]);
  useEffect(() => { if (now) ask("caixa-pronta"); }, [!!now]);
  return now && <Installer key={now.n} source={now.source} onClose={close} />;
}
/** Files dropped on any screen. */
export function FileDoor() {
  const [installer, arrive] = useArrivals(), [over, setOver] = useState(false);
  useEffect(() => {
    const holds = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
    const drag = (e: DragEvent) => { if (holds(e)) { e.preventDefault(); setOver(true); } }, leave = (e: DragEvent) => { if (!e.relatedTarget) setOver(false); };
    const drop = (e: DragEvent) => { if (!holds(e)) return; e.preventDefault(); setOver(false); const file = e.dataTransfer!.files[0]; if (file) read(file, arrive); };
    addEventListener("dragover", drag); addEventListener("dragleave", leave); addEventListener("drop", drop);
    return () => { removeEventListener("dragover", drag); removeEventListener("dragleave", leave); removeEventListener("drop", drop); };
  }, []);
  return <>{over && <div className="drop-here" aria-hidden="true"><span><Icon name="box" />Solte para instalar</span></div>}{installer}</>;
}

/** Saving an item in a file, saying what goes and what stays. */
export function Exporter({ kind, id, name, onClose }: { kind: Kind; id: string; name: string; onClose: () => void }) {
  const { state, act, busy } = useApp(), [author, setAuthor] = useState(state.settings.author ?? "");
  const save = () => act(async () => {
    if (author.trim() !== (state.settings.author ?? "")) await api("settings", { author });
    const file = await api<{ name: string; content: string }>(`items/${kind}/${id}`), url = URL.createObjectURL(new Blob([file.content], { type: "application/json" })), a = document.createElement("a");
    a.href = url; a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 2000);
  }, "Arquivo salvo na sua pasta de downloads.").then(ok => { if (ok) onClose(); });
  return <Dialog title={`Exportar: ${name}`} onClose={onClose}><div className="stack"><p>Gera um arquivo para guardar ou enviar. Quem recebe abre com dois cliques, ou solta dentro do Primorion, e lê tudo antes de instalar.</p>
    <div className="goes"><section><h3>Vai no arquivo</h3><ul className="bullets">{{ theme: ["Nome, frase, cores e enfeites"], agent: ["Instruções, papel e permissões", "As skills que ele segue"], skill: ["Todos os textos da skill"], workflow: ["Os componentes e as ligações", "Os agentes que trabalham nele e as skills deles"] }[kind].map(t => <li key={t}>{t}</li>)}</ul></section>
      <section><h3>Fica com você</h3><ul className="bullets"><li>Contas, chaves e senhas</li><li>O nome do seu usuário nos caminhos</li>{(kind === "agent" || kind === "workflow") && <li>Modelos escolhidos e MCPs</li>}</ul></section></div>
    <Input label="Seu nome" hint="Opcional. Aparece para quem receber." value={author} onChange={setAuthor} max={60} />
    <footer className="row end"><button className="ghost" onClick={onClose}>Cancelar</button><button className="primary" disabled={busy} onClick={() => void save()}><Icon name="upload" />Salvar arquivo</button></footer></div></Dialog>;
}
export function ExportButton({ kind, id, name, className = "link" }: { kind: Kind; id: string; name: string; className?: string }) {
  const [open, setOpen] = useState(false);
  return <><button className={className} onClick={() => setOpen(true)}>Exportar</button>{open && <Exporter kind={kind} id={id} name={name} onClose={() => setOpen(false)} />}</>;
}
export const storeItem = (id: string | undefined) => STORE.find(i => i.id === id);
