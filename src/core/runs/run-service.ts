/**
 * Runs a versioned workflow over the attempt orchestrator (AH-101).
 *
 * The run state lives here and in SQLite, never in a provider. Each agent,
 * gate and review stage is one orchestrated attempt with its own snapshot,
 * grant, lease and evidence. Only `finish` completes a run, after checking
 * the persisted gates. LangGraph walks the graph; this class decides.
 *
 * Two modes: `simulation` touches nothing; `real` uses Claude Code on a
 * branch of the project and needs the evidence checked by `RealExecutor`.
 */
import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { AI_IDS, AI_NAME, AIS, listed } from "../../catalog/ais.ts";
import { CatalogError, choice, record, slugify, text, type Agent, type Catalog, type ProviderName } from "../../catalog/registry.ts";
import { MAIN_PART, projectParts, type PartKind } from "../../catalog/parts.ts";
import { readProjectContext } from "../../context/project-reader.ts";
import {
  captureExecutionSnapshot, unknown, type Capability, type Observation, type ProviderBinding,
} from "../../execution/providers/contract.ts";
import type { Incidents, Severity } from "../../learning/incidents.ts";
import { applyToFolders, isPlainFolder, snapshotFolder } from "../../integrations/git/folder.ts";
import { commitOf, RunWorkspace, shortState } from "../../integrations/git/run-workspace.ts";
import { transaction } from "../../persistence/database.ts";
import { SqliteGrants, SqliteOrchestratorStore } from "../../persistence/orchestrator-store.ts";
import { redactSecrets } from "../../telemetry/secrets.ts";
import { LangGraphEngine, type WorkflowEngine } from "../../workflows/engine.ts";
import { reachable, activeWorkflow, isFinalApproval, nextNode, validateWorkflow, type Workflow, type WorkflowNode } from "../../workflows/definition.ts";
import { Orchestrator, type AttemptReport, type StageGates } from "../orchestrator/orchestrator.ts";
import { LeaseScheduler } from "../scheduler/leases.ts";
import { decisionName, decisionResult } from "./decision-names.ts";
import { DOCUMENT_CHECK, isBuiltIn } from "./document-check.ts";
import { drawingPrompt, planPrompt, reviewPrompt, workPrompt, type PromptInput, talkPrompt } from "./prompts.ts";
import { checkLabel, type PlannedCheck, type Engine, type RealExecutor, type StageChecks, type StageOutput, type StageQuestion, type StagePlan, type StageProvider, type StageReview, type StageWork } from "./real-executor.ts";
import { SCENARIOS, simulatedProvider, simulatedReviewApproves, simulatedTests, type Scenario, type TestTotals } from "./simulation.ts";

/** Names follow docs/architecture/system-design.md §4.1 (subset used in this phase). */
export type RunState =
  | "PENDING" | "PLANNING" | "EXECUTING" | "VALIDATING" | "REVIEWING" | "AWAITING_APPROVAL"
  | "RETRY_WAIT" | "VERIFYING" | "BLOCKED" | "COMPLETED" | "CANCELLED";
export type FrozenAgent = Agent & Readonly<{ id: string; version: number }>;
export type RunSnapshot = Readonly<{
  workflowId: string; workflowVersion: number; workflow: Workflow; agents: readonly FrozenAgent[];
  skills: readonly Readonly<{ id: string; version: number; digest: string }>[];
  context: readonly Readonly<{ name: string; digest: string }>[]; rootPath: string | null;
  /** What the operator asked this run to produce. Absent in runs from before the choice existed. */
  deliver?: Deliver;
  /** Real mode only: commands frozen with the run. */
  checks?: readonly string[];
  /** Real mode, project without Git: the private repository with its history. */
  repository?: string;
  /** Projects with several folders: every one, frozen. `write` marks what the agent may change. */
  parts?: readonly FrozenPart[];
  module?: Readonly<{ id: string; name: string; description: string }>;
}>;
export type FrozenPart = Readonly<{ slug: string; name: string; kind: PartKind; path: string; repository?: string; checks: readonly string[]; write: boolean }>;
/** Only documents, documents with code, or only code. */
export type Deliver = "documentos" | "completo" | "codigo";
const DELIVERS = ["documentos", "completo", "codigo"] as const;
/** `question` is the text this message answers. Primorion messages say why an answer did not come. */
export type RunMessage = Readonly<{ id: number; author: "voce" | "ia" | "harness"; question: string | null; body: string; at: number }>;
/** `round` names the step that asked: an answer counts only for the questions that were on the screen. */
export type OpenQuestion = StageQuestion & Readonly<{ index: number; round: string }>;
/** After this many rounds of questions a run goes on with what it has. */
const QUESTION_ROUNDS = 3;
/** A conversation about one place of the result, or about the whole file when `line` is null. */
export type CommentThread = Readonly<{
  id: number; path: string; line: number | null; side: "before" | "after"; quote: string;
  /** draft: not sent yet. waiting: the agent has it. answered: the last word is the agent's. */
  state: "draft" | "waiting" | "answered";
  /** `role` says who wrote. `author` is only a name, and an agent may be called anything. */
  messages: readonly Readonly<{ id: number; role: "operator" | "agent"; author: string; body: string; outcome: "corrigido" | "mantido" | null; sent: boolean; at: number }>[];
}>;
type Counters = Readonly<{ retries: Record<string, number>; extra: Record<string, number> }>;
export type Run = Readonly<{
  id: string; number: number; projectId: string; title: string; objective: string; criteria: string; scenario: Scenario;
  requireApproval: boolean; state: RunState; node: string | null; resumeNode: string | null; uncertain: boolean;
  blockedReason: string | null; snapshot: RunSnapshot; counters: Counters; usageUnits: number;
  createdAt: number; startedAt: number | null; finishedAt: number | null; version: number;
  mode: "simulation" | "real";
  /** Zero means no money limit: the plan of the account is what counts. */
  budgetUsd: number; pace: Pace; maxTokens: number | null; maxMinutes: number | null;
  /** Real mode: the Primorion worktree, its branch, where it started and the commit under evaluation. */
  workspace: string | null; branch: string | null; baseCommit: string | null; candidate: string | null;
}>;
/** Read again at every checkpoint, so it can change while the run works. `etapa` stops at the next one, `decisao` only when a person must decide, `fim` decides by itself, except the approval of the result. */
export type Pace = "etapa" | "decisao" | "fim";
const PACES = ["etapa", "decisao", "fim"] as const;
export type Stage = Readonly<{
  id: string; runId: string; nodeId: string; visit: number; name: string; kind: string; agentId: string | null; provider: string | null;
  state: "RUNNING" | "SUCCEEDED" | "FAILED" | "UNKNOWN" | "REJECTED"; detail: string; tests: TestTotals | null;
  startedAt: number; finishedAt: number | null;
}>;
export type RunEvent = Readonly<{ sequence: number; runId: string; at: number; kind: string; message: string; stageId: string | null }>;
export type Checkpoint = Readonly<{ sequence: number; at: number; label: string; nextNode: string | null; intact: boolean }>;
export type Decision = Readonly<{ kind: string; decision: string; reason: string; fingerprint: string; at: number }>;

const TERMINAL = new Set<RunState>(["COMPLETED", "CANCELLED"]);
const LEASE_MARGIN_MS = 5 * 60_000;
const MAX_ATTEMPTS = 3;
const USAGE_BUDGET = 100;
/** Claude Code asks for a number; this one is never reached by a stage. */
const NO_BUDGET = 1_000;
export const PROVIDER_LABEL = AI_NAME;

const conflict = (message: string): never => { throw new CatalogError("conflict", message); };
const sha = (value: string) => createHash("sha256").update(value).digest("hex");

export class RunService {
  private readonly db: DatabaseSync;
  private readonly catalog: Catalog;
  private readonly incidents: Incidents;
  private readonly clock: () => number;
  private readonly store: SqliteOrchestratorStore;
  private readonly grants: SqliteGrants;
  private readonly leases: LeaseScheduler;
  private readonly orchestrator: Orchestrator;
  private readonly engine: WorkflowEngine;
  private readonly real: RealExecutor | null;
  private readonly busy = new Set<string>();
  private readonly working = new Map<string, AbortController>();
  private readonly talking = new Set<string>();
  private readonly pending = new Set<Promise<unknown>>();

  constructor(db: DatabaseSync, catalog: Catalog, incidents: Incidents, clock: () => number, real: RealExecutor | null = null, capacity = 4) {
    this.db = db;
    this.catalog = catalog;
    this.incidents = incidents;
    this.clock = clock;
    this.engine = new LangGraphEngine();
    this.real = real;
    this.store = new SqliteOrchestratorStore(db);
    this.grants = new SqliteGrants(db);
    this.leases = new LeaseScheduler(db, capacity);
    this.orchestrator = new Orchestrator(this.store, this.grants, clock);
  }

  // --- Queries ---

