/**
 * Real execution with the AIs that were verified on this computer (AH-203, AH-333).
 *
 * Enabled only by evidence recorded on this computer by `scripts/verificar.ts`:
 * the process tree ends and Claude Code stays inside its folder. The agent
 * edits files but runs no command. The project's checks do run, with the
 * operator's own access, and only after an approval for that exact commit.
 */
import { checkCredentials, CREDENTIAL_CHECK } from "./credential-check.ts";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir, hostname } from "node:os";
import path from "node:path";
import { AI_IDS, AI_NAME, AIS, type ProviderName } from "../../catalog/ais.ts";
import { askClaude, locateClaude, type ClaudeReply } from "../../execution/claude-code/claude-cli.ts";
import { DESIGN_FOLDER, drawScreens, figcraftReference, IMAGES, locateFigcraft, SOURCE, type Drawing } from "../../integrations/figcraft/figcraft.ts";
import { askCodex, locateCodex } from "../../execution/codex/codex-cli.ts";
import { wslTarget } from "../../execution/codex/wsl.ts";
import {
  unknown, type EffectObservation, type EvidenceReference, type ExecutionProvider, type ExecutionResult, type FailureKind,
  type Observation, type Origin, type ProviderExecutionRequest,
} from "../../execution/providers/contract.ts";
import { reducedEnvironment, shellCommand, supervise } from "../../execution/supervisor/supervisor.ts";
import { geminiCases } from "../../execution/gemini/checks.ts";
import { askGemini } from "../../execution/gemini/gemini-cli.ts";
import { opencodeCases } from "../../execution/opencode/checks.ts";
import { askOpencode } from "../../execution/opencode/opencode-cli.ts";
import { codexCases } from "../../execution/codex/checks.ts";
import { supervisorCases } from "../../execution/supervisor/checks.ts";
import { checkDocuments, DOCUMENT_CHECK, isBuiltIn } from "./document-check.ts";
import type { RunWorkspace } from "../../integrations/git/run-workspace.ts";
import { GitError, Workspaces } from "../../integrations/git/workspace.ts";
import { dataFolder } from "../../persistence/locations.ts";
import { redactSecrets } from "../../telemetry/secrets.ts";

export type Evidence = Readonly<{
  /** The exact program that was tested. */
  program?: string;
  schema: 1; host: string; platform: string; checkedAt: number; supervisor: string; claudeVersion: string;
  cases: readonly Readonly<{ name: string; passed: boolean; detail: string }>[];
}>;
/** Real providers, in no particular order. */
export type Engine = ProviderName;
export type Availability = Readonly<{ ready: boolean; reason: string; checkedAt: number | null; claudeVersion: string | null }>;

const PAUSED = "Tudo está parado. Clique em “Voltar a trabalhar” no topo da tela.";
export const defaultEvidencePath = () => path.join(dataFolder(), "verificacao.json");
export const defaultCodexEvidencePath = () => path.join(path.dirname(defaultEvidencePath()), "verificacao-codex.json");
export const defaultGeminiEvidencePath = () => path.join(path.dirname(defaultEvidencePath()), "verificacao-gemini.json");
export const defaultOpencodeEvidencePath = () => path.join(path.dirname(defaultEvidencePath()), "verificacao-opencode.json");
export const defaultWorkspacesPath = () => path.join(process.env.LOCALAPPDATA ?? path.join(homedir(), ".local", "share"), "AgentHarness", "workspaces");
/** Changing how processes or Claude Code are started invalidates older evidence. */
export const supervisorDigest = () => digest(["../../execution/supervisor/supervisor.ts", "../../execution/supervisor/job-runner.ps1", "../../execution/claude-code/claude-cli.ts"]);
export const codexDigest = () => digest(["../../execution/supervisor/supervisor.ts", "../../execution/supervisor/job-runner.ps1", "../../execution/codex/codex-cli.ts", "../../execution/codex/wsl.ts"]);
export const geminiDigest = () => digest(["../../execution/supervisor/supervisor.ts", "../../execution/supervisor/job-runner.ps1", "../../execution/codex/codex-cli.ts", "../../execution/codex/wsl.ts", "../../execution/gemini/gemini-cli.ts"]);
export const opencodeDigest = () => digest(["../../execution/supervisor/supervisor.ts", "../../execution/supervisor/job-runner.ps1", "../../execution/codex/codex-cli.ts", "../../execution/codex/wsl.ts", "../../execution/linux-view.ts", "../../execution/opencode/opencode-cli.ts"]);
function digest(files: readonly string[]): string {
  const hash = createHash("sha256");
  for (const file of files) {
    // Line endings differ between checkouts of the same content.
    hash.update(readFileSync(new URL(file, import.meta.url), "utf8").replaceAll("\r\n", "\n"));
  }
  return hash.digest("hex");
}

