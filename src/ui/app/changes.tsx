import { Skeleton } from "./nova/motion.tsx";
import { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { api, type CommentThread, type Diff, type Run } from "./api.ts";
import { edited, fold, paint, place, sideBySide, whole, type Row } from "./code.ts";
import { Markdown } from "./markdown.tsx";
import { readPatch, type PatchFile, type PatchLine } from "./patch.ts";
import { Badge, clockTime, Empty, useApp, type Tone } from "./ui.tsx";

const STATUS: Record<PatchFile["status"], readonly [string, Tone]> = { new: ["Novo", "ok"], edited: ["Editado", "info"], deleted: ["Excluído", "bad"] };
const PLURAL = { new: "Novos", edited: "Editados", deleted: "Excluídos" } as const;
const MAX_LINES = 3000;
const PICTURE = /\.(png|jpe?g|webp|gif)$/i;
type View = "document" | "split" | "single";
type FileText = Readonly<{ before: string | null; after: string | null; patch: string; tooBig: boolean; editable: boolean; image?: string | null; /** The version it was read from. */ candidate: string | null }>;
type Show = Readonly<{ document: View; code: View; all: boolean }>;
/** What the operator can do to the result. `can` is false while an agent works and after the run ends. */
export type Reviewing = Readonly<{ comments: readonly CommentThread[]; can: boolean; send: (action: "comment" | "uncomment" | "edit" | "send", body: object, done?: string) => Promise<boolean> }>;
type Folder = { name: string; path: string; folders: Folder[]; files: PatchFile[] };

/** Folders as a tree. One that only holds another folder shares its line. */
function tree(files: readonly PatchFile[]): Folder {
  const root: Folder = { name: "", path: "", folders: [], files: [] };
  for (const file of files) {
    let at = root;
    for (const name of file.path.split("/").slice(0, -1)) {
      let next = at.folders.find(f => f.name === name);
      if (!next) at.folders.push(next = { name, path: at.path ? `${at.path}/${name}` : name, folders: [], files: [] });
      at = next;
    }
    at.files.push(file);
  }
  const join = (f: Folder): Folder => { const only = f.folders[0]; return f.name && only && f.folders.length === 1 && !f.files.length ? join({ ...only, name: `${f.name}/${only.name}` }) : { ...f, folders: f.folders.map(join).sort((a, b) => a.name.localeCompare(b.name)) }; };
  return join(root);
}
const inOrder = (f: Folder): PatchFile[] => [...f.folders.flatMap(inOrder), ...f.files];
const isDocument = (path: string) => /\.(md|markdown)$/i.test(path);
const seenKey = (run: Run) => `harness-vistos-${run.id}-${run.candidate ?? ""}`;
function readSeen(run: Run): readonly string[] { try { return JSON.parse(localStorage.getItem(seenKey(run)) ?? "[]"); } catch { return []; } }

const SHOW = "harness-visualizacao";
function readShow(): Show {
  const usual: Show = { document: "document", code: "split", all: true };
  try { return { ...usual, ...JSON.parse(localStorage.getItem(SHOW) ?? "{}") }; } catch { return usual; }
}

/** What the run did to the project, file by file. Files that did not change are not listed. */
export function Changes({ run, tick, reviewing }: { run: Run; tick: unknown; reviewing: Reviewing }) {
  const { busy } = useApp();
  const [diff, setDiff] = useState<Diff | string | null>(null);
  const [only, setOnly] = useState<"all" | PatchFile["status"]>("all");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const [closed, setClosed] = useState<readonly string[]>([]);
  const [seen, setSeen] = useState<readonly string[]>([]);
  const [show, setShow] = useState(readShow);
  const choose = (next: Partial<Show>) => { const value = { ...show, ...next }; setShow(value); try { localStorage.setItem(SHOW, JSON.stringify(value)); } catch { /* only a convenience */ } };
  // Where to land in the next file: its first change going forward, its last one going back.
  const holding = useRef(false);
  const landing = useRef<"first" | "last">("first");
  const [full, setFull] = useState(false);
  useEffect(() => {
    let current = true;
    setDiff(d => d && typeof d !== "string" && d.files.length ? d : null);
    api<Diff>(`runs/${run.id}/diff`).then(d => { if (current) setDiff(d); }, e => { if (current) setDiff(e.message); });
    return () => { current = false; };
  }, [run.id, run.candidate, tick]);
  useEffect(() => setSeen(readSeen(run)), [run.id, run.candidate]);
  useEffect(() => {
    if (!full) return;
    const leave = (e: KeyboardEvent) => { if (e.key === "Escape") setFull(false); };
    addEventListener("keydown", leave);
    return () => removeEventListener("keydown", leave);
  }, [full]);
  const files = useMemo(() => diff && typeof diff !== "string" ? readPatch(diff.files, diff.patch) : [], [diff]);
  if (diff === null) return <Skeleton rows={8} label="Carregando as alterações" />;
  if (typeof diff === "string") return <p className="notice bad" role="alert">{diff}</p>;
  if (!files.length) return <Empty title="Nenhum arquivo alterado ainda">As mudanças aparecem aqui depois da primeira etapa que escreve.</Empty>;
  const root = tree(files.filter(f => (only === "all" || f.status === only) && f.path.toLowerCase().includes(query.trim().toLowerCase())));
  const shown = inOrder(root);
  const file = shown.find(f => f.path === selected) ?? shown[0];
  const index = file ? shown.indexOf(file) : -1;
  const total = (key: "added" | "removed") => files.reduce((sum, f) => sum + f[key], 0);
  const mark = (path: string, value: boolean) => {
    const next = value ? [...new Set([...seen, path])] : seen.filter(p => p !== path);
    setSeen(next);
    try { localStorage.setItem(seenKey(run), JSON.stringify(next)); } catch { /* only a convenience */ }
  };
  const branch = (folder: Folder, depth: number): ReactNode => <>
    {folder.folders.map(f => { const hide = closed.includes(f.path); return <div key={f.path}><button className="folder" style={{ paddingLeft: 8 + depth * 14 }} aria-expanded={!hide} onClick={() => setClosed(hide ? closed.filter(p => p !== f.path) : [...closed, f.path])}><i aria-hidden>{hide ? "▸" : "▾"}</i>{f.name}</button>{!hide && branch(f, depth + 1)}</div>; })}
    {folder.files.map(f => <button key={f.path} className={`leaf ${f.status} ${seen.includes(f.path) ? "seen" : ""}`} style={{ paddingLeft: 24 + depth * 14 }} aria-current={f === file} title={f.path} onClick={() => { if (!holding.current || confirm("Descartar o que você escreveu neste arquivo?")) { landing.current = "first"; setSelected(f.path); } }}><span>{f.path.split("/").pop()!.split(/(?<=[_-])/).map((part, i) => <Fragment key={i}>{part}<wbr /></Fragment>)}</span><small>{talk(f.path) > 0 && <span className="talk" title={`${talk(f.path)} ${talk(f.path) === 1 ? "comentário" : "comentários"}`}>💬 {talk(f.path)}</span>}{seen.includes(f.path) ? "Visto" : STATUS[f.status][0]}</small></button>)}</>;
  const drafts = reviewing.comments.filter(t => t.state === "draft").length;
  const talk = (path: string) => reviewing.comments.filter(t => t.path === path).length;
  const move = (to: number, land: "first" | "last" = "first") => { landing.current = land; setSelected(shown[to]!.path); };
  return <div className={`review ${full ? "full" : ""}`}>
    <div className="row review-top"><b>{files.length} {files.length === 1 ? "arquivo" : "arquivos"}</b><span className="t-ok">+{total("added")}</span><span className="t-bad">−{total("removed")}</span><span className="muted">{files.filter(f => seen.includes(f.path)).length} de {files.length} vistos</span><span className="spacer" />
      <span className="pills" role="group" aria-label="Filtrar arquivos"><button aria-pressed={only === "all"} onClick={() => setOnly("all")}>Todos</button>{(["new", "edited", "deleted"] as const).map(s => { const n = files.filter(f => f.status === s).length; return n > 0 && <button key={s} aria-pressed={only === s} onClick={() => setOnly(s)}>{PLURAL[s]} {n}</button>; })}</span>
      <button className="secondary" onClick={() => setFull(!full)}>{full ? "Sair da tela cheia" : "Tela cheia"}</button></div>
    {drafts > 0 && <div className="notice info row"><span><b>{drafts === 1 ? "1 comentário ainda não enviado." : `${drafts} comentários ainda não enviados.`}</b> A IA lê cada um e responde: corrige, ou explica por que não recomenda.</span><button className="primary" disabled={busy || !reviewing.can} onClick={() => void reviewing.send("send", {}, drafts === 1 ? "Comentário enviado." : "Comentários enviados.")}>{drafts === 1 ? "Enviar comentário" : `Enviar ${drafts} comentários`}</button></div>}
    <div className="changes">
      <div className="files-side"><input type="search" aria-label="Buscar arquivo" placeholder="Buscar arquivo" value={query} onChange={e => setQuery(e.target.value)} />
        <nav className="tree" aria-label="Arquivos alterados">{branch(root, 0)}</nav>
        {!shown.length && <Empty title="Nenhum arquivo com este filtro" />}</div>
      {file && <FileView key={file.path} run={run} file={file} show={show} choose={choose} reviewing={reviewing} land={landing} holding={holding} seen={seen.includes(file.path)} mark={value => mark(file.path, value)}
        previous={index > 0 ? land => move(index - 1, land) : null} next={index < shown.length - 1 ? () => move(index + 1) : null} open={target => {
          const name = target.split("#")[0]!.replace(/^\.?\//, "").replace(/\.md$/i, "").toLowerCase();
          const found = name && files.find(f => { const path = f.path.replace(/\.md$/i, "").toLowerCase(); return path === name || path.endsWith(`/${name}`); });
          return found ? () => { setOnly("all"); setQuery(""); setSelected(found.path); } : null;
        }} />}
    </div></div>;
}

type Spot = Readonly<{ line: number | null; side: "before" | "after" }>;
const spot = (s: Spot) => `${s.side}${s.line ?? ""}`;
/** Conversations of the open file, by line, and the box where a new one is written. */
type Talk = Readonly<{ at: ReadonlyMap<string, readonly CommentThread[]>; writing: string; write: (key: string) => void; can: boolean; render: (spot: Spot) => ReactNode }>;
const Talking = createContext<Talk>({ at: new Map(), writing: "", write: () => {}, can: false, render: () => null });

function FileView({ run, file, show, choose, reviewing, land, seen, mark, holding, previous, next, open }: {
  run: Run; file: PatchFile; show: Show; choose: (next: Partial<Show>) => void; reviewing: Reviewing; land: { current: "first" | "last" }; holding: { current: boolean }; seen: boolean; mark: (value: boolean) => void;
  previous: ((land: "first" | "last") => void) | null; next: (() => void) | null; open: (target: string) => (() => void) | null;
}) {
  const { busy, setDirty } = useApp();
  const [text, setText] = useState<FileText | string | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [writing, setWriting] = useState("");
  /** What was on the screen when the edit or the comment began. The text can be renewed below it. */
  const from = useRef<string | null>(null);
  const [at, setAt] = useState<readonly [number, number]>([-1, 0]);
  const area = useRef<HTMLDivElement>(null);
  const landed = useRef(false), startAt = useRef(1);
  /** Opens the text on the change that was on the screen. */
  const openEditor = useCallback((e: HTMLTextAreaElement | null) => {
    if (!e) return;
    const from = e.value.split("\n").slice(0, startAt.current - 1).join("\n").length + (startAt.current > 1 ? 1 : 0);
    e.focus({ preventScroll: true }); e.setSelectionRange(from, from);
    e.scrollTop = (startAt.current - 1) * parseFloat(getComputedStyle(e).lineHeight) - e.clientHeight / 3;
  }, []);
  const kind = isDocument(file.path) && file.status !== "deleted" ? "document" : "code";
  const view: View = show[kind] === "document" ? "document" : file.status === "edited" ? show[kind] : "single";
  useEffect(() => {
    let current = true;
    if (file.binary && !PICTURE.test(file.path)) return;
    api<FileText>(`runs/${run.id}/file`, { path: file.path }).then(t => { if (current) setText(t); }, e => { if (current) setText(e.message); });
    return () => { current = false; };
  }, [run.id, run.candidate, file]);
  const got = text && typeof text !== "string" ? text : null;
  const onScreen = got ? got.candidate : run.candidate;
  /** False while the text of a newer version is on its way: an edit begun on the old one would be refused. */
  const fresh = onScreen === run.candidate;
  const write = (key: string) => { from.current = onScreen; setWriting(key); };
  const dirty = draft !== null && draft !== got?.after;
  useEffect(() => { setDirty(dirty); holding.current = dirty; return () => { setDirty(false); holding.current = false; }; }, [dirty]);
  const lines = useMemo(() => got ? whole(readPatch([`M\t${file.path}`], got.patch)[0]!.lines, got.after) : [], [got, file]);

  /** Each run of changed lines is one stop of the arrows. */
  const stops = () => [...area.current?.querySelectorAll<HTMLElement>("[data-change], .touched") ?? []];
  const go = (n: number) => {
    const all = stops(), target = all[n], box = area.current?.querySelector<HTMLElement>(".code, .paper");
    all.forEach(e => e.classList.toggle("here", e === target));
    if (target && box) box.scrollTop += target.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight / 3;
    setAt([n, all.length]);
  };
  useEffect(() => {
    if (draft !== null || (!got && !file.binary && typeof text !== "string")) return;
    go(!landed.current && land.current === "last" ? stops().length - 1 : landed.current ? Math.min(Math.max(at[0], 0), stops().length - 1) : 0);
    landed.current = true;
  }, [text, view, show.all, draft]);
  const [n, total] = at;
  const step = (by: 1 | -1) => n + by >= 0 && n + by < total ? go(n + by) : by > 0 ? next?.() : previous?.("last");

  const mine = reviewing.comments.filter(t => t.path === file.path);
  const lost: CommentThread[] = [], byLine = new Map<string, CommentThread[]>();
  for (const t of mine) {
    const line = t.line === null ? null : got ? place(t.quote, t.line, (t.side === "after" ? got.after : got.before) ?? "") : null;
    const shown = view !== "document" && line !== null && lines.some(l => t.side === "after" ? l.after === line : l.kind === "del" && l.before === line);
    if (shown) byLine.set(spot({ line, side: t.side }), [...byLine.get(spot({ line, side: t.side })) ?? [], t]); else lost.push(t);
  }
  const add = (s: Spot) => async (body: string) => { const ok = await reviewing.send("comment", { path: file.path, ...s, body, candidate: from.current }); if (ok) write(""); return ok; };
  const thread = (t: CommentThread, away = false) => <Thread key={t.id} thread={t} away={away} can={reviewing.can} busy={busy} remove={id => void reviewing.send("uncomment", { id })} reply={body => reviewing.send("comment", { thread: t.id, body, candidate: onScreen })} />;
  const talk: Talk = { at: byLine, writing, write, can: reviewing.can, render: s => <>{byLine.get(spot(s))?.map(t => thread(t))}{writing === spot(s) && <Composer busy={busy} close={() => write("")} save={add(s)} />}</> };
  const save = async () => { if (await reviewing.send("edit", { path: file.path, content: draft, candidate: from.current }, "Arquivo salvo. Os testes e a revisão serão feitos de novo.")) setDraft(null); };
  const canEdit = reviewing.can && file.status !== "deleted" && !!got && !got.tooBig;
  const option = (group: string, label: string, on: boolean, pick: () => void) => <label key={label} className="check"><input type="radio" name={`ver-${group}`} checked={on} onChange={pick} />{label}</label>;
  return <section className="file" aria-label={file.path}>
    <header><div className="file-name"><b>{file.path.split("/").pop()}</b><Badge tone={STATUS[file.status][1]}>{STATUS[file.status][0]}</Badge><small>{file.path.split("/").slice(0, -1).join(" / ")}</small></div>
      {draft !== null ? <span className="row"><button className="ghost" disabled={busy} onClick={() => setDraft(null)}>Descartar</button><button className="primary" disabled={busy || !dirty} onClick={() => void save()}>Salvar</button></span> : <>
        <details className="view-menu"><summary>Visualização</summary><div className="menu" role="group" aria-label="Visualização">
          <b>Formato</b>{kind === "document" && option("formato", "Documento", view === "document", () => choose({ document: "document" }))}
          {file.status === "edited" ? <>{option("formato", "Lado a lado, antes e depois", view === "split", () => choose({ [kind]: "split" }))}{option("formato", "Tudo em uma coluna", view === "single", () => choose({ [kind]: "single" }))}</> : option("formato", kind === "document" ? "Texto original" : "Conteúdo do arquivo", view === "single", () => { if (kind === "document") choose({ document: "split" }); })}
          {view !== "document" && <><b>Linhas</b>{option("linhas", "Arquivo inteiro", show.all, () => choose({ all: true }))}{option("linhas", "Só as alterações", !show.all, () => choose({ all: false }))}</>}</div></details>
        <div className="row file-tools"><span className="row steps-nav"><button className="icon" aria-label="Alteração anterior" title="Alteração anterior" disabled={n <= 0 && !previous} onClick={() => step(-1)}>↑</button><button className="icon" aria-label="Próxima alteração" title="Próxima alteração. No fim do arquivo, vai para o seguinte" disabled={n >= total - 1 && !next} onClick={() => step(1)}>↓</button>
          <small className="muted" aria-live="polite">{total ? `${n + 1} de ${total}` : ""}</small>
          <button className="icon" aria-label="Arquivo anterior" title="Arquivo anterior" disabled={!previous} onClick={() => previous?.("first")}>←</button><button className="icon" aria-label="Próximo arquivo" title="Próximo arquivo" disabled={!next} onClick={() => next?.()}>→</button></span>
        <label className="check"><input type="checkbox" checked={seen} onChange={e => mark(e.target.checked)} />Visto</label>
        {reviewing.can && <button className="link" onClick={() => write(writing === "after" ? "" : "after")}>Comentar arquivo</button>}
        {canEdit && <button className="link" disabled={!got!.editable || !fresh} title={!got!.editable ? "Este arquivo tem um trecho oculto que parece senha, ou não é texto. Edite pelo VS Code." : fresh ? undefined : "Carregando a versão atual do arquivo…"} onClick={() => { startAt.current = lines.filter((l, i) => l.kind === "add" && lines[i - 1]?.kind !== "add")[Math.max(n, 0)]?.after ?? 1; from.current = got!.candidate; setDraft(got!.after ?? ""); }}>Editar</button>}
        </div></>}</header>
    <div className="file-body" ref={area}>
      {draft === null && (lost.length > 0 || writing === "after") && <div className="talks">{talk.writing === "after" && <Composer busy={busy} close={() => write("")} save={add({ line: null, side: "after" })} />}{lost.map(t => thread(t, true))}</div>}
      {draft !== null ? <textarea className="editor-text" aria-label={`Editar ${file.path}`} spellCheck={false} ref={openEditor} value={draft} onChange={e => setDraft(e.target.value)} onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && e.key === "s") { e.preventDefault(); if (dirty && !busy) void save(); } }} />
        : <Talking.Provider value={talk}><Body run={run} file={file} text={text} lines={lines} view={view} all={show.all} open={open} /></Talking.Provider>}</div></section>;
}

