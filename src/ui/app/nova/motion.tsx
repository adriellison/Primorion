/** What moves while the person waits. All of it stands still for whoever asked the computer for less motion. */
import type { CSSProperties, ReactNode } from "react";

/** With `value` it fills; without it, it only says that the work goes on. A percentage is never invented. */
export function Progress({ value, label, tone = "" }: { value?: number; label: string; tone?: "" | "ok" | "bad" }) {
  const known = value !== undefined, done = known ? Math.max(0, Math.min(100, Math.round(value * 100))) : 0;
  return <div className={`progress ${known ? "" : "going-on"} ${tone}`} role="progressbar" aria-label={label} {...(known ? { "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": done } : {})}><i style={known ? { width: `${done}%` } : undefined} /></div>;
}
export const Spinner = () => <i className="spinner" aria-hidden="true" />;
/** The shape of what is coming, so the page does not jump when it arrives. It only shows up if the wait is long enough to notice. */
export function Skeleton({ rows = 3, kind = "lines", label = "Carregando" }: { rows?: number; kind?: "lines" | "items" | "tiles"; label?: string }) {
  return <div className={`skeleton ${kind}`} role="status"><span className="sr">{label}…</span>{Array.from({ length: rows }, (_, i) => <i key={i} style={{ "--w": `${[92, 78, 86, 64][i % 4]}%` } as CSSProperties} />)}</div>;
}
export const Done = () => <svg className="done-mark" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" /><path d="M7.500 12.500l3 3 6-6.500" /></svg>;
/** One step of a list that is being done: finished, now, or still to come. */
export function StepLine({ state, children }: { state: "done" | "now" | "next" | "bad"; children: ReactNode }) {
  return <li className={`step-line ${state}`}>{state === "done" ? <Done /> : state === "now" ? <Spinner /> : <i className="step-dot" aria-hidden="true" />}<div>{children}</div></li>;
}