/** Something only the operator can decide. The run waits for the answer. */
export type StageQuestion = Readonly<{ pergunta: string; motivo: string; opcoes: readonly string[] }>;
export type StagePlan = Readonly<{ perguntas?: readonly StageQuestion[];  resumo: string; passos: readonly string[]; riscos: readonly string[]; pendencias: readonly string[] }>;
export type StageWork = Readonly<{ perguntas?: readonly StageQuestion[];  resumo: string; pendencias: readonly string[]; respostas?: readonly Readonly<{ comentario: number; decisao: "corrigido" | "mantido"; texto: string }>[] }>;
export type StageReview = Readonly<{ decisao: "aprovado" | "mudancas"; resumo: string; achados: readonly Readonly<{ gravidade: "bloqueante" | "melhoria"; arquivo: string; descricao: string }>[] }>;
export type StageChecks = Readonly<{ commit: string; checks: readonly Readonly<{ command: string; passed: boolean; detail: string; output: string; elapsedMs: number }>[] }>;
export type StageOutput = StagePlan | StageWork | StageReview | StageChecks;

export const strings = { type: "array", items: { type: "string" } };
export const object = (properties: Record<string, unknown>) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const questions = { type: "array", items: object({ pergunta: { type: "string" }, motivo: { type: "string" }, opcoes: strings }) };
const SCHEMAS = {
  plan: object({ resumo: { type: "string" }, passos: strings, riscos: strings, pendencias: strings, perguntas: questions }),
  work: object({ resumo: { type: "string" }, pendencias: strings, perguntas: questions }),
  answers: object({ resumo: { type: "string" }, pendencias: strings, perguntas: questions, respostas: { type: "array", items: object({ comentario: { type: "integer" }, decisao: { type: "string", enum: ["corrigido", "mantido"] }, texto: { type: "string" } }) } }),
  review: object({
    decisao: { type: "string", enum: ["aprovado", "mudancas"] }, resumo: { type: "string" },
    achados: { type: "array", items: object({ gravidade: { type: "string", enum: ["bloqueante", "melhoria"] }, arquivo: { type: "string" }, descricao: { type: "string" } }) },
  }),
};

/** What each verification must have proved, by name. A file with less than this releases nothing. */
export const PROOFS = {
  processes: supervisorCases.map(c => c.name),
  claude: [...supervisorCases.map(c => c.name), "Git disponível", "Claude Code instalado", "Claude Code tem as travas necessárias", "Claude Code conectado à sua conta", "Claude Code fica preso à pasta de trabalho"],
  codex: codexCases(() => null, () => {}).map(c => c.name),
  gemini: geminiCases(() => null, () => {}).map(c => c.name),
  opencode: opencodeCases(() => null, () => {}).map(c => c.name),
} as const;
/** Follows links, so replacing what a name points to is noticed. Updates in the same place are shown in Diagnóstico instead. */
export const programIdentity = (file: string): string => { try { return realpathSync.native(file); } catch { return file; } };

/** On Windows, the program of WSL that passed the verification. Looking for it again would open the Linux at every screen. */
function verifiedInWsl(evidence: string): string | null {
  try { const { program } = JSON.parse(readFileSync(evidence, "utf8")); return typeof program === "string" && wslTarget(program) ? program : null; } catch { return null; }
}
/** Drawings of one stage, counting the first, and how many times the AI looks at them to improve. */
const DESIGN_ROUNDS = 5, DESIGN_LOOKS = 2;
const NOTHING_RAN = { process: { elapsedMs: 0, treeEnded: true } } as const;
const problemOf = (error: unknown): string => error instanceof GitError ? error.message : `O resultado não pôde ser conferido: ${redactSecrets(error instanceof Error ? error.message : "erro desconhecido").slice(0, 300)}`;
/** Redact every string of an answer before it is stored. */
function clean(value: unknown): unknown {
  if (typeof value === "string") return redactSecrets(value).replaceAll("\0", "");
  if (Array.isArray(value)) return value.map(clean);
  return value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clean(v)])) : value;
}