function Body({ run, file, text, lines, view, all, open }: { run: Run; file: PatchFile; text: FileText | string | null; lines: readonly PatchLine[]; view: View; all: boolean; open: (target: string) => (() => void) | null }) {
  if (text && typeof text !== "string" && text.image) return <div className="picture"><img src={text.image} alt={file.path.split("/").pop()} /></div>;
  if (file.binary && (text !== null || !PICTURE.test(file.path))) return <Empty title="Arquivo binário">Não dá para comparar linha a linha.</Empty>;
  if (text === null) return <div className="file-wait"><Skeleton rows={8} /></div>;
  if (typeof text === "string") return <p className="notice bad" role="alert">{text}</p>;
  if (text.tooBig) return <Empty title="Arquivo grande demais para mostrar aqui">Ele está em <code>{run.workspace}</code>.</Empty>;
  if (view === "document" && text.after !== null) {
    const changed = file.status === "edited" ? new Set(lines.flatMap(l => l.kind === "add" ? [l.after!] : [])) : undefined;
    return <div className="paper"><article>{changed && <p className="muted">{changed.size ? "A barra verde marca o que mudou. Para ver o que saiu, troque em “Visualização”." : "Só houve remoções. Para ver, troque em “Visualização”."}</p>}<Markdown text={text.after} open={open} changed={changed} /></article></div>;
  }
  if (!lines.length) return <Empty title={text.after === "" || text.before === "" ? "Arquivo vazio" : "Sem mudança de texto"} />;
  const cut = lines.slice(0, MAX_LINES);
  return <div className="code">{view === "split" ? <Split path={file.path} rows={sideBySide(cut)} all={all} /> : <Single path={file.path} lines={cut} plain={file.status === "new"} all={all} />}
    {lines.length > MAX_LINES && <p className="notice warn">Mostrando {MAX_LINES} de {lines.length} linhas.</p>}</div>;
}

