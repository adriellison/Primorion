import { AI_NAME } from "../../catalog/ais.ts";
import { createContext, useContext, useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { api, type Project, type RunSummary, type State, type TestTotals } from "./api.ts";

export type Tone = "info" | "ok" | "warn" | "bad" | "idle";
export type App = Readonly<{
  state: State; refresh: () => Promise<void>; go: (path: string) => void;
  /** Runs a command, shows the outcome and refreshes. Returns false when it failed. */
  act: (work: () => Promise<unknown>, done?: string) => Promise<boolean>;
  busy: boolean; setDirty: (dirty: boolean) => void;
}>;
export const AppContext = createContext<App | null>(null);
export const useApp = (): App => useContext(AppContext)!;

export const RUN_STATE: Record<string, readonly [string, Tone]> = {
  PENDING: ["Não iniciada", "idle"], PLANNING: ["Planejando", "info"], EXECUTING: ["Em execução", "info"], VALIDATING: ["Em testes", "info"],
  REVIEWING: ["Em revisão", "info"], RETRY_WAIT: ["Correção", "warn"], VERIFYING: ["Verificando", "info"], AWAITING_APPROVAL: ["Aguarda aprovação", "warn"],
  BLOCKED: ["Bloqueada", "warn"], COMPLETED: ["Concluída", "ok"], CANCELLED: ["Cancelada", "idle"],
};
export const STAGE_STATE: Record<string, readonly [string, Tone]> = {
  RUNNING: ["Em curso", "info"], SUCCEEDED: ["Concluída", "ok"], FAILED: ["Falhou", "bad"], UNKNOWN: ["Incerta", "warn"], REJECTED: ["Reprovada", "bad"],
};
export const POLICY: Record<string, readonly [string, Tone]> = { allow: ["Permitido", "ok"], approval: ["Mediante aprovação", "warn"], deny: ["Negado", "bad"] };
export const SEVERITY: Record<string, readonly [string, Tone]> = { critical: ["Crítico", "bad"], high: ["Alto", "bad"], medium: ["Médio", "warn"], low: ["Baixo", "idle"] };
export const PROVIDER: Record<string, string> = AI_NAME;
export const isLive = (run: Pick<RunSummary, "state">) => !["COMPLETED", "CANCELLED"].includes(run.state);

export const clockTime = (at: number) => new Date(at).toLocaleTimeString("pt-BR");
export const dateTime = (at: number) => new Date(at).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
export function duration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} min` : m < 2880 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.floor(m / 1440)} dias`;
}
export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
export const initials = (name: string) => (name.match(/[\p{L}\p{N}]+/gu) ?? ["?"]).slice(0, 2).map((w, _, all) => all.length > 1 ? w[0] : w.slice(0, 2)).join("").toUpperCase();
export const pct = (t: TestTotals) => t.total ? Math.floor((t.passed / t.total) * 100) : 0;