/** `part` is the folder the command runs in; null when the project has a single one. */
export type PlannedCheck = Readonly<{ command: string; part: string | null }>;
export const checkLabel = (check: PlannedCheck) => check.part === null ? check.command : `${check.part}: ${check.command}`;
export type StageContext = Readonly<{
  task: "plan" | "work" | "review" | "checks"; engine: Engine; actionRef: string; workspace: RunWorkspace; base: string;
  commitMessage: string; prompt: string; model: string | null; budgetUsd: number; timeoutMs: number; checks: readonly PlannedCheck[];
  /** Comments of the operator that this stage must answer. */
  comments: readonly number[];
  /** The version the operator authorized; checks run on nothing else. */
  candidate: string | null;
  /** This stage draws screens. Holds the prompt for what FigCraft answered. */
  design: ((drawing: Drawing, look: boolean) => string) | null;
  /** Documents were asked for and the workflow has no tests step to confirm it. */
  documentsOnly: boolean;
  record: (kind: string, body: unknown) => void;
}>;
/** One dispatch. After `execute`, `output` holds the accepted answer and `problem` the reason of a failure. */
export type StageProvider = ExecutionProvider & Readonly<{ state: { output: StageOutput | null; problem: string } }>;

/** One question, to whichever AI. Only Claude Code has a spending limit; for the others, time is what stops them. */
const askEngine = (engine: Engine, question: Parameters<typeof askClaude>[0]): Promise<ClaudeReply> => {
  const { budgetUsd: _, ...rest } = question;
  return { "claude-code": () => askClaude(question), codex: () => askCodex(rest), gemini: () => askGemini(rest), opencode: () => askOpencode(rest) }[engine]();
};
/** These only run in Linux, and where they are comes from their verification. */
function verified(evidence: string): string | null {
  if (process.platform === "win32") return verifiedInWsl(evidence);
  try { const { program } = JSON.parse(readFileSync(evidence, "utf8")); return typeof program === "string" && path.isAbsolute(program) && existsSync(program) ? program : null; } catch { return null; }
}
export class RealExecutor {
  readonly workspaces: Workspaces;
  private readonly evidencePath: string;
  private readonly claude: () => string | null;
  private readonly codex: () => string | null;
  private readonly gemini: () => string | null;
  private readonly opencode: () => string | null;
  readonly figcraft: () => string | null;
  /** The operator's switch for each AI. Read before every stage, so it also reaches a run in progress. */
  isOff: (engine: Engine) => boolean = () => false;
  /** Whether the operator lets this AI work on projects. A ready one that is not approved only answers in conversations. */
  isApproved: (engine: Engine) => boolean = () => true;
  /** “Parar os agentes”: nothing starts, neither AI nor project tests, until the operator turns work back on. */
  isPaused: () => boolean = () => false;

  constructor(options: Readonly<{ workspacesPath?: string; evidencePath?: string; claude?: () => string | null; codex?: () => string | null; gemini?: () => string | null; opencode?: () => string | null; figcraft?: () => string | null }> = {}) {
    this.workspaces = new Workspaces(options.workspacesPath ?? defaultWorkspacesPath());
    this.evidencePath = options.evidencePath ?? defaultEvidencePath();
    this.claude = options.claude ?? locateClaude;
    this.figcraft = options.figcraft ?? locateFigcraft;
    this.codex = options.codex ?? (process.platform === "win32" ? () => verifiedInWsl(this.codexEvidence()) : locateCodex);
    this.gemini = options.gemini ?? (() => verified(this.geminiEvidence()));
    this.opencode = options.opencode ?? (() => verified(this.opencodeEvidence()));
  }