const OUTCOME = { corrigido: ["Corrigiu", "ok"], mantido: ["Não mudou", "warn"] } as const;
function Composer({ busy, close, save, label = "Seu comentário" }: { busy: boolean; close: () => void; save: (body: string) => Promise<boolean>; label?: string }) {
  const [body, setBody] = useState("");
  const { setDirty } = useApp();
  useEffect(() => { setDirty(!!body.trim()); return () => setDirty(false); }, [!!body.trim()]);
  return <form className="composer" onSubmit={e => { e.preventDefault(); void save(body); }}><textarea aria-label={label} autoFocus rows={3} style={{ "--rows": 3 } as CSSProperties} maxLength={4000} value={body} placeholder="Ex.: não são cinco, são seis. Falta Cancelado." onChange={e => setBody(e.target.value)} />
    <span className="row end"><button type="button" className="ghost" onClick={close}>Cancelar</button><button className="secondary" disabled={busy || !body.trim()}>Comentar</button></span></form>;
}
function Thread({ thread: t, away, can, busy, remove, reply }: { thread: CommentThread; away: boolean; can: boolean; busy: boolean; remove: (id: number) => void; reply: (body: string) => Promise<boolean> }) {
  const [answering, setAnswering] = useState(false);
  return <div className="thread">{away && <small className="muted">{t.line === null ? "Sobre o arquivo todo" : <>{t.side === "before" ? "Na versão anterior, linha" : "Na linha"} {t.line}: <code>{t.quote.trim().slice(0, 120)}</code></>}</small>}
    {t.messages.map(m => <div key={m.id} className={m.role === "operator" ? "me" : "agent"}><p className="row"><b>{m.role === "operator" ? "Você" : m.author}</b>{m.outcome && <Badge tone={OUTCOME[m.outcome][1]}>{OUTCOME[m.outcome][0]}</Badge>}<small className="muted">{m.sent ? clockTime(m.at) : "Não enviado"}</small>{!m.sent && can && <button className="link" disabled={busy} onClick={() => remove(m.id)}>Apagar</button>}</p><p className="pre">{m.body}</p></div>)}
    {t.state === "waiting" && <small className="muted">Esperando a resposta da IA.</small>}
    {t.state === "answered" && can && (answering ? <Composer busy={busy} label="Sua resposta" close={() => setAnswering(false)} save={async body => { const ok = await reply(body); if (ok) setAnswering(false); return ok; }} /> : <button className="link" onClick={() => setAnswering(true)}>Responder</button>)}</div>;
}
/** The number of a line, which is also where a comment starts. */
function Number_({ line, side, kind }: Readonly<{ line: number | null; side: "before" | "after"; kind: string }>) {
  const talk = useContext(Talking);
  return <td className={`n ${kind}`}>{line !== null && talk.can ? <button aria-label={`Comentar na linha ${line}${side === "before" ? " da versão anterior" : ""}`} title="Comentar nesta linha" onClick={() => talk.write(talk.writing === spot({ line, side }) ? "" : spot({ line, side }))}>{line}</button> : line}</td>;
}
const useTalk = () => {
  const talk = useContext(Talking);
  const has = (s: Spot) => s.line !== null && (talk.at.has(spot(s)) || talk.writing === spot(s));
  return { has, row: (spots: readonly Spot[], key: number, columns: number) => { const here = spots.filter(has); return here.length ? <tr key={`t${key}`} className="talk-row"><td colSpan={columns}>{here.map(s => <Fragment key={spot(s)}>{talk.render(s)}</Fragment>)}</td></tr> : null; } };
};