  list(): Run[] {
    return this.db.prepare("SELECT * FROM runs ORDER BY number DESC").all().map(toRun);
  }
  get(id: string): Run {
    const row = this.db.prepare("SELECT * FROM runs WHERE id=?").get(id);
    if (!row) throw new CatalogError("not-found", "Execução não encontrada.");
    return toRun(row);
  }
  stages(runId?: string): Stage[] {
    const rows = runId === undefined
      ? this.db.prepare("SELECT * FROM stages ORDER BY rowid").all()
      : this.db.prepare("SELECT * FROM stages WHERE run_id=? ORDER BY rowid").all(runId);
    return rows.map(r => ({
      id: String(r.id), runId: String(r.run_id), nodeId: String(r.node_id), visit: Number(r.visit), name: String(r.name), kind: String(r.kind),
      agentId: r.agent_id as string | null, provider: r.provider as string | null, state: r.state as Stage["state"], detail: String(r.detail),
      tests: r.tests ? JSON.parse(String(r.tests)) : null, startedAt: Number(r.started_at), finishedAt: r.finished_at === null ? null : Number(r.finished_at),
    }));
  }
  /** Events after a cursor, oldest first. Without a run, events of every run. */
  events(options: Readonly<{ runId?: string; after?: number; latest?: number }>): RunEvent[] {
    const rows = options.latest !== undefined
      ? this.db.prepare("SELECT * FROM run_events ORDER BY sequence DESC LIMIT ?").all(options.latest)
      : this.db.prepare("SELECT * FROM run_events WHERE (? IS NULL OR run_id=?) AND sequence>? ORDER BY sequence LIMIT 1000")
        .all(options.runId ?? null, options.runId ?? null, options.after ?? 0);
    return rows.map(r => ({
      sequence: Number(r.sequence), runId: String(r.run_id), at: Number(r.at), kind: String(r.kind), message: String(r.message), stageId: r.stage_id as string | null,
    }));
  }
  checkpoints(runId: string): Checkpoint[] {
    return this.db.prepare("SELECT * FROM checkpoints WHERE run_id=? ORDER BY sequence DESC").all(runId).map(r => ({
      sequence: Number(r.sequence), at: Number(r.at), label: String(r.label), nextNode: r.next_node as string | null,
      intact: sha(String(r.body)) === r.digest,
    }));
  }
  decisions(runId: string): Decision[] {
    return this.db.prepare("SELECT * FROM decisions WHERE run_id=? ORDER BY sequence").all(runId).map(r => ({
      kind: String(r.kind), decision: String(r.decision), reason: String(r.reason), fingerprint: String(r.fingerprint), at: Number(r.at),
    }));
  }
  outputs(runId: string): Readonly<{ stageId: string; kind: string; body: any; at: number }>[] {
    return this.db.prepare("SELECT * FROM stage_outputs WHERE run_id=? ORDER BY sequence").all(runId)
      .map(r => ({ stageId: String(r.stage_id), kind: String(r.kind), body: JSON.parse(String(r.body)), at: Number(r.at) }));
  }
  /** Every answer of an agent carries its decision, and nothing of the operator does: that is the role, in old records too. */
  comments(runId: string): CommentThread[] {
    const threads = new Map<number, { head: Record<string, unknown>; messages: CommentThread["messages"][number][] }>();
    for (const r of this.db.prepare("SELECT * FROM comments WHERE run_id=? ORDER BY thread, id").all(runId)) {
      if (!threads.has(Number(r.thread))) threads.set(Number(r.thread), { head: r, messages: [] });
      threads.get(Number(r.thread))!.messages.push({ id: Number(r.id), role: r.outcome === null ? "operator" : "agent", author: String(r.author), body: String(r.body), outcome: r.outcome as "corrigido" | "mantido" | null, sent: Number(r.sent) === 1, at: Number(r.at) });
    }
    return [...threads].map(([id, { head, messages }]) => {
      const last = messages.at(-1)!;
      return { id, path: String(head.path), line: head.line === null ? null : Number(head.line), side: head.side as "before" | "after", quote: String(head.quote), messages, state: last.role === "agent" ? "answered" : last.sent ? "waiting" : "draft" };
    });
  }
  messages(runId: string): RunMessage[] {
    const asked = new Map<string, string>(this.outputs(runId).flatMap(o => ((o.body.perguntas ?? []) as StageQuestion[]).map((q, i) => [`${o.stageId}#${i}`, q.pergunta] as const)));
    return this.db.prepare("SELECT * FROM messages WHERE run_id=? ORDER BY id").all(runId).map(r => ({
      id: Number(r.id), author: r.author as RunMessage["author"], question: r.question === null ? null : asked.get(`${r.stage_id}#${r.question}`) ?? "", body: String(r.body), at: Number(r.at),
    }));
  }
  private asking(runId: string): Readonly<{ stageId: string; questions: readonly StageQuestion[] }> | null {
    const last = this.outputs(runId).findLast(o => o.kind === "plan" || o.kind === "work");
    if (!last?.body.perguntas?.length || this.get(runId).state !== "BLOCKED") return null;
    return this.db.prepare("SELECT 1 FROM messages WHERE run_id=? AND stage_id=?").get(runId, last.stageId) || this.rounds(runId) >= QUESTION_ROUNDS ? null : { stageId: last.stageId, questions: last.body.perguntas };
  }
  private rounds(runId: string): number { return Number(this.db.prepare("SELECT count(DISTINCT stage_id) AS n FROM messages WHERE run_id=? AND question IS NOT NULL").get(runId)!.n); }
  /** What the agent needs to know before the run can go on. */
  questions(runId: string): OpenQuestion[] { const asking = this.asking(runId); return asking?.questions.map((q, index) => ({ ...q, index, round: asking.stageId })) ?? []; }
  isWorking(id: string): boolean { return this.working.has(id); }
  async diff(id: string) {
    const run = this.get(id);
    if (!run.workspace || !run.baseCommit || !this.real) return { files: [], patch: "", truncated: false };
    return this.space(run).diff(run.baseCommit);
  }
  async file(id: string, name: string) {
    const run = this.get(id);
    if (!run.workspace || !run.baseCommit || !this.real) return null;
    const found = await this.space(run).file(run.baseCommit, name);
    // The version it was read from. An edit in the meantime only makes this one look old, never the opposite.
    return found && { ...found, candidate: run.candidate };
  }
  detail(id: string) {
    return {
      run: this.get(id), working: this.isWorking(id), comments: this.comments(id), messages: this.messages(id), questions: this.questions(id), talking: this.talking.has(id), used: this.used(id), outputs: this.outputs(id), stages: this.stages(id), events: this.events({ runId: id }), checkpoints: this.checkpoints(id), decisions: this.decisions(id),
      attempts: this.store.attemptsOf(id).map(a => ({
        id: a.attempt.id, stageId: a.attempt.stageId, bindingId: a.attempt.bindingId, ordinal: a.attempt.ordinal, state: a.state, blockedReason: a.blockedReason,
        evidence: a.outcome?.kind === "observed" ? a.outcome.result.evidence.map(e => ({ id: e.id, kind: e.kind })) : [],
      })),
    };
  }

  // --- Commands ---

  create(input: unknown): Run {
    const v = record(input, "Execução");
    const project = this.catalog.project(text(v.projectId, "Projeto", 40));
    if (project.archived) conflict("O projeto está arquivado.");
    const workflow = this.catalog.get("workflow", project.workflowId);
    const agents = this.catalog.list("agent");
    const problems = validateWorkflow(workflow.body, new Set(agents.map(a => a.id)));
    if (problems.length) throw new CatalogError("invalid", "O fluxo do projeto tem problemas.", problems);
    if (typeof v.requireApproval !== "boolean") throw new CatalogError("invalid", "Informe se a aprovação humana é exigida.");
    const mode = choice(v.mode ?? "simulation", ["simulation", "real"] as const, "Modo");
    // One provider both writes and reviews for now, so a person always decides.
    // A switched-off approval leaves only the explicit copy of the result to the project.
    const active = activeWorkflow(workflow.body);
    const requireApproval = active.nodes.some(n => n.kind === "approval") && (mode === "real" || v.requireApproval);
    const limits = this.limits(v);
    const pace = choice(v.pace ?? "decisao", PACES, "Ritmo");
    const deliver = v.deliver === undefined ? null : choice(v.deliver, DELIVERS, "Entrega");
    if (requireApproval && !workflow.body.edges.some(e => e.on === "human")) {
      throw new CatalogError("invalid", "Este fluxo não tem caminho de aprovação humana.");
    }
    const used = new Set(active.nodes.flatMap(n => n.agentId ? [n.agentId] : []));
    const outside = [...used].filter(id => !project.team.includes(id));
    if (outside.length) throw new CatalogError("invalid", `Inclua na equipe do projeto: ${outside.join(", ")}.`);
    const frozen = agents.filter(a => used.has(a.id)).map(a => ({ ...a.body, id: a.id, version: a.version }));
    let budgetUsd = 0;
    if (mode === "real") {
      const available = this.real?.availability();
      if (!available?.ready) conflict(available?.reason ?? "A execução real não está disponível.");
      if (!project.allowAgents || !project.rootPath) throw new CatalogError("invalid", "Permita agentes neste projeto, em Configurar.");
      const budget = v.budgetUsd ?? 0;
      if (typeof budget !== "number" || (budget !== 0 && !(budget >= 0.5 && budget <= 50))) throw new CatalogError("invalid", "O limite por etapa deve ficar entre 0,50 e 50 dólares.");
      budgetUsd = budget;
      if (frozen.some(a => a.design) && !this.real!.figcraft()) throw new CatalogError("invalid", "A etapa de design precisa do FigCraft, que não encontrei neste computador. Instale-o ou desligue a etapa no workflow.");
      const engines = this.real!.engines();
      for (const node of active.nodes.filter(n => n.kind === "agent" || n.kind === "review")) {
        const agent = frozen.find(a => a.id === node.agentId)!;
        if (!agent.bindings.some(b => engines.includes(b.provider))) throw new CatalogError("invalid", `${agent.name} usa ${listed(agent.bindings.map(b => PROVIDER_LABEL[b.provider]))}. ${agent.bindings.length === 1 ? "Essa IA não está pronta e aprovada" : "Nenhuma dessas está pronta e aprovada"} para trabalhar nos projetos. Veja em Configurações.`);
        if (agent.permissions.read !== "allow") throw new CatalogError("invalid", `${agent.name} precisa de permissão de leitura.`);
        if (node.kind === "agent" && agent.permissions.write === "approval") throw new CatalogError("invalid", `Defina a escrita de ${agent.name} como permitida ou negada. Aprovação por arquivo ainda não existe.`);
        if (node.kind === "review" && agent.permissions.write !== "deny") throw new CatalogError("invalid", `${agent.name} é revisor e não pode ter permissão de escrita.`);
      }
      if (!active.nodes.some(n => n.kind === "agent" && frozen.find(a => a.id === n.agentId)!.permissions.write === "allow")) throw new CatalogError("invalid", "Nenhum agente do fluxo pode escrever.");
    }
    const now = this.clock();
    const all = projectParts(project);
    const module = v.moduleId === undefined || v.moduleId === null ? null
      : this.catalog.modules(project.id).find(m => m.id === v.moduleId) ?? (() => { throw new CatalogError("invalid", "O módulo não existe neste projeto."); })();
    // Without a choice, only the main folder changes.
    const chosen = new Set(module ? module.targets.map(t => t.partId) : v.partIds === undefined ? [MAIN_PART] : Array.isArray(v.partIds) ? v.partIds : []);
    if (all.length && (!chosen.size || [...chosen].some(id => !all.some(p => p.id === id)))) throw new CatalogError("invalid", "Escolha as pastas que o agente pode alterar.");
    const documents: { name: string; digest: string }[] = [];
    for (const part of all.length ? all : [null]) {
      const context = readProjectContext(part?.path ?? null, now);
      if (context.status === "unavailable") conflict(`Contexto indisponível em ${part?.name ?? "projeto"}: ${context.detail}`);
      for (const d of context.documents) if (d.digest) documents.push({ name: all.length > 1 ? `${slugify(part!.name)}/${d.name}` : d.name, digest: d.digest });
    }
    const parts = all.length > 1 ? all.map((p): FrozenPart => ({
      slug: slugify(p.name), name: p.name, kind: p.kind, path: p.path, write: chosen.has(p.id),
      checks: deliver !== "documentos" && p.checks.length ? p.checks : [DOCUMENT_CHECK],
      ...(mode === "real" && isPlainFolder(p.path) ? { repository: this.real!.workspaces.folderRepository(p.id === MAIN_PART ? project.id : `${project.id}-${p.id}`) } : {}),
    })) : null;
    if (mode === "real" && deliver && deliver !== "documentos" && active.nodes.some(n => n.kind === "gate")) {
      const untested = all.filter(p => chosen.has(p.id) && !p.checks.length);
      if (untested.length) throw new CatalogError("invalid", `Para entregar código, diga como testar ${untested.map(p => p.name).join(" e ")}.`);
    }
    const snapshot: RunSnapshot = {
      workflowId: workflow.id, workflowVersion: workflow.version, workflow: active, agents: frozen,
      skills: [...new Set(frozen.flatMap(a => a.skills))].map(id => {
        const skill = this.catalog.get("skill", id);
        return { id, version: skill.version, digest: skill.digest };
      }),
      context: documents, rootPath: project.rootPath,
      ...(module ? { module: { id: module.id, name: module.name, description: module.description } } : {}),
      ...(parts ? { parts } : {}),
      ...(deliver ? { deliver } : {}),
      ...(mode === "real" ? {
        // Without a command of its own, a project may only change documents.
        checks: parts ? parts.filter(p => p.write).flatMap(p => p.checks.map(command => checkLabel({ command, part: p.slug }))) : deliver !== "documentos" && project.checks.length ? project.checks : [DOCUMENT_CHECK],
        ...(!parts && isPlainFolder(project.rootPath!) ? { repository: this.real!.workspaces.folderRepository(project.id) } : {}),
      } : {}),
    };
    const title = redactSecrets(text(v.title, "Título", 160));
    const objective = redactSecrets(text(v.objective, "Objetivo", 4000));
    const criteria = redactSecrets(text(v.criteria, "Critérios de aceite", 4000));
    const scenario = choice(v.scenario, Object.keys(SCENARIOS) as Scenario[], "Cenário");
    return transaction(this.db, () => {
      const number = Number(this.db.prepare("SELECT coalesce(max(number),0)+1 AS n FROM runs").get()!.n);
      const id = `R-${String(number).padStart(3, "0")}`;
      this.db.prepare(`INSERT INTO runs (id, project_id, title, objective, criteria, scenario, require_approval, state, node, snapshot, counters, created_at, mode, budget_usd, pace, max_tokens, max_minutes)
        VALUES (?,?,?,?,?,?,?,'PENDING',?,?,?,?,?,?,?,?,?)`)
        .run(id, project.id, title, objective, criteria, scenario, requireApproval ? 1 : 0, active.start, JSON.stringify(snapshot), JSON.stringify({ retries: {}, extra: {} }), now, mode, budgetUsd, pace, limits.maxTokens, limits.maxMinutes);
      this.log(id, "CRIADA", `Fluxo versão ${workflow.version}, com ${frozen.length} ${frozen.length === 1 ? "agente" : "agentes"}. ${snapshot.context.length ? `Documentos do projeto lidos: ${snapshot.context.length}.` : "O projeto não tinha documentos para ler."}`);
      this.checkpoint(id, "Execução criada", active.start);
      return this.get(id);
    });
  }