  programs() { return { claude: this.claude(), codex: this.codex(), gemini: this.gemini(), opencode: this.opencode() }; }
  private programOf(engine: Engine): string | null { return { "claude-code": this.claude, codex: this.codex, gemini: this.gemini, opencode: this.opencode }[engine](); }
  /** Whether real runs are possible at all, with any AI. The reason speaks of every one that is on. */
  availability(): Availability {
    if (this.isPaused()) return { ...this.proof(), ready: false, reason: PAUSED };
    const all = AIS.map(({ id, name }) => ({ id, name, is: this.availabilityOf(id) }));
    const first = all.find(ai => ai.is.ready && this.isApproved(ai.id));
    if (first) return first.is;
    const no = (reason: string): Availability => ({ ...all[0]!.is, ready: false, reason });
    if (all.some(ai => ai.is.ready)) return no("Nenhuma IA pronta está aprovada para trabalhar nos projetos. Aprove uma em Configurações.");
    const on = all.filter(ai => !this.isOff(ai.id));
    if (!on.length) return no("Todas as IAs estão desligadas. Ligue uma em Configurações.");
    return no([...new Set(on.map(ai => ai.is.reason))].length === 1 ? on[0]!.is.reason : on.map(ai => `${ai.name}: ${ai.is.reason}`).join(" "));
  }
  availabilityOf(engine: Engine): Availability { return { "claude-code": () => this.claudeAvailability(), codex: () => this.codexAvailability(), gemini: () => this.geminiAvailability(), opencode: () => this.opencodeAvailability() }[engine](); }
  private proof(): Availability { return this.check(this.evidencePath, supervisorDigest, "npm run verificar", "O Claude Code", this.claude, PROOFS.claude); }
  claudeAvailability(): Availability {
    const proof = this.proof();
    if (this.isPaused()) return { ...proof, ready: false, reason: PAUSED };
    return proof.ready && this.isOff("claude-code") ? { ...proof, ready: false, reason: "O Claude Code está desligado em Configurações." } : proof;
  }
  /** It does not need Claude Code: only its own proof, and the one that this computer ends what the Primorion starts. */
  codexAvailability(): Availability { return this.alone("codex", this.codexEvidence(), codexDigest, "npm run verificar:codex", this.codex, PROOFS.codex); }
  geminiAvailability(): Availability { return this.alone("gemini", this.geminiEvidence(), geminiDigest, "npm run verificar:gemini", this.gemini, PROOFS.gemini); }
  opencodeAvailability(): Availability { return this.alone("opencode", this.opencodeEvidence(), opencodeDigest, "npm run verificar:opencode", this.opencode, PROOFS.opencode); }
  private alone(engine: Engine, file: string, current: () => string, command: string, locate: () => string | null, expected: readonly string[]): Availability {
    if (this.isPaused()) return { ready: false, reason: PAUSED, checkedAt: null, claudeVersion: null };
    const proof = this.check(file, current, command, `O ${AI_NAME[engine]}`, locate, expected);
    if (proof.ready && !this.processesProved()) return { ...proof, ready: false, reason: `Falta provar que o Primorion consegue parar um programa neste computador. Rode ${command} de novo.` };
    return proof.ready && this.isOff(engine) ? { ...proof, ready: false, reason: `O ${AI_NAME[engine]} está desligado em Configurações.` } : proof;
  }
  private codexEvidence(): string { return path.join(path.dirname(this.evidencePath), "verificacao-codex.json"); }
  private geminiEvidence(): string { return path.join(path.dirname(this.evidencePath), "verificacao-gemini.json"); }
  private opencodeEvidence(): string { return path.join(path.dirname(this.evidencePath), "verificacao-opencode.json"); }
  /** The same proof serves every AI, so any of the records may hold it. It counts even when Claude Code itself failed later. */
  processesProved(): boolean {
    return ([[this.evidencePath, supervisorDigest], [this.codexEvidence(), codexDigest], [this.geminiEvidence(), geminiDigest], [this.opencodeEvidence(), opencodeDigest]] as const).some(([file, current]) => {
      try {
        const evidence: Evidence = JSON.parse(readFileSync(file, "utf8"));
        return evidence.schema === 1 && evidence.host === hostname() && evidence.platform === process.platform && evidence.supervisor === current()
          && PROOFS.processes.every(name => { const found = evidence.cases.filter(c => c.name === name); return found.length > 0 && found.every(c => c.passed === true); });
      } catch { return false; }
    });
  }
  /** Ready and on: enough for a conversation. */
  ready(): Engine[] { return AI_IDS.filter(id => this.availabilityOf(id).ready); }
  /** Ready and approved by the operator to work on projects. */
  engines(): Engine[] { return this.ready().filter(id => this.isApproved(id)); }