export function Badge({ tone = "idle", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`badge ${tone}`}>{children}</span>;
}
export function StateBadge({ of, map = RUN_STATE }: { of: string; map?: Record<string, readonly [string, Tone]> }) {
  const [label, tone] = map[of] ?? [of, "idle" as Tone];
  return <Badge tone={tone}>{label}</Badge>;
}
export function Card({ title, action, children, className = "" }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`card ${className}`}>{(title || action) && <header className="card-head"><h2>{title}</h2>{action}</header>}{children}</section>;
}
/** The sections that the open page of the new Configurações shows. Null: every section, as always. */
export const Sections = createContext<readonly string[] | null>(null);
/** A card whose title stays when it is closed. The choice is saved, so it holds after a restart. */
export function Fold({ id, title, note, action, children }: { id: string; title: string; note?: ReactNode; action?: ReactNode; children: ReactNode }) {
  const { state, refresh } = useApp(), only = useContext(Sections);
  const closed = (state.settings.closed ?? "").split(",").filter(Boolean);
  const [shut, setShut] = useState<boolean | null>(null);
  const hidden = shut ?? closed.includes(id);
  const toggle = () => { setShut(!hidden); void api("preferences", { box: id, closed: !hidden }).then(refresh, () => setShut(null)); };
  if (only) return only.includes(id) ? <section className="card"><header className="card-head"><div><h2>{title}</h2>{note && <small className="muted">{note}</small>}</div>{action}</header>{children}</section> : null;
  return <section className="card fold"><header className="card-head"><button className="fold-head" aria-expanded={!hidden} onClick={toggle}><i aria-hidden="true">{hidden ? "▸" : "▾"}</i><span><h2>{title}</h2>{note && <small>{note}</small>}</span></button>{!hidden && action}</header>{!hidden && children}</section>;
}
/** The AIs real runs may use now, by name: ready and approved for projects. */
export const readyNames = (real: State["real"]) => real.ais.filter(a => a.ready && a.approved).map(a => PROVIDER[a.id]!);
export function Head({ title, sub, children }: { title: string; sub: string; children?: ReactNode }) {
  if (useContext(Sections)) return null;
  return <header className="page-head"><div><h1>{title}</h1><p>{sub}</p></div><div className="row">{children}</div></header>;
}
export function Stat({ label, value, note, tone }: { label: string; value: ReactNode; note: string; tone: Tone }) {
  return <section className="card stat"><span>{label}</span><strong className={`t-${tone}`}>{value}</strong><small>{note}</small></section>;
}
export function Avatar({ name, large }: { name: string; large?: boolean }) {
  return <span className={`avatar ${large ? "large" : ""}`} aria-hidden="true">{initials(name)}</span>;
}
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty"><strong>{title}</strong>{children && <div>{children}</div>}</div>;
}
export function Tests({ tests }: { tests: TestTotals }) {
  return <div className="meter" role="img" aria-label={`${tests.passed} de ${tests.total} testes passaram`}><i style={{ width: `${pct(tests)}%` }} /></div>;
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return <div className="field"><label htmlFor={id}>{label}</label>{children(id)}{hint && <small>{hint}</small>}</div>;
}
export function Input({ label, hint, value, onChange, max = 200, placeholder, type = "text" }: { label: string; hint?: string; value: string; onChange: (v: string) => void; max?: number; placeholder?: string; type?: string }) {
  return <Field label={label} hint={hint}>{id => <input id={id} type={type} value={value} maxLength={max} placeholder={placeholder} onChange={e => onChange(e.target.value)} />}</Field>;
}
export function Area({ label, hint, value, onChange, max = 4000, rows = 3, placeholder }: { label: string; hint?: string; value: string; onChange: (v: string) => void; max?: number; rows?: number; placeholder?: string }) {
  return <Field label={label} hint={hint}>{id => <textarea id={id} rows={rows} style={{ "--rows": rows } as CSSProperties} value={value} maxLength={max} placeholder={placeholder} onChange={e => onChange(e.target.value)} />}</Field>;
}
export function Select<T extends string>({ label, hint, value, onChange, options }: { label: string; hint?: string; value: T; onChange: (v: T) => void; options: readonly (readonly [T, string])[] }) {
  return <Field label={label} hint={hint}>{id => <select id={id} value={value} onChange={e => onChange(e.target.value as T)}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>}</Field>;
}
export function Checks({ label, options, value, onChange, empty }: { label: string; options: readonly (readonly [id: string, name: string, about?: string])[]; value: readonly string[]; onChange: (v: string[]) => void; empty: string }) {
  return <fieldset className="checks"><legend>{label}</legend>
    {options.map(([id, name, about]) => <label key={id} className={about ? "about" : ""}><input type="checkbox" checked={value.includes(id)} onChange={e => onChange(e.target.checked ? [...value, id] : value.filter(v => v !== id))} />{about ? <span>{name}<small>{about}</small></span> : name}</label>)}
    {!options.length && <small>{empty}</small>}</fieldset>;
}

export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [closing, setClosing] = useState(false);
  useEffect(() => { ref.current?.showModal(); }, []);
  // It leaves as it came. The parent takes it away after that.
  const later = useRef(onClose); later.current = onClose;
  useEffect(() => { if (!closing) return; const timer = setTimeout(() => { setClosing(false); later.current(); }, document.documentElement.hasAttribute("data-still") ? 0 : 130); return () => clearTimeout(timer); }, [closing]);
  return <dialog ref={ref} className={`${wide ? "wide" : ""} ${closing ? "closing" : ""}`} aria-labelledby={id} onCancel={e => { e.preventDefault(); setClosing(true); }}>
    <header className="card-head"><h2 id={id}>{title}</h2><button type="button" className="icon" aria-label="Fechar" onClick={() => setClosing(true)}>✕</button></header>{children}</dialog>;
}
/** A confirmation that records why the operator decided. */
export function ReasonDialog({ title, body, label, confirm, danger, onClose, onConfirm }: { title: string; body: ReactNode; label: string; confirm: string; danger?: boolean; onClose: () => void; onConfirm: (reason: string) => Promise<boolean> }) {
  const [reason, setReason] = useState("");
  const { busy } = useApp();
  return <Dialog title={title} onClose={onClose}><form className="stack" onSubmit={e => { e.preventDefault(); void onConfirm(reason).then(ok => { if (ok) onClose(); }); }}>
    <div className="prose">{body}</div><Area label={label} value={reason} onChange={setReason} max={1000} />
    <footer className="row end"><button type="button" className="ghost" onClick={onClose}>Voltar</button><button className={danger ? "danger" : "primary"} disabled={busy || !reason.trim()}>{confirm}</button></footer>
  </form></Dialog>;
}

export const projectName = (projects: readonly Project[], id: string | null) => projects.find(p => p.id === id)?.name ?? "Sem projeto";

/** Small, safe Markdown subset. Text only: nothing is injected as HTML and links are not active. */
export { Markdown } from "./markdown.tsx";
