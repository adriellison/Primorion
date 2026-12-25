import type { Project, RunSummary, State } from "../api.ts";
import { duration, initials, isLive } from "../ui.tsx";

/** What a run asks of the person: the reason to read, and the button that takes there. */
const WAITS = {
  start: ["Começar a execução", "Abrir"],
  questions: ["Responder pergunta", "Responder"], design: ["Aprovar o design", "Ver o design"], checks: ["Autorizar os testes", "Ver os testes"],
  result: ["Aprovar o resultado", "Ver o resultado"], attention: ["Resolver um problema", "Ver o problema"],
} as const;
export const waitOf = (run: RunSummary) => run.waits ? WAITS[run.waits] : null;
export const doing = (run: RunSummary) => `${run.nodeName ?? "Preparando"}${run.step ? `, etapa ${run.step[0]} de ${run.step[1]}` : ""}`;
export const ago = (state: State, at: number) => { const ms = state.now - at; return ms < 60_000 ? "agora" : `há ${duration(ms)}`; };

/** The same project keeps the same colour on every screen and after a restart. */
export const tint = (project: Pick<Project, "id">) => `t${[...project.id].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) >>> 0, 7) % 6}`;
export const Mark = ({ project, size = "" }: { project: Pick<Project, "id" | "name">; size?: "big" | "mid" | "" }) => <span className={`mark ${tint(project)} ${size}`} aria-hidden="true">{initials(project.name.replace(/ (d[aeo]s?|e) /gi, " "))}</span>;

/** The situation of a project in few words. More than one pending thing says the first and how many others. */
export function situation(state: State, projectId: string): Readonly<{ tone: "warn" | "ok" | "idle"; label: string; text: string; run: RunSummary | undefined }> {
  // A run that already worked and stopped for an answer comes before one that never started.
  const runs = state.runs.filter(r => r.projectId === projectId), pending = runs.filter(waitOf).sort((a, b) => Number(a.waits === "start") - Number(b.waits === "start")), live = runs.find(isLive);
  if (pending[0]) return { tone: "warn", label: "Esperando você", text: `${waitOf(pending[0])![0]}${pending.length > 1 ? ` e mais ${pending.length - 1}` : ""}`, run: pending[0] };
  if (live) return { tone: "ok", label: "Trabalhando", text: doing(live), run: live };
  return { tone: "idle", label: runs[0] ? "Parado" : "Novo", text: runs[0] ? "Nada em andamento" : "Nenhuma execução ainda", run: runs[0] };
}