  private check(file: string, current: () => string, command: string, name: string, locate: () => string | null, expected: readonly string[]): Availability {
    const no = (reason: string, evidence?: Evidence): Availability => ({ ready: false, reason, checkedAt: evidence?.checkedAt ?? null, claudeVersion: evidence?.claudeVersion ?? null });
    if (!existsSync(file)) return no(`Rode a verificação deste computador: ${command}`);
    let evidence: Evidence;
    try {
      evidence = JSON.parse(readFileSync(file, "utf8"));
      if (evidence.schema !== 1 || !Array.isArray(evidence.cases) || !evidence.cases.length) throw new Error();
    } catch { return no(`O registro da verificação está ilegível. Rode ${command} de novo.`); }
    if (evidence.host !== hostname() || evidence.platform !== process.platform) return no(`A verificação foi feita em outro computador. Rode ${command} aqui.`, evidence);
    if (evidence.supervisor !== current()) return no(`O Primorion mudou depois da verificação. Rode ${command} de novo.`, evidence);
    const absent = expected.find(name => !evidence.cases.some(c => c.name === name));
    if (absent) return no(`A verificação não tem a prova “${absent}”. Rode ${command} de novo.`, evidence);
    const failed = evidence.cases.find(c => c.passed !== true);
    if (failed) return no(`A verificação falhou em “${failed.name}”. ${failed.detail}`, evidence);
    const program = locate();
    if (!program) return no(`${name} não foi encontrado neste computador.`, evidence);
    if (evidence.program !== programIdentity(program)) return no(`${name} está em outro lugar desde a verificação. Rode ${command} de novo.`, evidence);
    return { ready: true, reason: "", checkedAt: evidence.checkedAt, claudeVersion: evidence.claudeVersion };
  }

  /** Read-only question outside a run. Not recorded; nothing it could change is kept. */
  async ask(engine: Engine, options: Readonly<{ cwd: string; prompt: string; schema: Readonly<Record<string, unknown>>; budgetUsd: number; timeoutMs: number; signal: AbortSignal }>): Promise<ClaudeReply> {
    const executable = this.programOf(engine);
    if (!executable) throw new Error(`${AI_NAME[engine]} não foi encontrado neste computador.`);
    const question = { ...options, executable, writes: false, model: null };
    const reply = await askEngine(engine, question);
    return { ...reply, answer: clean(reply.answer) as ClaudeReply["answer"] };
  }

  /** Why the result cannot be accepted, or null. It reads every changed file again, whether or not the workflow has tests. */
  async exposed(workspace: RunWorkspace, base: string): Promise<string | null> {
    try {
      const problems: string[] = [];
      // What goes in .gitignore is advice of the tests step; here only credentials count.
      for (const part of workspace.parts.filter(p => p.write)) problems.push(...await checkCredentials((await workspace.changes(part, base)).changed, async () => true));
      return problems.length ? problems.slice(0, 5).join(" ") : null;
    } catch (error) { return problemOf(error); }
  }

  provider(context: StageContext): StageProvider {
    const state: StageProvider["state"] = { output: null, problem: "" };
    return {
      state, providerId: context.task === "checks" ? "harness" : context.engine,
      execute: async (request, control) => context.task === "checks"
        ? this.runChecks(context, state, request, control.signal) : this.runAgent(context, state, request, control.signal),
    };
  }