  /** Both limits are totals of the run, checked at each checkpoint. Null means none. */
  private limits(v: Record<string, unknown>): Pick<Run, "maxTokens" | "maxMinutes"> {
    const read = (value: unknown, label: string, maximum: number) => {
      if (value === undefined || value === null) return null;
      if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > maximum) throw new CatalogError("invalid", `${label}: informe um número inteiro entre 1 e ${maximum}.`);
      return value as number;
    };
    return { maxTokens: read(v.maxTokens, "Limite de tokens", 1_000_000_000), maxMinutes: read(v.maxMinutes, "Limite de tempo", 10_000) };
  }
  /** Pace and limits may change at any moment, even while an agent works. They apply from the next checkpoint. */
  control(id: string, input: unknown): Run {
    const v = record(input, "Controle");
    const run = this.get(id);
    if (TERMINAL.has(run.state)) conflict("A execução já terminou.");
    const pace = choice(v.pace ?? run.pace, PACES, "Ritmo");
    const { maxTokens, maxMinutes } = this.limits({ maxTokens: run.maxTokens, maxMinutes: run.maxMinutes, ...v });
    return transaction(this.db, () => {
      this.db.prepare("UPDATE runs SET pace=?, max_tokens=?, max_minutes=?, version=version+1 WHERE id=?").run(pace, maxTokens, maxMinutes, id);
      if (pace !== run.pace) this.log(id, "RITMO", { etapa: "Vai parar no próximo checkpoint.", decisao: "Vai parar só quando precisar de você.", fim: "Vai seguir sozinha até a aprovação final." }[pace]);
      if (maxTokens !== run.maxTokens || maxMinutes !== run.maxMinutes) this.log(id, "LIMITE", `Tokens: ${maxTokens ?? "sem limite"}. Tempo de trabalho: ${maxMinutes === null ? "sem limite" : `${maxMinutes} min`}.`);
      return this.get(id);
    });
  }
  /** What the run used so far. Waiting for a person does not count as time. */
  used(id: string): Readonly<{ tokens: number; ms: number }> {
    const outputs = this.outputs(id).filter(o => o.kind === "agent" || o.kind === "claude");
    return {
      tokens: outputs.reduce((sum, o) => sum + (o.body.tokens ?? 0), 0),
      ms: this.stages(id).filter(s => s.kind !== "approval").reduce((sum, s) => sum + ((s.finishedAt ?? this.clock()) - s.startedAt), 0),
    };
  }
  private overLimit(run: Run): string | null {
    const used = this.used(run.id);
    if (run.maxTokens !== null && used.tokens >= run.maxTokens) return `O limite de ${run.maxTokens.toLocaleString("pt-BR")} tokens foi atingido. Aumente o limite e retome.`;
    if (run.maxMinutes !== null && used.ms >= run.maxMinutes * 60_000) return `O limite de ${run.maxMinutes} min de trabalho foi atingido. Aumente o limite e retome.`;
    return null;
  }
  /** Median of finished real runs, for the estimate shown before a new one. */
  history(projectId?: string): Readonly<{ runs: number; tokens: number; ms: number; costUsd: number }> | null {
    const done = this.list().filter(r => r.mode === "real" && r.state === "COMPLETED" && (projectId === undefined || r.projectId === projectId)).slice(0, 20);
    if (!done.length) return null;
    const middle = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
    const used = done.map(r => this.used(r.id));
    const cost = done.map(r => this.outputs(r.id).reduce((sum, o) => sum + (o.kind === "agent" || o.kind === "claude" ? o.body.costUsd ?? 0 : 0), 0));
    return { runs: done.length, tokens: middle(used.map(u => u.tokens)), ms: middle(used.map(u => u.ms)), costUsd: middle(cost) };
  }

  /**
   * Walks the graph. The pace is read again at every checkpoint. `false`
   * forces a single step and `true` never stops before a decision.
   */
  async advance(id: string, untilDecision?: boolean): Promise<Run> {
    this.requireAdvance(id);
    return this.exclusive(id, async () => {
      const run = this.get(id);
      const abort = new AbortController();
      if (run.mode === "real") this.working.set(id, abort);
      try {
        await this.engine.walk(run.snapshot.workflow, run.node!, async nodeId => {
          const current = this.get(id);
          if (current.node !== nodeId) throw new Error("Engine and persisted state disagree");
          const automatic = this.decidesAlone(current);
          let next = automatic ? this.decideAlone(current) : null;
          // An approval is only a decision; authorized checks still have to run.
          if (!next || (next.node === nodeId && next.state === "VALIDATING")) next = await this.step(next ?? current, abort.signal);
          if (abort.signal.aborted || TERMINAL.has(next.state) || next.state === "BLOCKED") return null;
          const pace = this.get(id).pace;
          if (next.state === "AWAITING_APPROVAL") return untilDecision !== false && this.decidesAlone(this.get(id)) ? next.node : null;
          // Closing the run or counting a retry is not work to stop before.
          const small = ["finish", "retry"].includes(this.node(next, next.node!).kind);
          return small || (untilDecision ?? pace !== "etapa") ? next.node : null;
        });
      } finally { this.working.delete(id); }
      return this.get(id);
    });
  }
  requireAdvance(id: string): void {
    const run = this.get(id);
    if (run.state === "BLOCKED" || (run.state === "AWAITING_APPROVAL" && !this.decidesAlone(run)) || TERMINAL.has(run.state)) conflict("A execução não avança neste estado.");
    if (this.busy.has(id)) conflict("Outra ação está em andamento nesta execução.");
    if (this.drafts(id).length) conflict("Há comentários seus que ainda não foram enviados. Envie ou apague antes de continuar.");
    if (run.mode === "real") {
      const available = this.real?.availability();
      if (!available?.ready) conflict(available?.reason ?? "A execução real não está disponível.");
    }
  }
  /** Real stages take minutes: the caller gets control back and follows by polling. */
  advanceInBackground(id: string, untilDecision?: boolean): void {
    const work = this.advance(id, untilDecision).catch(error => {
      const run = this.get(id);
      if (TERMINAL.has(run.state) || run.state === "BLOCKED") return;
      const open = this.stages(id).find(s => s.state === "RUNNING");
      transaction(this.db, () => {
        if (open) this.closeStage(open.id, "UNKNOWN", "Interrompida por uma falha do Primorion.");
        this.block(run, `Falha do Primorion: ${error instanceof Error ? error.message : "desconhecida"}`, open?.id ?? null, run.node, open !== undefined);
      });
    });
    this.pending.add(work);
    void work.finally(() => this.pending.delete(work));
  }
  /** Ends the running program and everything it started, and undoes the unfinished stage. */
  stop(id: string): void {
    const abort = this.working.get(id) ?? conflict("Nada está rodando nesta execução.");
    this.log(id, "PARADA", "Interrupção pedida pelo responsável.");
    abort.abort();
  }
  /** Ends whatever is running in every run. Each one undoes its unfinished stage and can be resumed later. */
  stopAll(): number {
    for (const [id, abort] of this.working) { this.log(id, "PARADA", "Interrompida por “Parar os agentes”."); abort.abort(); }
    return this.working.size;
  }
  async shutdownWhenIdle(): Promise<void> { await Promise.allSettled(this.pending); }
  async shutdown(): Promise<void> {
    for (const abort of this.working.values()) abort.abort();
    await this.shutdownWhenIdle();
  }

  // --- Conversation ---

  private say(run: string, author: RunMessage["author"], body: string, stageId: string | null = null, question: number | null = null): void {
    this.db.prepare("INSERT INTO messages (run_id, author, stage_id, question, body, at) VALUES (?,?,?,?,?,?)").run(run, author, stageId, question, body, this.clock());
  }
  /** Answers every open question. The caller then advances the run. */
  async answerQuestions(id: string, input: unknown): Promise<Run> {
    const v = record(input, "Respostas");
    return this.exclusive(id, async () => transaction(this.db, () => {
      const run = this.get(id), asking = this.asking(id);
      if (!asking || !run.resumeNode || run.uncertain) return conflict("Não há pergunta esperando resposta.");
      if (this.drafts(id).length) conflict("Há comentários seus que ainda não foram enviados. Envie ou apague antes de continuar.");
      if (this.checkpoints(id).some(c => !c.intact)) conflict("Um checkpoint foi alterado fora do Primorion. A retomada está bloqueada.");
      if (v.round !== asking.stageId) conflict("As perguntas mudaram desde que a tela foi aberta. Leia as novas antes de responder.");
      const given = Array.isArray(v.answers) ? v.answers : [];
      if (given.length !== asking.questions.length) throw new CatalogError("invalid", "Responda todas as perguntas.");
      given.forEach((body, i) => this.say(id, "voce", redactSecrets(text(body, "Resposta", 2000)), asking.stageId, i));
      this.recordDecision(run, "answers", "answered", `${given.length} ${given.length === 1 ? "resposta" : "respostas"}`, asking.stageId);
      this.log(id, "RESPOSTAS", "Você respondeu às perguntas. A execução continua.");
      const node = this.node(run, run.resumeNode);
      this.update(run, { state: stateFor(node, run), node: node.id, resumeNode: null, blockedReason: null });
      this.checkpoint(id, "Perguntas respondidas", node.id);
      return this.get(id);
    }));
  }
  /** A question of the operator to the AI, between stages. It reads the result and changes nothing. */
  ask(id: string, input: unknown): Run {
    const v = record(input, "Mensagem"), body = redactSecrets(text(v.body, "Mensagem", 4000));
    const run = this.get(id);
    if (run.mode !== "real" || !run.workspace || !this.real) return conflict("A conversa começa quando a execução começar.");
    if (this.isWorking(id) || this.busy.has(id)) return conflict("A IA está trabalhando nesta execução. Espere ela terminar a etapa.");
    if (run.uncertain) return conflict("Reconcilie o efeito incerto antes.");
    // Any ready AI can talk. Approval is for working on the project, and here it only reads.
    const engine = v.ai === undefined ? this.real.ready()[0] : choice(v.ai, AI_IDS, "IA");
    if (!engine) return conflict(this.real.availability().reason);
    const available = this.real.availabilityOf(engine);
    if (!available.ready) return conflict(available.reason);
    const earlier = this.messages(id), abort = new AbortController();
    this.say(id, "voce", body);
    this.busy.add(id); this.working.set(id, abort); this.talking.add(id);
    const work = this.reply(engine, run, earlier, body, abort.signal)
      .catch(error => this.say(id, "harness", abort.signal.aborted ? "Você interrompeu a resposta." : `Não consegui a resposta: ${redactSecrets(error instanceof Error ? error.message : "erro desconhecido").slice(0, 300)}`))
      .finally(() => { this.busy.delete(id); this.working.delete(id); this.talking.delete(id); });
    this.pending.add(work);
    void work.finally(() => this.pending.delete(work));
    return run;
  }
  private async reply(engine: Engine, run: Run, earlier: readonly RunMessage[], body: string, signal: AbortSignal): Promise<void> {
    const outputs = this.outputs(run.id), last = (kind: string) => outputs.findLast(o => o.kind === kind)?.body ?? null;
    const node = run.node ? run.snapshot.workflow.nodes.find(n => n.id === run.node)?.name ?? "" : "";
    const reply = await this.real!.ask(engine, {
      cwd: run.workspace!, schema: { type: "object", properties: { resposta: { type: "string" } }, required: ["resposta"], additionalProperties: false },
      budgetUsd: run.budgetUsd || NO_BUDGET, timeoutMs: 10 * 60_000, signal,
      prompt: talkPrompt({ title: run.title, objective: run.objective, criteria: run.criteria, state: run.state, node, blocked: run.blockedReason, questions: this.questions(run.id), plan: last("plan"), work: last("work"), checks: last("checks"), review: last("review"), talk: earlier.slice(-30), body }),
    });
    this.db.prepare("INSERT INTO stage_outputs (stage_id, run_id, kind, body, at) VALUES (?,?,?,?,?)").run(`${run.id}-conversa`, run.id, "agent", JSON.stringify({ provider: engine, outcome: reply.outcome, detail: reply.detail, model: reply.model, tokens: reply.tokens, costUsd: reply.costUsd, denials: reply.denials, elapsedMs: reply.process.elapsedMs }), this.clock());
    if (reply.process.treeEnded && !TERMINAL.has(run.state)) await this.space(run).restore();
    if (reply.outcome !== "answered") throw new Error(reply.detail);
    this.say(run.id, "ia", String((reply.answer as { resposta?: unknown }).resposta ?? "").trim() || "Sem resposta.");
  }

  // --- Review by the operator ---

  /** The result can be commented and edited while the run is open and nobody is working on it. */
  private reviewable(id: string): Run & { baseCommit: string; candidate: string } {
    const run = this.get(id);
    if (run.mode !== "real" || !run.workspace || !run.baseCommit || !run.candidate || run.candidate === run.baseCommit) return conflict("Ainda não há resultado para revisar.");
    if (TERMINAL.has(run.state)) conflict("Esta execução já terminou. Para mudar algo, crie outra.");
    if (this.isWorking(id)) conflict("Um agente está trabalhando nestes arquivos. Espere ele terminar.");
    if (run.uncertain) conflict("Reconcilie o efeito incerto antes.");
    return run as Run & { baseCommit: string; candidate: string };
  }
  /** The last step that wrote files: it answers the comments, and what comes after it is done again. */
  private writer(run: Run): WorkflowNode {
    const last = this.stages(run.id).findLast(s => s.kind === "agent" && s.state === "SUCCEEDED" && run.snapshot.agents.find(a => a.id === s.agentId)?.permissions.write !== "deny");
    return last ? this.node(run, last.nodeId) : conflict("Nenhuma etapa alterou arquivos ainda.");
  }
  private drafts(id: string): CommentThread[] { return this.comments(id).filter(t => t.state === "draft"); }

  async comment(id: string, input: unknown): Promise<Run> {
    const v = record(input, "Comentário");
    const body = redactSecrets(text(v.body, "Comentário", 4000));
    return this.exclusive(id, async () => {
      const run = this.reviewable(id);
      if (v.candidate !== run.candidate) conflict("O resultado mudou desde que você abriu este comentário. Copie o texto, confira a versão atual e comente de novo.");
      const add = this.db.prepare("INSERT INTO comments (run_id, thread, author, path, line, side, quote, body, sent, at) VALUES (?,?,'voce',?,?,?,?,?,0,?)");
      if (v.thread !== undefined) {
        const thread = this.comments(id).find(t => t.id === v.thread) ?? conflict("Este comentário não existe mais.");
        if (thread.state !== "answered") conflict("Este comentário ainda não foi respondido.");
        add.run(id, thread.id, thread.path, thread.line, thread.side, thread.quote, body, this.clock());
        return run;
      }
      const name = text(v.path, "Arquivo", 1000);
      const side = choice(v.side ?? "after", ["before", "after"] as const, "Lado");
      const file = await this.space(run).file(run.baseCommit, name) ?? conflict("Este arquivo não faz parte das alterações.");
      let quote = "";
      if (v.line !== undefined && v.line !== null) {
        const lines = (side === "after" ? file.after : file.before)?.split(/\r?\n/) ?? [];
        if (!Number.isInteger(v.line) || lines[(v.line as number) - 1] === undefined) conflict("Esta linha não existe no arquivo.");
        quote = lines[(v.line as number) - 1]!.slice(0, 500);
      }
      transaction(this.db, () => {
        const next = Number(this.db.prepare("SELECT coalesce(max(id),0)+1 AS n FROM comments").get()!.n);
        const { lastInsertRowid } = add.run(id, next, name, (v.line as number | undefined) ?? null, side, quote, body, this.clock());
        this.db.prepare("UPDATE comments SET thread=? WHERE id=?").run(lastInsertRowid, lastInsertRowid);
      });
      return run;
    });
  }
  /** Only what was not sent yet can be taken back. */
  async uncomment(id: string, input: unknown): Promise<Run> {
    const v = record(input, "Comentário");
    return this.exclusive(id, async () => {
      const { changes } = this.db.prepare("DELETE FROM comments WHERE run_id=? AND id=? AND outcome IS NULL AND sent=0").run(id, Number(v.id));
      return changes ? this.get(id) : conflict("Este comentário já foi enviado e fica no histórico.");
    });
  }
  /** Hands every comment to the agent that wrote. The caller then advances the run. */
  async send(id: string): Promise<Run> {
    return this.exclusive(id, async () => transaction(this.db, () => {
      const run = this.reviewable(id), drafts = this.drafts(id);
      if (!drafts.length) conflict("Não há comentário para enviar.");
      if (this.asking(id)) conflict("Responda às perguntas da IA antes de enviar comentários.");
      if (this.checkpoints(id).some(c => !c.intact)) conflict("Um checkpoint foi alterado fora do Primorion. A retomada está bloqueada.");
      const node = this.writer(run), count = `${drafts.length} ${drafts.length === 1 ? "comentário enviado" : "comentários enviados"}`;
      this.db.prepare("UPDATE comments SET sent=1 WHERE run_id=? AND outcome IS NULL").run(id);
      this.recordDecision(run, "comments", "sent", `${count}: ${drafts.map(t => t.path).filter((p, i, all) => all.indexOf(p) === i).join(", ")}`.slice(0, 1000), null);
      this.log(id, "COMENTÁRIOS", `${count} para “${node.name}”.`);
      this.update(run, { state: stateFor(node, run), node: node.id, resumeNode: null, blockedReason: null });
      this.checkpoint(id, count.replace(/^./, c => c.toUpperCase()), node.id);
      return this.get(id);
    }));
  }
  /** The operator's own change. It is a new version: tests, review and approvals of the previous one stop counting. */
  async edit(id: string, input: unknown): Promise<Run> {
    const v = record(input, "Edição");
    const name = text(v.path, "Arquivo", 1000);
    if (typeof v.content !== "string" || v.content.length > 1_000_000) throw new CatalogError("invalid", "Conteúdo inválido ou grande demais.");
    const content = v.content;
    return this.exclusive(id, async () => {
      const run = this.reviewable(id), space = this.space(run), node = this.writer(run);
      if (this.asking(id)) conflict("Responda às perguntas da IA antes de editar.");
      if (v.candidate !== run.candidate) conflict("O resultado mudou desde que a tela foi aberta. Recarregue antes de editar.");
      if (await space.head() !== run.candidate) conflict("A cópia de trabalho mudou fora do Primorion.");
      await space.restore();
      let changed = false;
      try {
        await space.write(run.baseCommit, name, content);
        ({ changed } = await space.commit(`${id}: ${name} editado pelo responsável`));
      } catch (error) { await space.restore(); return conflict(error instanceof Error ? error.message : "Não foi possível salvar."); }
      if (!changed) return conflict("Nada mudou no arquivo.");
      const candidate = await space.head();
      return transaction(this.db, () => {
        const current = this.get(id);
        const stageId = this.openStage(current, node, null);
        this.closeStage(stageId, "SUCCEEDED", `Editado por você: ${name}`);
        this.update(current, { candidate });
        this.recordDecision(this.get(id), "edit", "changed", name, stageId);
        this.log(id, "EDIÇÃO", `Você editou ${name}. O que vem depois da escrita será feito de novo.`, stageId);
        const target = nextNode(current.snapshot.workflow, node.id, "success");
        const next = target ? this.node(current, target) : node;
        this.update(this.get(id), { state: stateFor(next, current), node: next.id, resumeNode: null, blockedReason: null });
        this.checkpoint(id, "Edição do responsável", next.id);
        return this.get(id);
      });
    });
  }

  async decide(id: string, input: unknown): Promise<Run> {
    const v = record(input, "Decisão");
    const approved = choice(v.decision, ["approved", "rejected"] as const, "Decisão") === "approved";
    const reason = redactSecrets(text(v.reason, "Motivo", 1000));
    return this.exclusive(id, async () => {
      const waiting = this.get(id);
      const exposed = approved && waiting.state === "AWAITING_APPROVAL" && waiting.node && this.node(waiting, waiting.node).kind === "approval" ? await this.exposed(waiting) : null;
      if (exposed) conflict(`Este resultado não pode ser aprovado. ${exposed}`);
      return transaction(this.db, () => {
      const run = this.get(id);
      if (run.state !== "AWAITING_APPROVAL" || !run.node) return conflict("Não há aprovação pendente nesta execução.");
      if (v.fingerprint !== this.fingerprint(run)) conflict("O resultado mudou desde que a tela foi aberta. Revise de novo.");
      if (approved && this.drafts(id).length) conflict("Há comentários seus que ainda não foram enviados. Envie ou apague antes de aprovar.");
      return this.applyDecision(run, approved, reason, false);
      });
    });
  }
  /** The approval of the result is always of a person, whatever the pace. */
  private decidesAlone(run: Run): boolean {
    return run.state === "AWAITING_APPROVAL" && run.pace === "fim" && !isFinalApproval(run.snapshot.workflow, run.node);
  }
  /** Only with the pace “fim”, chosen by the operator. Recorded apart from human decisions. */
  private decideAlone(run: Run): Run {
    if (!this.decidesAlone(run)) return conflict("Esta execução espera a sua decisão.");
    return transaction(this.db, () => this.applyDecision(this.get(run.id), true, "Você escolheu seguir até o fim sem perguntar.", true));
  }
  private applyDecision(run: Run, approved: boolean, reason: string, automatic: boolean): Run {
      const id = run.id;
      const node = this.node(run, run.node!);
      const suffix = automatic ? "-auto" : "";
      if (node.kind === "gate") {
        this.recordDecision(run, `checks${suffix}`, approved ? "approved" : "rejected", reason, null);
        this.log(id, "AUTORIZAÇÃO", `${automatic ? "Automática. " : ""}${approved ? "Verificações autorizadas" : "Verificações negadas"} para ${shortState(run.candidate ?? "")}: ${reason}`);
        if (!approved) return this.block(run, "Você não autorizou rodar as verificações.", null, this.lastAuthor(run.id), false);
        this.update(run, { state: "VALIDATING" });
        return this.get(id);
      }
      const stageId = this.openStage(run, node, null);
      this.closeStage(stageId, approved ? "SUCCEEDED" : "REJECTED", reason);
      this.recordDecision(run, `approval${suffix}`, approved ? "approved" : "rejected", reason, stageId);
      this.log(id, "APROVAÇÃO", automatic ? `Automática, sem ninguém olhar o resultado. ${reason}` : `${approved ? "Aprovada" : "Negada"} pelo responsável: ${reason}`, stageId);
      const next = this.follow(run, node, approved ? "success" : "failure", approved ? null : "Aprovação humana negada.");
      // After a person approves, only the closing check is left; there is no reason to ask again.
      return !automatic && next.state === "VERIFYING" ? this.finish(next) : next;
  }

  /** The operator states what the evidence showed about an uncertain effect. */
  async reconcile(id: string, input: unknown): Promise<Run> {
    const v = record(input, "Reconciliação");
    const finding = choice(v.finding, ["applied", "not-applied"] as const, "Constatação");
    const evidence = redactSecrets(text(v.evidence, "Evidência", 2000));
    return this.exclusive(id, async () => {
      const before = this.get(id);
      if (before.state !== "BLOCKED" || !before.uncertain) conflict("Não há efeito incerto para reconciliar.");
      let candidate = before.candidate;
      if (before.workspace && this.real) {
        // The statement is applied to the run's own folder, so the next stage starts from a known commit.
        const space = this.space(before);
        if (finding === "applied") await space.commit(`${id}: resultado confirmado pelo responsável`);
        else await space.restore();
        candidate = await space.head();
      }
      return transaction(this.db, () => {
      const run = this.get(id);
      this.grants.revokeRun(id);
      this.leases.releaseRun(id, `reconciled-${finding}`, this.clock());
      const applied = finding === "applied";
      const next = applied && run.resumeNode ? nextNode(run.snapshot.workflow, run.resumeNode, "success") : run.resumeNode;
      this.recordDecision(run, "reconciliation", finding, evidence, null);
      this.log(id, "RECONCILIAÇÃO", `${applied ? "Efeito confirmado; a etapa não será repetida" : "Efeito não aplicado; a etapa pode ser refeita"}. Evidência: ${evidence}`);
      this.update(run, { uncertain: false, resumeNode: next, candidate, blockedReason: "Efeito reconciliado. Retomada aguarda autorização." });
      this.checkpoint(id, "Efeito reconciliado", next);
      return this.get(id);
      });
    });
  }

  async resume(id: string, input: unknown): Promise<Run> {
    const v = record(input, "Retomada");
    const reason = redactSecrets(text(v.reason, "Motivo", 1000));
    return this.exclusive(id, async () => transaction(this.db, () => {
      const run = this.get(id);
      if (run.state !== "BLOCKED") conflict("Só uma execução bloqueada pode ser retomada.");
      if (run.uncertain) conflict("Reconcilie o efeito incerto antes de retomar.");
      if (this.asking(id)) conflict("A IA fez perguntas. Responda para continuar.");
      const points = this.checkpoints(id);
      if (points.some(c => !c.intact)) conflict("Um checkpoint foi alterado fora do Primorion. A retomada está bloqueada.");
      let target = run.resumeNode;
      if (v.checkpoint !== undefined && v.checkpoint !== null) {
        const point = points.find(c => c.sequence === v.checkpoint);
        if (!point?.nextNode || ["pause", "finish", "approval"].includes(this.node(run, point.nextNode).kind)) {
          return conflict("Este checkpoint não é um ponto de retomada.");
        }
        target = point.nextNode;
      }
      if (!target) return conflict("Não há ponto seguro de retomada. Inicie uma nova execução.");
      const node = this.node(run, target);
      // The exhausted counter is kept; the operator grants exactly one more round.
      const extra = { ...run.counters.extra };
      for (const retry of run.snapshot.workflow.nodes.filter(n => n.kind === "retry")) {
        if ((run.counters.retries[retry.id] ?? 0) >= retry.retries + (extra[retry.id] ?? 0)) extra[retry.id] = (extra[retry.id] ?? 0) + 1;
      }
      this.recordDecision(run, "resume", target, reason, null);
      this.log(id, "RETOMADA", `Autorizada a partir de “${node.name}”: ${reason}`);
      this.update(run, { state: stateFor(node, run), node: target, resumeNode: null, blockedReason: null, counters: { ...run.counters, extra } });
      return this.get(id);
    }));
  }

  /** Projects without Git: copies the approved result to the project's folder. */
  async apply(id: string, input: unknown): Promise<Run> {
    const v = record(input, "Aplicação");
    return this.exclusive(id, async () => {
      const run = this.get(id);
      const targets = plainTargets(run);
      if (run.state !== "COMPLETED" || !targets.length || !run.baseCommit || !run.candidate) return conflict("Só o resultado aprovado de um projeto sem Git pode ser aplicado.");
      if (this.decisions(id).some(d => d.kind === "apply")) conflict("O resultado já foi aplicado.");
      if (v.fingerprint !== this.fingerprint(run)) conflict("O resultado mudou desde que a tela foi aberta. Revise de novo.");
      const count = await applyToFolders(targets.map(t => ({ root: t.path, repository: t.repository, base: commitOf(run.baseCommit!, t.slug), candidate: commitOf(run.candidate!, t.slug) })));
      transaction(this.db, () => {
        const summary = `${count} ${count === 1 ? "arquivo alterado" : "arquivos alterados"}`;
        this.recordDecision(run, "apply", "applied", `${summary} em ${targets.map(t => t.path).join(", ")}`, null);
        this.log(id, "APLICADA", `Resultado copiado para ${targets.length > 1 ? "as pastas" : "a pasta"} do projeto: ${summary}.`);
      });
      return this.get(id);
    });
  }

  async cancel(id: string, input: unknown): Promise<Run> {
    const reason = redactSecrets(text(record(input, "Cancelamento").reason, "Motivo", 1000));
    return this.exclusive(id, async () => transaction(this.db, () => {
      const run = this.get(id);
      if (TERMINAL.has(run.state)) conflict("A execução já terminou.");
      if (run.uncertain) conflict("Reconcilie o efeito incerto antes de cancelar.");
      this.grants.revokeRun(id);
      this.leases.releaseRun(id, "cancelled", this.clock());
      this.recordDecision(run, "cancel", "cancelled", reason, null);
      this.log(id, "CANCELADA", reason);
      this.update(run, { state: "CANCELLED", finishedAt: this.clock(), blockedReason: null });
      return this.get(id);
    }));
  }

  /** Call once at startup, before serving requests. Never replays work. */
  recover(): number {
    return transaction(this.db, () => {
      const interrupted = new Map(this.store.recoverInterrupted(this.clock()).map(a => [a.attempt.runId, a]));
      const running = this.stages().filter(s => s.state === "RUNNING");
      for (const stage of running) this.closeStage(stage.id, "UNKNOWN", "Interrompida pelo encerramento do Primorion.");
      for (const runId of new Set([...interrupted.keys(), ...running.map(s => s.runId)])) {
        const run = this.get(runId);
        // An attempt may have settled just before the crash; its result was not applied to the run.
        this.block(run, "O Primorion foi encerrado durante a etapa. Verifique o efeito antes de retomar.", null, run.node, true);
        this.incident(run, "restart", "Execução interrompida", "O Primorion foi encerrado durante uma etapa ativa.", "high");
      }
      // Runs concluded before the Primorion closed these by itself.
      for (const run of this.list()) if (run.state === "COMPLETED") this.incidents.overcome(run.id, `${run.id} terminou com todas as etapas concluídas.`);
      return interrupted.size;
    });
  }

  fingerprint(run: Run): string {
    return sha(JSON.stringify([run.id, run.node, run.candidate, this.decisions(run.id).length, this.checkpoints(run.id)[0]?.sequence ?? 0, this.stages(run.id).map(s => [s.id, s.state, s.tests])]));
  }

  report(id: string): string {
    const { run, stages, decisions, outputs } = this.detail(id);
    const real = run.mode === "real";
    const cost = outputs.filter(o => o.kind === "agent" || o.kind === "claude").reduce((sum, o) => sum + (o.body.costUsd ?? 0), 0);
    const project = this.catalog.project(run.projectId);
    const time = (at: number | null) => at === null ? "—" : new Date(at).toISOString();
    return [
      `# ${run.id}: ${run.title}`, "",
      real ? plainTargets(run).length ? `> Execução real com ${agentsUsed(stages)}, em uma cópia do projeto. ${decisions.some(d => d.kind === "apply") ? "O resultado foi aplicado na pasta do projeto." : "A pasta do projeto não foi alterada."}` : `> Execução real com ${agentsUsed(stages)}, em uma branch separada. Nada foi mesclado nem enviado.` : "> Execução simulada. Nenhum agente real foi acionado e nenhum arquivo do projeto foi alterado.", "",
      `- Projeto: ${project.name}`, `- Estado persistido: ${run.state}`, `- Workflow: ${run.snapshot.workflow.name} v${run.snapshot.workflowVersion}`,
      `- Início: ${time(run.startedAt)}`, `- Fim: ${time(run.finishedAt)}`, ...(run.blockedReason ? [`- Bloqueio: ${run.blockedReason}`] : []), "",
      ...(real ? [`- Branch: ${run.branch ?? "—"}`, `- Commit avaliado: ${run.candidate?.replaceAll(";", ", ") ?? "—"}`, ...(run.snapshot.module ? [`- Módulo: ${run.snapshot.module.name}`] : []), ...(run.snapshot.parts ?? []).map(p => `- Pasta ${p.slug}: ${p.path} (${p.write ? "alterada pelo agente" : "só leitura"})`), `- Custo estimado pelo Claude Code: US$ ${cost.toFixed(2)}`, ""] : []),
      "## Objetivo", "", run.objective, "", "## Critérios de aceite", "", run.criteria, "", "## Etapas", "",
      "| Etapa | Rodada | Agente | Provedor | Resultado | Testes |", "| --- | --- | --- | --- | --- | --- |",
      ...stages.map(s => `| ${cell(s.name)} | ${s.visit} | ${s.agentId ?? "—"} | ${s.provider ?? "—"} | ${s.state} | ${s.tests ? `${s.tests.passed}/${s.tests.total}` : "—"} |`), "",
      "## Decisões", "", ...(decisions.length ? decisions.map(d => `- ${time(d.at)} · ${decisionName(d.kind)}${decisionResult(d.decision)}: ${d.reason}`) : ["Nenhuma."]), "",
      ...(real ? ["## Verificações", "", ...outputs.filter(o => o.kind === "checks").slice(-1).flatMap(o => (o.body as StageChecks).checks.map(c => `- ${c.passed ? "Passou" : "Falhou"}: \`${c.command}\` (${c.detail})`)), "",
        "## Pendências informadas pelos agentes", "", ...(outputs.filter(o => o.kind === "work").slice(-1)[0]?.body.pendencias ?? []).map((p: string) => `- ${p}`), ""] : []),
      "## Limites", "", real ? `${sameReviewer(run, stages) ? "A mesma IA escreveu e revisou, em sessões separadas" : stages.some(s => s.kind === "review") ? "Uma IA escreveu e outra revisou" : "Não houve revisão"}${decisions.some(d => d.kind === "approval") ? "; a decisão final foi humana" : "; ninguém aprovou o resultado"}. As verificações provam só o que os comandos do projeto testam.`
        : "Provedores, testes e revisão desta execução são sintéticos e não comprovam os critérios de aceite.", "",
    ].join("\n");
  }

  // --- Engine ---

  /** A result is concluded only after all of it was searched for credentials, even in a workflow without tests. */
  private async exposed(run: Run): Promise<string | null> {
    if (run.mode !== "real" || !run.workspace || !run.baseCommit) return null;
    const space = this.space(run);
    try { if (await space.head() !== run.candidate) return "A cópia de trabalho mudou fora do Primorion."; } catch (error) { return error instanceof Error ? error.message : "A cópia de trabalho não pôde ser lida."; }
    return this.real!.exposed(space, run.baseCommit);
  }
  private space(run: Run): RunWorkspace { return new RunWorkspace(this.real!.workspaces, run.workspace!, run.branch, workspaceParts(run)); }

  private async exclusive<T>(id: string, fn: () => Promise<T>): Promise<T> {
    if (this.busy.has(id)) return conflict("Outra ação está em andamento nesta execução.");
    this.busy.add(id);
    try { return await fn(); } finally { this.busy.delete(id); }
  }

  private node(run: Run, id: string): WorkflowNode {
    const found = run.snapshot.workflow.nodes.find(n => n.id === id);
    if (!found) throw new Error("Run points to a node outside its snapshot");
    return found;
  }

  private async step(run: Run, signal: AbortSignal): Promise<Run> {
    const node = this.node(run, run.node!);
    if (run.state === "PENDING" || (run.mode === "real" && !run.workspace)) {
      let place: Partial<Run> = {};
      if (run.mode === "real") {
        const branch = `harness/${run.id.toLowerCase()}-${slugify(run.title)}`;
        try {
          for (const part of run.snapshot.parts ?? [{ path: run.snapshot.rootPath!, repository: run.snapshot.repository }]) if (part.repository) await snapshotFolder(part.path, part.repository);
          const created = await RunWorkspace.create(this.real!.workspaces, `${run.projectId}-${run.id}`, branch, workspaceParts(run));
          place = { workspace: created.workspace.folder, branch, baseCommit: created.base, candidate: created.base };
        } catch (error) {
          return transaction(this.db, () => this.block(run, `Não foi possível preparar o trabalho: ${error instanceof Error ? error.message : "erro desconhecido"}`, null, run.node, false));
        }
        this.log(run.id, "BRANCH", `Trabalho isolado em ${branch}, a partir de ${shortState(place.baseCommit!)}.`);
      }
      this.update(run, { state: stateFor(node, run), startedAt: this.clock(), ...place });
      this.log(run.id, "INÍCIO", `Execução ${run.mode === "real" ? "real" : "simulada"} iniciada em “${node.name}”.`);
      run = this.get(run.id);
    }
    if (node.kind === "retry") {
      return transaction(this.db, () => {
        const used = run.counters.retries[node.id] ?? 0;
        const limit = node.retries + (run.counters.extra[node.id] ?? 0);
        const repairTarget = nextNode(run.snapshot.workflow, node.id, "success");
        if (used >= limit) {
          this.log(run.id, "RETRY", `Limite atingido: ${used} de ${limit} tentativas de correção.`);
          return this.follow(run, node, "failure", `Limite de ${limit} tentativas de correção atingido.`, repairTarget);
        }
        this.log(run.id, "RETRY", `Correção ${used + 1} de ${limit}.`);
        this.update(run, { counters: { ...run.counters, retries: { ...run.counters.retries, [node.id]: used + 1 } } });
        return this.follow(this.get(run.id), node, "success", null);
      });
    }
    if (node.kind === "finish") {
      const exposed = await this.exposed(run);
      return transaction(this.db, () => exposed ? this.block(run, `Conclusão recusada. ${exposed}`, null, this.lastAuthor(run.id), false) : this.finish(run));
    }
    const over = node.kind === "agent" || node.kind === "review" ? this.overLimit(run) : null;
    if (over) return transaction(this.db, () => this.block(run, over, null, node.id, false));
    if (node.kind === "agent" || node.kind === "gate" || node.kind === "review") return this.runStage(run, node, node.kind, signal);
    throw new Error(`Node ${node.kind} is entered, not executed`);
  }

  private async runStage(run: Run, node: WorkflowNode, kind: "agent" | "gate" | "review", signal: AbortSignal): Promise<Run> {
    const real = run.mode === "real";
    const agent = run.snapshot.agents.find(a => a.id === node.agentId)!;
    const writes = kind === "agent" && agent.permissions.write !== "deny";
    const previous = this.stages(run.id);
    const stageId = this.openStage(run, node, agent.id);
    const visit = previous.filter(s => s.nodeId === node.id).length + 1;
    const instanceId = `${run.id}-${agent.id}`;
    const actionRef = `${stageId}-resultado`;
    const required: Capability[] = kind === "review" ? ["read", "review"] : kind === "gate" ? ["read", "tools"] : writes ? ["read", "write"] : ["read"];
    // The provider that wrote (or may have written) the candidate cannot review it.
    const authors = new Set(previous.filter(s => s.kind === "agent" && s.state !== "FAILED" &&
      run.snapshot.agents.find(a => a.id === s.agentId)?.permissions.write !== "deny").map(s => s.provider));
    const bindings = real ? kind === "gate" ? [localBinding("harness", null)] : this.realBindings(agent, kind, authors) : agent.bindings.map((b, index): ProviderBinding => ({
      id: `${agent.id}-${b.provider}`, providerId: `mock-${b.provider}`, account: { id: `conta-${b.provider}`, quotaGroupRef: `cota-${b.provider}` },
      configuredModel: b.model || null, environmentRef: "simulation", destinationRef: `simulated-${b.provider}`, overrideRef: null, priority: index + 1,
    }));
    const snapshotId = `${stageId}-snapshot`;
    this.store.putSnapshot(captureExecutionSnapshot({
      id: snapshotId, runId: run.id, stageId, projectRef: run.projectId, agentInstanceId: instanceId,
      definition: {
        id: agent.id, revision: String(agent.version), role: agent.role, instructionRefs: [`agent-${agent.id}-v${agent.version}`],
        skillRefs: agent.skills, mcpRefs: agent.mcps, scopeRef: `scope-${run.projectId}`, requiredCapabilities: required,
      },
      routingPolicyRevision: "ordered-bindings-v1", eligibleBindings: bindings,
    }));
    const verified = previous.filter(s => s.state === "SUCCEEDED" && s.agentId).map(s => `${s.id}-resultado`);
    const gaveUp: string[] = [];
    const contextRefs = run.snapshot.context.map(c => c.name);
    const refused: string[] = [];
    let ordinal = 0;

    for (const binding of bindings) {
      const provider = binding.providerId.replace(/^mock-/, "");
      const label = PROVIDER_LABEL[provider as ProviderName] ?? "Primorion";
      if (!real && kind === "review" && authors.has(provider)) { refused.push(`${label}: autor do resultado`); continue; }
      if (ordinal >= MAX_ATTEMPTS) break;
      if (!real && this.get(run.id).usageUnits >= USAGE_BUDGET) { refused.push("orçamento de uso esgotado"); break; }
      const attemptId = `${stageId}-t${ordinal + 1}`;
      const now = this.clock();
      const reservation = this.leases.acquire({
        runId: run.id, stageId, attemptId, accountId: binding.account.id, quotaGroup: binding.account.quotaGroupRef, ttlMs: node.timeoutS * 1000 + LEASE_MARGIN_MS,
      }, now);
      if (reservation.kind === "refused") { refused.push(`${label}: capacidade em uso`); continue; }
      ordinal += 1;
      const lease = reservation.lease;
      const attempt = { id: attemptId, runId: run.id, stageId, snapshotId, bindingId: binding.id, ordinal, lease };
      const grantRef = `${attemptId}-grant`;
      this.grants.issue({
        ref: grantRef, state: "granted", runId: run.id, stageId, snapshotId, agentInstanceId: instanceId, bindingId: binding.id,
        scopeRef: `scope-${run.projectId}`, allowedContextRefs: contextRefs, allowedActionRefs: [...verified, actionRef], expiresAtMs: lease.expiresAtMs,
      });
      this.db.prepare("UPDATE stages SET provider=? WHERE id=?").run(provider, stageId);
      this.log(run.id, "ETAPA", `${node.name}: ${agent.name} via ${label}${real ? "" : " (simulado)"}, tentativa ${ordinal}.`, stageId);

      const known = <T>(value: T): Observation<T> => ({ state: "known", value, origin: { kind: "synthetic", sourceRef: "simulation-health", observedAtMs: now } });
      const executor = real ? await this.realProvider(run, node, kind, writes, stageId, actionRef, agent, provider as Engine) : null;
      const report: AttemptReport = await this.orchestrator.runAttempt(
        executor ?? simulatedProvider(binding.providerId, actionRef, { scenario: run.scenario, kind, writes, visit, priorAttempts: ordinal - 1 }, now),
        {
          snapshotId, attempt, agent: { instanceId, definitionId: agent.id, definitionRevision: String(agent.version), role: agent.role },
          selectedBindingId: binding.id, authorizationRef: grantRef,
          health: {
            bindingId: binding.id, availability: known<"available">("available"),
            capabilities: Object.fromEntries(required.map(c => [c, known<"supported">("supported")])),
            remainingQuota: unknown(), quotaResetAtMs: unknown(), concurrencyCapacity: unknown(),
          },
          continuation: { scopeRef: `scope-${run.projectId}`, checkpointRef: null, planRef: null, contextRefs, evidenceRefs: [], verifiedActionRefs: verified, pendingActionRefs: [actionRef], uncertainActionRefs: [] },
          limits: {
            attempts: { allocated: ordinal, maximum: MAX_ATTEMPTS }, wallTimeMs: { kind: "bounded", remaining: node.timeoutS * 1000 },
            usage: real ? { unit: "tokens", limit: { kind: "not-configured" } } : { unit: "unidade-simulada", limit: { kind: "bounded", remaining: USAGE_BUDGET - this.get(run.id).usageUnits } },
          },
        },
        { signal },
      );

      if (report.kind === "settled" && report.outcome?.kind === "observed" && report.outcome.result.usage.state === "known") {
        this.db.prepare("UPDATE runs SET usage_units=usage_units+? WHERE id=?").run(report.outcome.result.usage.value.amount, run.id);
      }
      if (report.kind === "settled" && report.state === "cancelled") {
        this.leases.release(lease.id, "cancelled-reconciled", this.clock());
        return transaction(this.db, () => {
          this.closeStage(stageId, "FAILED", "Interrompida; o trabalho incompleto foi desfeito");
          return this.block(run, "Você interrompeu a etapa. O trabalho incompleto foi desfeito.", stageId, node.id, false);
        });
      }
      if (report.kind === "settled" && report.state === "failed") {
        const failure = report.outcome?.kind === "observed" && report.outcome.result.status === "failed" ? report.outcome.result.failure.kind : "unknown";
        this.leases.release(lease.id, "failed-reconciled", this.clock());
        this.log(run.id, "FALHA", `${label}: ${executor?.state.problem || (failure === "limit" ? "limite de uso atingido" : failure)}${real ? " O trabalho incompleto foi desfeito." : " Sem efeito registrado."}`, stageId);
        // The unfinished work was undone, so another provider can start the stage from the same commit.
        if ((failure === "limit" || failure === "transient" || (real && failure === "credential")) && (!real || bindings.indexOf(binding) < bindings.length - 1)) {
          this.incident(run, `${failure}-${provider}`, `${label} indisponível`, `${label} ${failure === "limit" ? "atingiu o limite" : failure === "credential" ? "não está conectado" : "não respondeu"} na etapa ${node.name}.`, "medium");
          gaveUp.push(`${run.projectId}:${failure}-${provider}`);
          refused.push(`${label}: ${failure === "limit" ? "limite atingido" : failure === "credential" ? "sem conexão com a conta" : "não respondeu"}`);
          continue; // Failover: same stage and counters, next authorized binding.
        }
        return transaction(this.db, () => {
          const problem = executor?.state.problem || `falha ${failure}`;
          this.closeStage(stageId, "FAILED", problem);
          if (real) this.incident(run, `${failure}-${node.id}`, `${node.name} não terminou`, problem, "medium");
          return this.block(run, `${node.name}: ${problem}`, stageId, node.id, false);
        });
      }
      const gates = this.gates(attempt, snapshotId, now, instanceId);
      const candidate = executor && report.kind === "settled" && report.state === "awaiting-validation" ? await this.space(run).head() : null;
      const accepted = report.kind === "settled" && report.state === "awaiting-validation" && this.leases.verify(attempt, this.clock())
        ? this.orchestrator.requestStageAcceptance(attemptId, gates) : null;
      if (!accepted?.accepted) {
        const reason = accepted?.reason ?? (report.kind === "settled" ? report.blockedReason : report.reason) ?? "resultado não aceito";
        return transaction(this.db, () => {
          this.closeStage(stageId, "UNKNOWN", `Resultado incerto (${reason}).`);
          this.incident(run, `uncertain-${node.id}`, `Resultado incerto em ${node.name}`, `A tentativa ${attemptId} terminou sem prova do efeito (${reason}).`, "critical");
          return this.block(run, `Não há prova do que ${node.name} alterou. ${executor?.state.problem ? `${executor.state.problem} ` : ""}Reconcilie antes de continuar.`, stageId, node.id, true);
        });
      }
      return transaction(this.db, () => {
        this.leases.release(lease.id, "stage-accepted", this.clock());
        if (candidate) this.update(run, { candidate });
        if (gaveUp.length) {
          const how = `${label} assumiu a etapa ${node.name} e terminou.`;
          this.log(run.id, "TROCA", how, stageId);
          this.incidents.overcome(run.id, how, gaveUp);
        }
        return this.settleStage(run, node, kind, stageId, visit, executor?.state.output ?? null);
      });
    }
    return transaction(this.db, () => {
      this.closeStage(stageId, "FAILED", refused.join("; ") || "Sem provedor elegível");
      const why = kind === "review" && authors.size ? "Nenhum revisor independente disponível" : "Nenhum provedor elegível";
      this.incident(run, `no-binding-${node.id}`, why, `${node.name}: ${refused.join("; ")}.`, "high");
      return this.block(run, `${why} (${refused.join("; ")}).`, stageId, node.id, false);
    });
  }

  /** Verified providers of the agent, in its order. A reviewer that did not write the result goes first. */
  private realBindings(agent: FrozenAgent, kind: "agent" | "review", authors: ReadonlySet<string | null>): ProviderBinding[] {
    const engines = this.real!.engines();
    const usable = agent.bindings.filter(b => engines.includes(b.provider));
    const ordered = kind === "review" ? [...usable.filter(b => !authors.has(b.provider)), ...usable.filter(b => authors.has(b.provider))] : usable;
    return ordered.map((b, index) => ({ ...localBinding(b.provider, b.model || null), priority: index + 1 }));
  }

  /** The description of the screens can be larger than the code. It stays out, so the code is not cut. */
  private async reviewDiff(run: Run) {
    const { files, patch, truncated } = await this.space(run).diff(run.baseCommit!, 2_000_000);
    const code = patch.split(/^(?=diff --git )/m).filter(p => !/^diff --git \S*design\/telas(\.json|\.figcraft|\/)/.test(p)).join("");
    return { files, patch: code.slice(0, 200_000), truncated: truncated || code.length > 200_000 };
  }

  /** Everything one real stage needs. The prompt uses the versions frozen with the run. */
  private async realProvider(run: Run, node: WorkflowNode, kind: "agent" | "gate" | "review", writes: boolean, stageId: string, actionRef: string, agent: FrozenAgent, engine: Engine): Promise<StageProvider> {
    const outputs = this.outputs(run.id);
    const last = <T>(name: string) => (outputs.findLast(o => o.kind === name)?.body ?? null) as T | null;
    const checks = last<StageChecks>("checks");
    const project = this.catalog.project(run.projectId);
    const comments = this.comments(run.id).filter(t => t.state !== "draft");
    const mine = writes ? comments.filter(t => t.state === "waiting").map(t => t.id) : [];
    const input: PromptInput = {
      agent, project, title: run.title, objective: run.objective, criteria: run.criteria, checks: run.snapshot.checks ?? [], deliver: run.snapshot.deliver ?? null, parts: run.snapshot.parts ?? [], module: run.snapshot.module ?? null, terminal: engine === "codex", checked: run.snapshot.workflow.nodes.some(n => n.kind === "gate"),
      skills: run.snapshot.skills.filter(s => agent.skills.includes(s.id)).map(s => this.catalog.history("skill", s.id).find(h => h.version === s.version)!.body),
      plan: last<StagePlan>("plan"), work: last<StageWork>("work"), review: last<StageReview>("review"),
      failedChecks: checks && checks.commit === run.candidate && checks.checks.some(c => !c.passed) ? checks : null,
      comments, mine, talk: this.messages(run.id),
      design: null, diff: kind === "review" ? await this.reviewDiff(run) : null,
    };
    const drawn = last<{ folder: string; images: string[] }>("design"), folder = this.real!.designFolder(this.space(run));
    const design = agent.design && writes ? { folder, mine: true, images: [] } : drawn ? { ...drawn, mine: false } : null;
    const task = kind === "gate" ? "checks" : kind === "review" ? "review" : writes ? "work" : "plan";
    return this.real!.provider({
      task, engine, actionRef, workspace: this.space(run), base: run.baseCommit!, commitMessage: `${run.id}: ${run.title}`,
      prompt: task === "checks" ? "" : { plan: planPrompt, work: workPrompt, review: reviewPrompt }[task]({ ...input, design }),
      design: design?.mine ? drawingPrompt(folder) : null,
      model: agent.bindings.find(b => b.provider === engine)?.model || null, budgetUsd: run.budgetUsd || NO_BUDGET, timeoutMs: node.timeoutS * 1000, checks: plannedChecks(run), comments: mine, candidate: run.candidate,
      documentsOnly: run.snapshot.deliver === "documentos" && !run.snapshot.workflow.nodes.some(n => n.kind === "gate"),
      record: (name, body) => { this.db.prepare("INSERT INTO stage_outputs (stage_id, run_id, kind, body, at) VALUES (?,?,?,?,?)").run(stageId, run.id, name, JSON.stringify(body), this.clock()); },
    });
  }

  private settleStage(run: Run, node: WorkflowNode, kind: "agent" | "gate" | "review", stageId: string, visit: number, output: StageOutput | null): Run {
    const real = run.mode === "real";
    const note = real ? "" : " (sintético)";
    if (real && !output) throw new Error("Accepted stage without output");
    if (kind === "gate") {
      const results = real ? (output as StageChecks).checks : [];
      // The credential check only shows up when it found something.
      const expected = Math.max(run.snapshot.checks?.length ?? 0, results.length);
      const passes = results.filter(c => c.passed).length;
      const tests: TestTotals = real ? { total: expected, passed: passes, failed: results.length - passes, pending: expected - results.length } : simulatedTests(run.scenario, visit);
      this.db.prepare("UPDATE stages SET tests=? WHERE id=?").run(JSON.stringify(tests), stageId);
      const passed = tests.total > 0 && tests.passed === tests.total;
      const summary = `${tests.passed} de ${tests.total} ${real ? "verificações" : "testes"} passaram`;
      this.closeStage(stageId, passed ? "SUCCEEDED" : "FAILED", summary);
      this.log(run.id, "VALIDAÇÃO", `${summary}${note}.`, stageId);
      if (!passed) this.incident(run, `tests-${node.id}`, real ? "Verificação falhou" : `Testes falharam em ${node.name}`, real ? results.filter(c => !c.passed).map(c => `${c.command}: ${c.detail}`).join("; ") : `${tests.failed} de ${tests.total} testes falharam.`, "high");
      return this.follow(run, node, passed ? "success" : "failure", passed ? null : summary);
    }
    if (kind === "review") {
      const review = output as StageReview | null;
      const approved = real ? review!.decisao === "aprovado" && !review!.achados.some(a => a.gravidade === "bloqueante") : simulatedReviewApproves(run.scenario, visit);
      this.closeStage(stageId, approved ? "SUCCEEDED" : "REJECTED", approved ? "Aprovada" : "Mudanças solicitadas");
      this.log(run.id, "REVISÃO", `${approved ? "Revisão aprovada" : "Revisor pediu mudanças"}${real ? `: ${review!.resumo.slice(0, 300)}` : note + "."}`, stageId);
      const author = this.lastAuthor(run.id);
      if (!approved) this.incident(run, `review-${node.id}`, "Revisão reprovada", "O revisor independente pediu mudanças.", "medium");
      return this.follow(run, node, !approved ? "failure" : run.requireApproval ? "human" : "success", approved ? null : "Revisão independente reprovada.", author);
    }
    if (real) this.answer(run, output as StageWork, stageId);
    this.closeStage(stageId, "SUCCEEDED", real ? (output as StagePlan | StageWork).resumo.slice(0, 300) : "Resultado aceito com evidência sintética");
    const asked = real ? (output as StagePlan | StageWork).perguntas?.length ?? 0 : 0;
    if (asked && this.rounds(run.id) < QUESTION_ROUNDS) {
      // A plan goes on from the next step; whoever was writing still has to finish.
      const writes = run.snapshot.agents.find(a => a.id === node.agentId)?.permissions.write !== "deny";
      return this.block(run, asked === 1 ? "A IA tem uma pergunta antes de seguir." : `A IA tem ${asked} perguntas antes de seguir.`, stageId, writes ? node.id : nextNode(run.snapshot.workflow, node.id, "success"), false);
    }
    return this.follow(run, node, "success", null);
  }

  /** Each comment gets the agent's answer. One it skipped goes back to the operator, who decides whether to insist. */
  private answer(run: Run, work: StageWork, stageId: string): void {
    const agent = run.snapshot.agents.find(a => a.id === this.stages(run.id).find(s => s.id === stageId)?.agentId);
    if (agent?.permissions.write === "deny") return;
    for (const t of this.comments(run.id).filter(t => t.state === "waiting")) {
      const reply = work.respostas?.findLast(r => r.comentario === t.id && ["corrigido", "mantido"].includes(r.decisao));
      if (reply) this.db.prepare("INSERT INTO comments (run_id, thread, author, path, line, side, quote, body, outcome, sent, at) VALUES (?,?,?,?,?,?,?,?,?,1,?)")
        .run(run.id, t.id, agent?.name ?? "agente", t.path, t.line, t.side, t.quote, reply.texto, reply.decisao, this.clock());
      else {
        this.db.prepare("UPDATE comments SET sent=0 WHERE id=?").run(t.messages.at(-1)!.id);
        this.log(run.id, "COMENTÁRIOS", `O comentário em ${t.path} ficou sem resposta e voltou para você.`, stageId);
      }
    }
  }

  /** Take an edge and enter the next node, saving a checkpoint at the boundary. */
  private follow(run: Run, from: WorkflowNode, on: "success" | "failure" | "human", reason: string | null, resumeNode: string | null = null): Run {
    const target = nextNode(run.snapshot.workflow, from.id, on);
    if (!target) return this.block(run, `“${from.name}” não tem saída para esta condição.`, null, from.id, false);
    const node = this.node(run, target);
    if (node.kind === "pause") {
      const author = resumeNode ?? this.lastAuthor(run.id);
      return this.block(run, reason ?? "Execução pausada pelo workflow.", null, author, false, target);
    }
    this.checkpoint(run.id, `${from.name} → ${node.name}`, target);
    this.update(run, { state: stateFor(node, run), node: target });
    if (node.kind === "gate" && stateFor(node, run) === "AWAITING_APPROVAL") this.log(run.id, "AUTORIZAÇÃO", "Aguardando você autorizar as verificações deste resultado.");
    if (node.kind === "approval") this.log(run.id, "APROVAÇÃO", "Aguardando decisão humana.");
    return this.get(run.id);
  }

  private lastAuthor(runId: string): string | null {
    return this.stages(runId).findLast(s => s.kind === "agent" && s.state === "SUCCEEDED")?.nodeId ?? null;
  }

  private finish(run: Run): Run {
    const stages = this.stages(run.id);
    const nodes = run.snapshot.workflow.nodes;
    const lastOf = (kind: string) => nodes.filter(n => n.kind === kind).flatMap(n => stages.filter(s => s.nodeId === n.id).slice(-1));
    const lastAuthor = stages.findLastIndex(s => s.kind === "agent" && s.state !== "FAILED");
    const missing: string[] = [];
    const current = (kind: string, label: string) => {
      const last = lastOf(kind);
      // Evidence older than the last change is stale and does not count.
      if (!last.length || last.some(s => s.state !== "SUCCEEDED" || stages.findIndex(x => x.id === s.id) < lastAuthor)) missing.push(label);
    };
    // A step the operator switched off is not in the frozen graph, so it is not demanded.
    const has = (kind: string) => nodes.some(n => n.kind === kind);
    if (has("gate")) current("gate", "validação aprovada da última alteração");
    if (has("review")) current("review", "revisão aprovada da última alteração");
    if (run.requireApproval) {
      // An approval in the middle, such as the one of the design, is not undone by the work that comes after it.
      const author = stages[lastAuthor]?.nodeId, after = author ? reachable(run.snapshot.workflow, author) : new Set<string>();
      const decided = nodes.filter(n => n.kind === "approval").map(n => ({ node: n.id, index: stages.findLastIndex(s => s.nodeId === n.id) }));
      if (decided.some(d => (after.has(d.node) ? d.index < lastAuthor : false) || (d.index >= 0 ? stages[d.index]!.state !== "SUCCEEDED" : after.has(d.node))) || !decided.some(d => d.index >= 0)) missing.push("aprovação humana");
    }
    if (stages.some(s => s.state === "RUNNING") || run.uncertain) missing.push("etapas encerradas");
    if (run.mode === "real" && has("gate")) {
      const checks = this.outputs(run.id).findLast(o => o.kind === "checks")?.body as StageChecks | undefined;
      if (checks?.commit !== run.candidate) missing.push("verificações do commit atual");
    }
    if (missing.length) return this.block(run, `Conclusão recusada. Falta: ${missing.join(", ")}.`, null, null, false);
    this.grants.revokeRun(run.id);
    this.checkpoint(run.id, "Conclusão verificada", null);
    this.log(run.id, "CONCLUÍDA", plainTargets(run).length ? "Resultado pronto. A pasta do projeto só muda quando você aplicar." : run.mode === "real" ? `Resultado na branch ${run.branch}. Nada foi mesclado.` : "Gates, revisão e evidências conferidos (simulação).");
    this.incidents.overcome(run.id, `${run.id} terminou com todas as etapas concluídas.`);
    this.update(run, { state: "COMPLETED", finishedAt: this.clock(), blockedReason: null });
    return this.get(run.id);
  }

  private block(run: Run, reason: string, stageId: string | null, resumeNode: string | null, uncertain: boolean, node = run.node): Run {
    this.update(run, { state: "BLOCKED", node, resumeNode, uncertain, blockedReason: reason });
    this.log(run.id, "BLOQUEIO", reason, stageId);
    this.checkpoint(run.id, "Pausa com motivo", null);
    return this.get(run.id);
  }

  /** Fixture gates demanded by the orchestrator. They attest the attempt record, not the work. */
  private gates(attempt: Readonly<{ id: string; lease: { id: string; fencingToken: string } }>, snapshotId: string, now: number, executor: string): StageGates {
    const base = { attemptId: attempt.id, snapshotId, evidenceRefs: [`${attempt.id}:efeito`], origin: { kind: "synthetic" as const, sourceRef: "simulation-gate", observedAtMs: now } };
    return {
      reconciliation: { ...base, state: "reconciled" },
      fencing: { ...base, leaseId: attempt.lease.id, fencingToken: attempt.lease.fencingToken, state: "verified" },
      validation: { ...base, outcome: "passed" },
      review: { ...base, reviewerInstanceId: `verificador-de-registro-de-${executor}`, decision: "approved" },
    };
  }

  // --- Persistence helpers ---

  private openStage(run: Run, node: WorkflowNode, agentId: string | null): string {
    const visit = Number(this.db.prepare("SELECT count(*) AS n FROM stages WHERE run_id=? AND node_id=?").get(run.id, node.id)!.n) + 1;
    const id = `${run.id}-${node.id}-${visit}`;
    this.db.prepare("INSERT INTO stages VALUES (?,?,?,?,?,?,?,NULL,'RUNNING','',NULL,?,NULL)").run(id, run.id, node.id, visit, node.name, node.kind, agentId, this.clock());
    return id;
  }
  private closeStage(id: string, state: Stage["state"], detail: string): void {
    const { changes } = this.db.prepare("UPDATE stages SET state=?, detail=?, finished_at=? WHERE id=? AND state='RUNNING'").run(state, detail, this.clock(), id);
    if (changes !== 1) throw new Error("Stage was already closed");
  }
  private log(runId: string, kind: string, message: string, stageId: string | null = null): void {
    this.db.prepare("INSERT INTO run_events (run_id, at, kind, message, stage_id) VALUES (?,?,?,?,?)").run(runId, this.clock(), kind, redactSecrets(message), stageId);
  }
  private checkpoint(runId: string, label: string, next: string | null): void {
    const sequence = Number(this.db.prepare("SELECT coalesce(max(sequence),0)+1 AS n FROM checkpoints WHERE run_id=?").get(runId)!.n);
    const run = this.get(runId);
    const body = JSON.stringify({ sequence, label, next, state: run.state, counters: run.counters, stages: this.stages(runId).map(s => [s.id, s.state]) });
    this.db.prepare("INSERT INTO checkpoints VALUES (?,?,?,?,?,?,?)").run(runId, sequence, this.clock(), label, next, body, sha(body));
  }
  private recordDecision(run: Run, kind: string, decision: string, reason: string, stageId: string | null): void {
    this.db.prepare("INSERT INTO decisions (run_id, stage_id, kind, decision, reason, fingerprint, at) VALUES (?,?,?,?,?,?,?)")
      .run(run.id, stageId, kind, decision, reason, this.fingerprint(run), this.clock());
  }
  private incident(run: Run, key: string, title: string, detail: string, severity: Severity): void {
    const incident = this.incidents.open({ signature: `${run.projectId}:${key}`, projectId: run.projectId, runId: run.id, title, detail, severity });
    this.log(run.id, "ERRO", `${incident.id} · ${title}`);
  }
  /** Optimistic write: a run changed elsewhere is never overwritten. */
  private update(run: Run, patch: Partial<Pick<Run, "state" | "node" | "resumeNode" | "uncertain" | "blockedReason" | "counters" | "startedAt" | "finishedAt" | "workspace" | "branch" | "baseCommit" | "candidate">>): void {
    const current = this.get(run.id);
    const next = { ...current, ...patch };
    const { changes } = this.db.prepare(`UPDATE runs SET state=?, node=?, resume_node=?, uncertain=?, blocked_reason=?, counters=?, started_at=?, finished_at=?, workspace=?, branch=?, base_commit=?, candidate=?, version=version+1
      WHERE id=? AND version=?`).run(next.state, next.node, next.resumeNode, next.uncertain ? 1 : 0, next.blockedReason, JSON.stringify(next.counters), next.startedAt, next.finishedAt, next.workspace, next.branch, next.baseCommit, next.candidate, run.id, current.version);
    if (changes !== 1) throw new Error("Run changed concurrently");
  }
}

