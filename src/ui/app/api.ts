import type { Agent, Kind, Mcp, Project, Revision, Skill } from "../../catalog/registry.ts";
import type { ProviderName } from "../../catalog/ais.ts";
import type { ProjectContext } from "../../context/project-reader.ts";
import type { RepositoryState as GitState } from "../../integrations/git/workspace.ts";
/** `folder`: no Git of its own; absent when an older server answers. */
export type RepositoryState = GitState & Readonly<{ folder?: boolean; parts?: readonly Readonly<{ id: string; folder: boolean; status: GitState["status"] | "unavailable"; dirty: boolean }>[] }>;
import type { Module, Part, PartKind } from "../../catalog/parts.ts";
import type { Advice } from "../../core/runs/module-advisor.ts";
export type { Advice, Module, Part, PartKind };
import type { Availability, StageChecks, StagePlan, StageReview, StageWork } from "../../core/runs/real-executor.ts";
import type { Update } from "../../integrations/updates/updates.ts";
import type { Checkpoint, CommentThread, Decision, OpenQuestion, Run, RunMessage, RunEvent, Stage } from "../../core/runs/run-service.ts";
import type { Scenario, TestTotals } from "../../core/runs/simulation.ts";
import type { Environment } from "../../diagnostics/environment.ts";
import type { Incident } from "../../learning/incidents.ts";
import type { Workflow, WorkflowProblem } from "../../workflows/definition.ts";

export type { CommentThread, OpenQuestion, RunMessage, StageChecks, StagePlan, StageReview, StageWork, Agent, Checkpoint, Decision, Incident, Mcp, Project, ProjectContext, Revision, Run, RunEvent, Scenario, Skill, Stage, TestTotals, Workflow, WorkflowProblem };
export type RunSummary = Omit<Run, "snapshot"> & Readonly<{
  deliver?: Run["snapshot"]["deliver"] | null; workflowName: string; workflowVersion: number; nodeName: string | null; agentId: string | null; working: boolean; tests: TestTotals | null;
  /** What it waits from the person, and [step, of how many]. */
  waits?: "start" | "questions" | "design" | "checks" | "result" | "attention" | null; step?: readonly [number, number] | null;
}>;
export type RunDetail = Readonly<{
  run: Run; stages: readonly Stage[]; events: readonly RunEvent[]; checkpoints: readonly Checkpoint[]; decisions: readonly Decision[]; fingerprint: string; working: boolean; used?: Readonly<{ tokens: number; ms: number }>;
  messages?: readonly RunMessage[]; questions?: readonly OpenQuestion[]; talking?: boolean; comments?: readonly CommentThread[]; outputs: readonly Readonly<{ stageId: string; kind: string; body: any; at: number }>[];
  attempts: readonly Readonly<{ id: string; stageId: string; bindingId: string; ordinal: number; state: string; blockedReason: string | null; evidence: readonly Readonly<{ id: string; kind: string }>[] }>[];
}>;
export type Ai = Readonly<{ id: ProviderName; ready: boolean; reason: string; approved: boolean }>;
export type State = Readonly<{
  now: number; problems?: readonly string[]; version?: string; /** Opened by the desktop program. */ program?: boolean; /** Changes when a file of an item was opened with two clicks. */ incoming?: number; update?: Update; real: Availability & Readonly<{ claude?: Availability; codex: Availability; ais: readonly Ai[] }>; scenarios: Record<Scenario, string>; settings: Record<string, string>; projects: readonly Project[]; modules: readonly Module[];
  agents: readonly Revision<"agent">[]; skills: readonly Revision<"skill">[]; mcps: readonly Revision<"mcp">[]; workflows: readonly Revision<"workflow">[];
  history?: Readonly<{ runs: number; tokens: number; ms: number; costUsd: number }> | null; runs: readonly RunSummary[]; incidents: readonly Incident[]; events: readonly RunEvent[];
}>;
export type Diagnostics = ReturnType<Environment["report"]>;
export type Diff = Readonly<{ files: readonly string[]; patch: string; truncated: boolean }>;
export type Folder = Readonly<{ path: string; parent: string; folders: readonly Readonly<{ name: string; path: string }>[] }>;
export type { FoundMcp } from "../../integrations/mcp/discover.ts";
export type { Kind };

export class ApiError extends Error {
  readonly problems: readonly WorkflowProblem[];
  constructor(message: string, problems: readonly WorkflowProblem[] = []) { super(message); this.problems = problems; }
}
const token = document.querySelector<HTMLMetaElement>('meta[name="harness-token"]')?.content ?? "";

export async function api<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/${path}`, {
      method: body === undefined ? "GET" : "POST", cache: "no-store", ...(signal ? { signal } : {}),
      headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch { throw new ApiError("O Primorion não respondeu. Confira se o servidor está aberto no terminal."); }
  const value = await response.json().catch(() => null);
  if (!response.ok || value === null) throw new ApiError(value?.error ?? `Falha na API (${response.status}).`, value?.problems);
  return value as T;
}
/** The page can be newer than the server until it is restarted. */
export async function loadState(): Promise<State> {
  const state = await api<State>("state");
  return { ...state, real: { ...state.real, codex: state.real.codex ?? { ready: false, reason: "Reinicie o Primorion.", checkedAt: null, claudeVersion: null }, ais: state.real.ais ?? [] }, modules: state.modules ?? [], projects: state.projects.map(p => ({ ...p, mainKind: p.mainKind ?? "completo", parts: p.parts ?? [] })) };
}