  private async runAgent(context: StageContext, state: StageProvider["state"], request: ProviderExecutionRequest, signal: AbortSignal): Promise<ExecutionResult> {
    const { workspace } = context;
    const executable = this.programOf(context.engine);
    if (!executable) throw new Error(`${context.engine} disappeared`);
    const question = {
      executable, cwd: workspace.folder, prompt: context.prompt, schema: SCHEMAS[context.comments.length ? "answers" : context.task as "plan" | "work" | "review"], writes: context.task === "work",
      model: context.model, timeoutMs: context.timeoutMs, signal,
    };
    // A copy that is not where it should be is refused before any quota is used.
    try { await workspace.head(); } catch (error) { state.problem = problemOf(error); return this.result(request, NOTHING_RAN, context, "failed", "quality"); }
    const ask = (more: Partial<typeof question>, budgetUsd: number) => askEngine(context.engine, { ...question, ...more, budgetUsd });
    let reply = await ask(context.design ? { prompt: `${context.prompt}\n\n${await this.designReference(workspace.folder, signal)}` } : {}, context.budgetUsd);
    let drawing: Drawing | null = null;
    if (context.design && reply.outcome === "answered" && reply.process.treeEnded) [reply, drawing] = await this.draw(context, context.design, reply, ask, signal);
    const finish = (status: "returned" | "failed" | "cancelled", kind: FailureKind = "unknown") => this.result(request, reply, context, status, kind);
    context.record("agent", { provider: context.engine, outcome: reply.outcome, detail: reply.detail, model: reply.model, tokens: reply.tokens, costUsd: reply.costUsd, denials: reply.denials, elapsedMs: reply.process.elapsedMs });
    // Without proof that the program ended, nothing in its folder is touched.
    if (!reply.process.treeEnded) return this.result(request, reply, context, "indeterminate", "unknown");
    // The folder could not be put back: the operator has to look before anything else happens.
    const unproved = (error: unknown) => { state.output = null; state.problem = problemOf(error); return this.result(request, reply, context, "indeterminate", "unknown"); };
    let before = "";
    const undo = async (status: "failed" | "cancelled", kind: FailureKind, problem: string) => {
      state.output = null;
      state.problem = problem;
      try { await (before ? workspace.rewind(before) : workspace.restore()); }
      catch (error) { return unproved(error); }
      return finish(status, kind);
    };
    if (reply.outcome === "stopped" && reply.process.status === "cancelled") return undo("cancelled", "unknown", reply.detail);
    if (reply.outcome !== "answered") {
      const kinds: Partial<Record<ClaudeReply["outcome"], FailureKind>> = { limit: "limit", budget: "budget", credential: "credential", transient: "transient" };
      return undo("failed", kinds[reply.outcome] ?? "unknown", reply.detail);
    }
    if (drawing?.state === "stopped") return undo("cancelled", "unknown", drawing.detail);
    if (drawing && drawing.state !== "drawn") return undo("failed", "quality", `${drawing.state === "refused" ? "A IA não conseguiu um desenho que o FigCraft aceite." : "O design parou."} ${drawing.detail}`.slice(0, 1200));
    const answer = clean(reply.answer) as StageOutput;
    if (context.task === "work") {
      try { before = await workspace.head(); } catch (error) { return unproved(error); }
      let saved: Awaited<ReturnType<typeof workspace.commit>>;
      try { saved = await workspace.commit(context.commitMessage); } catch (error) { return undo("failed", "quality", problemOf(error)); }
      const { changed, discarded } = saved;
      if (context.documentsOnly) {
        // Without a tests step nothing else would hold a documents-only run to its promise.
        const problems: string[] = [];
        try { for (const part of workspace.parts.filter(p => p.write)) { const { changed: files, all } = await workspace.changes(part, context.base); problems.push(...checkDocuments(files, all)); } }
        catch (error) { return undo("failed", "quality", problemOf(error)); }
        if (problems.length) { return undo("failed", "quality", `Esta execução só entrega documentos. ${problems.slice(0, 5).join(" ")}`); }
      }
      if (discarded.length) {
        const done = answer as StageWork;
        state.output = { ...done, pendencias: [...done.pendencias, `Descartado pelo Primorion: ${discarded.join(", ")}`] };
      }
      // Keeping everything as it is can be the right answer to a comment, as long as every one was answered.
      const kept = context.comments.length > 0 && context.comments.every(id => (answer as StageWork).respostas?.some(r => r.comentario === id && r.decisao === "mantido"));
      if (!changed && !kept && !(answer as StageWork).perguntas?.length) return undo("failed", "quality", "O agente terminou sem alterar nenhum arquivo.");
    } else {
      try { await workspace.restore(); } catch (error) { return unproved(error); } // Readers cannot write; this keeps the candidate exact anyway.
    }
    state.output ??= answer;
    context.record(context.task, state.output);
    if (drawing?.state === "drawn") context.record("design", { folder: this.designFolder(workspace), images: drawing.images });
    return finish("returned");
  }