const workspaceParts = (run: Run) => run.snapshot.parts?.map(p => ({ slug: p.slug, root: p.repository ?? p.path, write: p.write }))
  ?? [{ slug: null, root: run.snapshot.repository ?? run.snapshot.rootPath!, write: true }];
const plannedChecks = (run: Run): PlannedCheck[] => run.snapshot.parts?.filter(p => p.write).flatMap(p => p.checks.map(command => ({ command, part: p.slug })))
  ?? (run.snapshot.checks ?? []).map(command => ({ command, part: null }));
const agentsUsed = (stages: readonly Stage[]) => listed([...new Set(stages.filter(s => s.kind !== "gate" && s.provider).map(s => PROVIDER_LABEL[s.provider as ProviderName] ?? s.provider!))]) || "agentes";
/** True when the last review came from a provider that also wrote. Planning alone does not count as writing. */
const sameReviewer = (run: Run, stages: readonly Stage[]) => {
  const reviewer = stages.findLast(s => s.kind === "review" && s.state === "SUCCEEDED")?.provider;
  return stages.some(s => s.kind === "agent" && s.state === "SUCCEEDED" && s.provider === reviewer && run.snapshot.agents.find(a => a.id === s.agentId)?.permissions.write !== "deny");
};
/** Changed folders without Git, where the result is copied back on request. */
export const plainTargets = (run: Pick<Run, "snapshot">) => run.snapshot.parts?.flatMap(p => p.write && p.repository ? [{ slug: p.slug as string | null, path: p.path, repository: p.repository }] : [])
  ?? (run.snapshot.repository && run.snapshot.rootPath ? [{ slug: null, path: run.snapshot.rootPath, repository: run.snapshot.repository }] : []);