/** A line of code, with the part that changed inside it pointed out. */
function Text({ path, text, range }: { path: string; text: string; range?: readonly [number, number] | undefined }) {
  let at = 0;
  return <>{paint(path, text).flatMap((token, i) => {
    const start = at, end = at += token.text.length;
    const cuts = range ? [start, Math.min(Math.max(range[0], start), end), Math.min(Math.max(range[1], start), end), end] : [start, end];
    return cuts.slice(1).map((to, n) => to > cuts[n]! && <span key={`${i}-${n}`} className={`${token.kind && `c-${token.kind}`} ${range && n === 1 ? "hot" : ""}`}>{text.slice(cuts[n], to)}</span>);
  })}</>;
}
function Folded<T>({ rows, same, all, columns, children }: { rows: readonly T[]; same: (row: T) => boolean; all: boolean; columns: number; children: (row: T, key: number) => ReactNode }) {
  const [opened, setOpened] = useState<readonly number[]>([]);
  if (all) return <tbody>{rows.map(children)}</tbody>;
  return <tbody>{fold(rows, same).flatMap(f => f.hidden && !opened.includes(f.from) ? [<tr key={`f${f.from}`} className="folded"><td colSpan={columns}><button onClick={() => setOpened([...opened, f.from])}>↕ Mostrar {f.rows.length} linhas sem mudança</button></td></tr>] : f.rows.map((row, i) => children(row, f.from + i)))}</tbody>;
}
function Split({ path, rows, all }: { path: string; rows: readonly Row[]; all: boolean }) {
  const talk = useTalk();
  const side = (line: PatchLine | null, which: "before" | "after", range?: readonly [number, number]) => line ? <>{which === "before" && line.kind === "same" ? <td className="n same">{line.before}</td> : <Number_ line={line[which]} side={which} kind={line.kind} />}<td className={line.kind}><Text path={path} text={line.text} range={range} /></td></> : <><td className="n none" /><td className="none" /></>;
  const spots = (r: Row): Spot[] => [...(r.left?.kind === "del" ? [{ line: r.left.before, side: "before" as const }] : []), ...(r.right && r.right.kind !== "hunk" ? [{ line: r.right.after, side: "after" as const }] : [])];
  const quiet = (r: Row | undefined) => !r || r.left?.kind === "same" || r.left?.kind === "hunk";
  return <table className="pair"><colgroup><col className="n" /><col /><col className="n" /><col /></colgroup><thead><tr><th colSpan={2}>Antes</th><th colSpan={2}>Depois</th></tr></thead>
    <Folded rows={rows} same={r => r.left?.kind === "same" && !spots(r).some(talk.has)} all={all} columns={4}>{(r, key) => {
      if (r.left?.kind === "hunk") return <tr key={key} className="folded"><td colSpan={4}>⋯ {r.left.text}</td></tr>;
      const ranges = r.left?.kind === "del" && r.right ? edited(r.left.text, r.right.text) : null;
      return <Fragment key={key}><tr data-change={!quiet(r) && quiet(rows[key - 1]) ? "" : undefined}>{side(r.left, "before", ranges?.[0])}{side(r.right, "after", ranges?.[1])}</tr>{talk.row(spots(r), key, 4)}</Fragment>;
    }}</Folded></table>;
}
function Single({ path, lines, plain, all }: { path: string; lines: readonly PatchLine[]; plain: boolean; all: boolean }) {
  const talk = useTalk();
  const spots = (l: PatchLine): Spot[] => l.kind === "hunk" ? [] : [l.kind === "del" ? { line: l.before, side: "before" } : { line: l.after, side: "after" }];
  const quiet = (l: PatchLine | undefined) => !l || l.kind === "same" || l.kind === "hunk";
  return <table><Folded rows={lines} same={l => l.kind === "same" && !spots(l).some(talk.has)} all={all} columns={plain ? 2 : 4}>{(l, key) => l.kind === "hunk" ? <tr key={key} className="folded"><td colSpan={4}>⋯ {l.text}</td></tr>
    : <Fragment key={key}><tr className={plain ? "" : l.kind} data-change={!quiet(l) && quiet(lines[key - 1]) ? "" : undefined}>{!plain && (l.kind === "del" ? <Number_ line={l.before} side="before" kind="" /> : <td className="n">{l.before}</td>)}{l.kind === "del" ? <td className="n" /> : <Number_ line={l.after} side="after" kind="" />}{!plain && <td className="sign" aria-label={l.kind === "add" ? "adicionada" : l.kind === "del" ? "removida" : undefined}>{l.kind === "add" ? "+" : l.kind === "del" ? "−" : ""}</td>}<td><Text path={path} text={l.text} /></td></tr>{talk.row(spots(l), key, plain ? 2 : 4)}</Fragment>}</Folded></table>;
}