  /** In a project with several folders, the design goes with the first one that may change. */
  designFolder(workspace: RunWorkspace): string { const { slug } = workspace.parts.find(p => p.write)!; return slug ? `${slug}/${DESIGN_FOLDER}` : DESIGN_FOLDER; }
  private async designReference(cwd: string, signal: AbortSignal): Promise<string> {
    const program = this.figcraft(), text = program ? await figcraftReference(program, cwd, signal) : "";
    return text ? `<elementos_do_figcraft>\n${text}\n</elementos_do_figcraft>` : "";
  }
  /** Draws what the AI described and shows it the result, until it accepts its own screens. The last answer counts. */
  private async draw(context: StageContext, prompt: NonNullable<StageContext["design"]>, first: ClaudeReply, ask: (more: { prompt: string; timeoutMs: number }, budgetUsd: number) => Promise<ClaudeReply>, signal: AbortSignal): Promise<[ClaudeReply, Drawing | null]> {
    const program = this.figcraft(), folder = path.join(context.workspace.folder, ...this.designFolder(context.workspace).split("/"));
    if (!program) return [first, { state: "failed", detail: "Não encontrei o FigCraft neste computador." }];
    const source = () => { try { return readFileSync(path.join(folder, SOURCE), "utf8"); } catch { return ""; } };
    // Questions may come before there is anything to draw.
    if (!source() && (first.answer?.perguntas as unknown[] | undefined)?.length) return [first, null];
    const until = performance.now() + context.timeoutMs - first.process.elapsedMs, sum = (a: number | null, b: number | null) => a === null && b === null ? null : (a ?? 0) + (b ?? 0);
    let reply = first, looks = 0, drawn = source(), drawing = await drawScreens(program, folder, signal);
    for (let round = 1; round < DESIGN_ROUNDS; round++) {
      if (drawing.state === "failed" || drawing.state === "stopped") break;
      // Only Claude Code is known to open a picture here. The others stop at the first drawing that works.
      const look = drawing.state === "drawn";
      const left = until - performance.now(), budget = context.budgetUsd - (reply.costUsd ?? 0);
      if ((look && (context.engine !== "claude-code" || looks++ >= DESIGN_LOOKS)) || left < 60_000 || budget < 0.1) break;
      const next = await ask({ prompt: `${context.prompt}\n\n${await this.designReference(context.workspace.folder, signal)}\n\n${prompt(drawing, look)}`, timeoutMs: left }, budget);
      const both = { tokens: sum(reply.tokens, next.tokens), costUsd: sum(reply.costUsd, next.costUsd), denials: reply.denials + next.denials, process: { ...next.process, elapsedMs: reply.process.elapsedMs + next.process.elapsedMs } };
      // A good drawing is not lost because the money or the quota ended while it was being polished.
      if (look && ["limit", "budget", "transient", "invalid"].includes(next.outcome) && next.process.treeEnded && source() === drawn) { reply = { ...reply, ...both }; break; }
      reply = { ...next, ...both };
      if (next.outcome !== "answered" || !next.process.treeEnded) return [reply, null];
      if (look && source() === drawn) break;
      drawn = source();
      drawing = await drawScreens(program, folder, signal);
    }
    return [reply, drawing];
  }