const cell = (value: string) => value.replaceAll("|", "\\|").replaceAll("\n", " ");

const localBinding = (provider: Engine | "harness", model: string | null): ProviderBinding => ({
  id: `local-${provider}`, providerId: provider, account: { id: `conta-${provider}`, quotaGroupRef: null }, configuredModel: model,
  environmentRef: "local-worktree", destinationRef: AIS.find(ai => ai.id === provider)?.destination ?? "local", overrideRef: null, priority: 1,
});

function stateFor(node: WorkflowNode, run: Run): RunState {
  switch (node.kind) {
    case "agent": return run.snapshot.agents.find(a => a.id === node.agentId)?.permissions.write === "deny" ? "PLANNING" : "EXECUTING";
    // Checks run code the agent just wrote, so each version waits for the operator.
    case "gate": return run.mode === "real" && !plannedChecks(run).every(c => isBuiltIn(c.command)) ? "AWAITING_APPROVAL" : "VALIDATING";
    case "review": return "REVIEWING";
    case "approval": return "AWAITING_APPROVAL";
    case "retry": return "RETRY_WAIT";
    case "finish": return "VERIFYING";
    case "pause": return "BLOCKED";
  }
}

function toRun(r: Record<string, unknown>): Run {
  const number = (value: unknown) => value === null ? null : Number(value);
  return {
    id: String(r.id), number: Number(r.number), projectId: String(r.project_id), title: String(r.title), objective: String(r.objective), criteria: String(r.criteria),
    scenario: r.scenario as Scenario, requireApproval: r.require_approval === 1, state: r.state as RunState, node: r.node as string | null,
    resumeNode: r.resume_node as string | null, uncertain: r.uncertain === 1, blockedReason: r.blocked_reason as string | null,
    snapshot: JSON.parse(String(r.snapshot)), counters: JSON.parse(String(r.counters)), usageUnits: Number(r.usage_units),
    createdAt: Number(r.created_at), startedAt: number(r.started_at), finishedAt: number(r.finished_at), version: Number(r.version),
    mode: r.mode as Run["mode"], budgetUsd: Number(r.budget_usd), pace: r.pace as Pace, maxTokens: number(r.max_tokens), maxMinutes: number(r.max_minutes), workspace: r.workspace as string | null, branch: r.branch as string | null,
    baseCommit: r.base_commit as string | null, candidate: r.candidate as string | null,
  };
}