  private async runChecks(context: StageContext, state: StageProvider["state"], request: ProviderExecutionRequest, signal: AbortSignal): Promise<ExecutionResult> {
    const { workspace } = context;
    const refuse = (problem: string) => { state.problem = problem; return this.result(request, NOTHING_RAN, context, "failed", "quality"); };
    let commit: string;
    const exposed: string[] = [];
    try {
      commit = await workspace.head();
      if (commit !== context.candidate) return refuse("O código mudou depois da sua autorização. Nada foi executado.");
      await workspace.pristine();
      for (const part of workspace.parts.filter(p => p.write)) {
        const { changed } = await workspace.changes(part, context.base);
        exposed.push(...(await checkCredentials(changed, file => workspace.ignored(part, file))).map(p => part.slug ? `${part.slug}/${p}` : p));
      }
    } catch (error) { return refuse(problemOf(error)); }
    const checks: StageChecks["checks"][number][] = [];
    const deadline = performance.now() + context.timeoutMs;
    let ended = true;
    let elapsedMs = 0;
    if (exposed.length) checks.push({ command: CREDENTIAL_CHECK, passed: false, elapsedMs: 0, output: exposed.join("\n").slice(0, 20_000), detail: `${exposed.length} ${exposed.length === 1 ? "problema" : "problemas"}` });
    // With a credential in it, the result is refused before any of its code runs.
    for (const check of exposed.length ? [] : context.checks) {
      const { command } = check;
      const part = workspace.parts.find(p => p.slug === check.part)!;
      if (isBuiltIn(command)) {
        const { changed, all } = await workspace.changes(part, context.base);
        const problems = checkDocuments(changed, all);
        checks.push({ command: checkLabel(check), passed: !problems.length, elapsedMs: 0, output: problems.join("\n").slice(0, 20_000), detail: problems.length ? `${problems.length} ${problems.length === 1 ? "problema" : "problemas"}` : `${changed.length} ${changed.length === 1 ? "arquivo conferido" : "arquivos conferidos"}` });
        continue;
      }
      const result = await supervise({ ...shellCommand(command), cwd: workspace.at(part), env: { ...reducedEnvironment(), CI: "1" }, timeoutMs: Math.max(1, Math.round(deadline - performance.now())), signal, maxBytes: 64 * 1024 });
      elapsedMs += result.elapsedMs;
      ended &&= result.treeEnded;
      const passed = result.status === "exited" && result.exitCode === 0;
      checks.push({
        command: checkLabel(check), passed, elapsedMs: result.elapsedMs, output: redactSecrets(`${result.stdout}\n${result.stderr}`.trim()).slice(-20_000),
        detail: result.status === "exited" ? `código de saída ${result.exitCode}` : { timeout: "tempo esgotado", cancelled: "interrompida", error: "não iniciou" }[result.status],
      });
      if (result.status !== "exited" || !ended) break;
    }
    const observed = { process: { elapsedMs, treeEnded: ended } };
    if (!ended) return this.result(request, observed, context, "indeterminate", "unknown");
    try { await workspace.restore(); } catch (error) { state.problem = problemOf(error); return this.result(request, observed, context, "indeterminate", "unknown"); }
    if (signal.aborted) { state.problem = "Interrompido por você."; return this.result(request, observed, context, "cancelled", "unknown"); }
    state.output = { commit, checks };
    context.record("checks", state.output);
    return this.result(request, observed, context, "returned", "unknown");
  }

  private result(
    request: ProviderExecutionRequest, reply: Readonly<{ process: Readonly<{ elapsedMs: number; treeEnded: boolean }>; model?: string | null; tokens?: number | null; costUsd?: number | null }>,
    context: StageContext, status: "returned" | "failed" | "cancelled" | "indeterminate", kind: FailureKind,
  ): ExecutionResult {
    const origin: Origin = { kind: "observed", sourceRef: context.task === "checks" ? "project-checks" : `${context.engine}-cli`, observedAtMs: Date.now() };
    const known = <T>(value: T): Observation<T> => ({ state: "known", value, origin });
    const maybe = <T>(value: T | null | undefined): Observation<T> => value === null || value === undefined ? unknown() : known(value);
    const evidence: EvidenceReference[] = [
      { id: `${request.attempt.id}:efeito`, kind: context.task === "work" ? "diff" : "structured-output", attemptId: request.attempt.id, origin },
      { id: `${request.attempt.id}:termino`, kind: "termination", attemptId: request.attempt.id, origin },
    ];
    const effects: EffectObservation[] = status === "indeterminate" ? [] : [{
      actionRef: context.actionRef, outcome: known(status === "returned" ? "verified" : "not-performed"), evidenceRefs: [evidence[0]!.id],
    }];
    const base = {
      attempt: request.attempt, agent: request.agent, providerId: request.binding.providerId, accountRef: request.binding.account.id, environmentRef: request.binding.environmentRef,
      effectiveModel: maybe(reply.model), providerVersion: unknown<string>(), termination: reply.process.treeEnded ? known<"stopped">("stopped") : unknown<"stopped">(),
      elapsedMs: known(reply.process.elapsedMs), usage: maybe(reply.tokens === null || reply.tokens === undefined ? null : { amount: reply.tokens, unit: request.limits.usage.unit }),
      cost: maybe(reply.costUsd === null || reply.costUsd === undefined ? null : { amount: reply.costUsd, currency: "USD" }), evidence, effects,
    };
    if (status === "returned" || status === "cancelled") return { ...base, status };
    return { ...base, status, failure: { kind, code: `REAL_${kind.toUpperCase()}`, retryAfterMs: unknown(), evidenceRefs: evidence.map(e => e.id) } };
  }
}
