/**
 * Local operations server: JSON API plus the built interface, on loopback.
 * Simulation touches nothing. Real runs start Claude Code on a separate branch,
 * only with the evidence, project consent and decisions required by RunService.
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { Catalog, CatalogError, choice, record, text, type Kind } from "../catalog/registry.ts";
import { listFolders, ProjectPathError, readProjectContext, resolveProjectRoot } from "../context/project-reader.ts";
import { projectParts } from "../catalog/parts.ts";
import { exportItem, installItem, MAX_ITEM, readItem, type ItemKind } from "../catalog/items.ts";
import { ModuleAdvisor } from "../core/runs/module-advisor.ts";
import { RealExecutor } from "../core/runs/real-executor.ts";
import { RunService, type Run, type Stage } from "../core/runs/run-service.ts";
import { activeWorkflow } from "../workflows/definition.ts";
import { SCENARIOS } from "../core/runs/simulation.ts";
import { detectTests, TEST_PRESETS } from "../catalog/test-commands.ts";
import { AIS } from "../catalog/ais.ts";
import { chooseFolder, openIn, type OpenIn } from "../integrations/desktop.ts";
import { workspaceFile } from "../integrations/workspace.ts";
import { createBackup, MAX_BACKUP, restoreBackup } from "../catalog/backup.ts";
import { motionOf, sceneOf, scenesOf, seasonOf } from "../catalog/seasons.ts";
import { Environment, Interrupted, INSTALL_KINDS, type Testable, VERIFIABLE } from "../diagnostics/environment.ts";
import { isPlainFolder } from "../integrations/git/folder.ts";
import { discoverMcps } from "../integrations/mcp/discover.ts";
import { GitError, initializeRepository, inspectRepository } from "../integrations/git/workspace.ts";
import { Incidents } from "../learning/incidents.ts";
import { gitSource, Updates, type Source, type UpdateChoice } from "../integrations/updates/updates.ts";
import { openDatabase, transaction } from "../persistence/database.ts";
import { bringFormerData, operationalDatabasePath } from "../persistence/locations.ts";

const MAX_BODY = 4 * 1024 * 1024;
const ASSETS: Record<string, readonly [string, string]> = {
  "/": ["index.html", "text/html"], "/index.html": ["index.html", "text/html"],
  "/app.js": ["app.js", "text/javascript"], "/app.css": ["app.css", "text/css"],
};
const VERSION = String(JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")).version);
/** Kept from the first load, so a new build on disk only takes effect on restart, together with its server. */
const assets = new Map<string, Buffer>();
/** What the run waits from the person, and in which of its steps it is. */
function standing(run: Pick<Run, "state" | "node">, snapshot: Run["snapshot"], asking: boolean, stages: readonly Stage[]) {
  const steps = activeWorkflow(snapshot.workflow).nodes.filter(n => ["agent", "gate", "review", "approval"].includes(n.kind)), at = steps.findIndex(n => n.id === run.node);
  const waits = run.state === "PENDING" ? "start" as const : run.state === "BLOCKED" ? (asking ? "questions" as const : "attention" as const) : run.state !== "AWAITING_APPROVAL" ? null
    : steps[at]?.kind === "gate" ? "checks" as const : snapshot.agents.find(a => a.id === stages.findLast(s => s.kind === "agent")?.agentId)?.design ? "design" as const : "result" as const;
  return { waits, step: at < 0 ? null : [at + 1, steps.length] as const };
}
const assetsDir = fileURLToPath(new URL("../ui/dist/app/", import.meta.url));

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

function json(res: ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(value));
}

async function readBody(req: IncomingMessage, limit = MAX_BODY): Promise<unknown> {
  if (!/^application\/json\b/i.test(req.headers["content-type"] ?? "")) throw new HttpError(415, "Envie application/json.");
  const parts: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    // The rest is read and dropped, so the browser receives the reason instead of a closed connection.
    if (size > limit) parts.length = 0; else parts.push(Buffer.from(chunk));
  }
  if (size > limit) throw new HttpError(413, "Conteúdo acima do limite.");
  try { return JSON.parse(Buffer.concat(parts).toString("utf8")); } catch { throw new HttpError(400, "JSON inválido."); }
}

/** The half of the key that confirms an update. Without it, no update is accepted. */
const ownerKey = () => { try { return readFileSync(new URL("../../programa/chave-publica.pem", import.meta.url), "utf8"); } catch { return null; } };

export type ServerOptions = Readonly<{ port?: number; databasePath?: string; clock?: () => number; real?: RealExecutor; open?: typeof openIn; choose?: typeof chooseFolder; environment?: Partial<ConstructorParameters<typeof Environment>[0]>; updates?: Readonly<{ source: Source; key: string | null }>; /** Opens the installer after the server has ended. Given only by the desktop program. */ onUpdate?: (file: string) => void; /** The version that waits for the person, or none. */ onNews?: (version: string) => void; /** Told each time that the agents are stopped or let work again, by any window. */ onPaused?: (paused: boolean) => void; /** Told after a change. Given only by the desktop program, which then offers its own choices on the screen. */ onSettings?: (settings: Record<string, string>) => void; /** What is being ended, in words. */ onEnding?: (step: string) => void }>;

export async function startServer(options: ServerOptions = {}) {
  const clock = options.clock ?? Date.now;
  const databasePath = options.databasePath ?? operationalDatabasePath();
  const db = openDatabase(databasePath);
  try {
    // One server per database: two of them would each treat the other's work as interrupted.
    const lock = new DatabaseSync(`${databasePath}.owner`);
    try { lock.exec("PRAGMA busy_timeout=0; BEGIN EXCLUSIVE"); } catch { lock.close(); throw new Error("O Primorion já está aberto com este banco."); }
    const real = options.real ?? new RealExecutor();
    const catalog = new Catalog(db, clock);
    catalog.seed();
    const incidents = new Incidents(db, clock);
    const runs = new RunService(db, catalog, incidents, clock, real);
    runs.recover();
    const advisor = new ModuleAdvisor(catalog, real);
    const token = randomBytes(32).toString("hex");
    const expected = Buffer.from(`Bearer ${token}`);

    real.isOff = engine => catalog.isOff(engine);
    real.isApproved = engine => catalog.isApproved(engine);
    real.isPaused = () => catalog.isPaused();
    const availability = () => ({ ...real.availability(), claude: real.claudeAvailability(), codex: real.codexAvailability(), gemini: real.geminiAvailability(), opencode: real.opencodeAvailability(), ais: AIS.map(({ id }) => ({ id, ready: real.availabilityOf(id).ready, reason: real.availabilityOf(id).reason, approved: catalog.isApproved(id) })) });
    const environment = new Environment({ clock, programs: () => real.programs(), paused: () => catalog.isPaused(), ...options.environment });
    /** The only two ways into and out of “Parar os agentes”. The switch goes first, so nothing new starts while the rest is ending. */
    let ending: Promise<unknown> = Promise.resolve();
    const pause = async () => {
      catalog.setPaused(true);
      options.onPaused?.(true);
      const stopped = runs.stopAll();
      await (ending = Promise.all([environment.stop(), advisor.shutdown()]));
      return { stopped };
    };
    let told = "";
    const updates = new Updates({
      installed: VERSION, folder: path.join(path.dirname(databasePath), "atualizacao"), clock, paused: () => catalog.isPaused(),
      choice: () => catalog.settings().updates as UpdateChoice, source: options.updates?.source ?? gitSource(),
      key: options.updates ? options.updates.key : ownerKey(),
      changed: now => { const news = ["newer", "downloading", "ready"].includes(now.state) && now.latest ? now.latest : ""; if (news !== told) options.onNews?.(told = news); },
    });
    // By itself only in the installed program: whoever runs the code updates it with Git.
    if (options.onUpdate) updates.start();
    const look = () => { environment.check().catch(error => { if (!(error instanceof Interrupted)) console.error("Falha ao conferir o computador:", error instanceof Error ? error.message : "desconhecida"); }); };
    const goOn = async () => { await ending; catalog.setPaused(false); options.onPaused?.(false); look(); return catalog.settings(); };
    if (!catalog.isPaused()) look();
    const diagnosis = () => environment.report(db, databasePath, availability());
    const bootstrap = () => {
      const stages = runs.stages();
      const byRun = Map.groupBy(stages, s => s.runId);
      return {
        version: VERSION, program: !!options.onSettings, update: updates.status(), real: availability(), problems: environment.problems(availability()), incoming: incoming?.id ?? 0, now: clock(), scenarios: SCENARIOS, settings: catalog.settings(), projects: catalog.projects(), modules: catalog.modules(),
        agents: catalog.list("agent"), skills: catalog.list("skill"), mcps: catalog.list("mcp"), workflows: catalog.list("workflow"),
        history: runs.history(), incidents: incidents.list(), events: runs.events({ latest: 12 }),
        runs: runs.list().map(({ snapshot, ...run }) => ({
          ...run, deliver: snapshot.deliver ?? null, working: runs.isWorking(run.id), workflowName: snapshot.workflow.name, workflowVersion: snapshot.workflowVersion,
          nodeName: snapshot.workflow.nodes.find(n => n.id === run.node)?.name ?? null,
          agentId: snapshot.workflow.nodes.find(n => n.id === run.node)?.agentId ?? null,
          ...standing(run, snapshot, !!runs.questions(run.id).length, byRun.get(run.id) ?? []),
          tests: byRun.get(run.id)?.findLast(s => s.tests)?.tests ?? null,
        })),
      };
    };
    /** A file of an item that the person opened with two clicks. The interface takes it once and shows what is inside; nothing is installed here. */
    let incoming: Readonly<{ id: number; content: string; error: string }> | null = null, arrivals = 0;
    const receive = (file: string) => {
      const at = { id: ++arrivals, content: "", error: "" };
      try {
        const it = statSync(file);
        incoming = !it.isFile() || it.size > MAX_ITEM ? { ...at, error: "Este arquivo é grande demais ou não é um item do Primorion." } : { ...at, content: readFileSync(file, "utf8") };
      } catch { incoming = { ...at, error: "Não consegui abrir o arquivo. Ele pode ter sido movido ou apagado." }; }
    };
    /** `signal` aborts when the page gives up waiting. */
    type Handler = (params: string[], input: () => Promise<unknown>, signal: AbortSignal) => unknown;
    const kinds: Record<string, Kind> = { agents: "agent", skills: "skill", mcps: "mcp", workflows: "workflow" };
    const kindOf = (segment: string) => kinds[segment] ?? (() => { throw new HttpError(404, "Rota não encontrada."); })();
    const runDetail = (id: string) => { const d = runs.detail(id); return { ...d, fingerprint: runs.fingerprint(d.run) }; };
    const routes: readonly (readonly [string, RegExp, Handler])[] = [
      ["GET", /^\/api\/state$/, bootstrap],
      ["GET", /^\/api\/diagnostics$/, diagnosis],
      ["POST", /^\/api\/diagnostics\/(check|updates|test|verify|install)$/, async ([action], input) => {
        const { tool, linux, kind } = record(await input(), "Diagnóstico");
        if (action === "check") await environment.check(linux === true);
        else if (action === "updates") await environment.lookForUpdates().catch(e => { throw e instanceof Interrupted ? e : new HttpError(502, e.message); });
        else if (action === "test") await environment.test(choice(tool, [...VERIFIABLE, "docker"] satisfies Testable[], "Ferramenta"));
        else if (action === "install") {
          const chosen = choice(kind, INSTALL_KINDS, "Pedido"), named = text(tool, "Ferramenta", 40);
          try { environment.install(named, chosen); } catch (e) { throw e instanceof Interrupted ? e : new HttpError(409, (e as Error).message); }
        }
        else {
          if (runs.list().some(r => runs.isWorking(r.id))) throw new HttpError(409, "Há um agente trabalhando. Espere ele terminar para verificar.");
          environment.verify(choice(tool, VERIFIABLE, "Ferramenta"));
        }
        return diagnosis();
      }],
      ["GET", /^\/api\/changelog$/, () => ({ markdown: readFileSync(new URL("../../docs/CHANGELOG.md", import.meta.url), "utf8") })],
      ["POST", /^\/api\/updates$/, async (_, input) => {
        const action = choice(record(await input(), "Atualização").action, ["check", "download", "install", "later"] as const, "Ação");
        if (action === "check") await updates.check();
        else if (action === "download") void updates.download();
        else if (action === "later") updates.postpone();
        else {
          if (!options.onUpdate) throw new HttpError(409, "Aqui o Primorion roda pela pasta do código. Atualize com git pull e npm run preparar.");
          if (runs.list().some(r => runs.isWorking(r.id))) throw new HttpError(409, "Há um agente trabalhando. Espere a etapa terminar, ou pare tudo, e atualize depois.");
          const file = updates.readyFile();
          if (file) options.onUpdate(file);
        }
        return updates.status();
      }],
      ["GET", /^\/api\/backup$/, () => createBackup(catalog, VERSION, clock())],
      ["POST", /^\/api\/backup$/, async (_, input) => restoreBackup(db, catalog, await input())],
      ["POST", /^\/api\/stop-all$/, pause],
      ["POST", /^\/api\/resume-all$/, goOn],
      ["POST", /^\/api\/preferences$/, async (_, input) => catalog.setPreference(await input())],
      ["POST", /^\/api\/settings$/, async (_, input) => { const saved = catalog.saveSettings(await input()); options.onSettings?.(saved); return saved; }],
      ["POST", /^\/api\/folders\/choose$/, async (_, input) => {
        const start = text(record(await input(), "Pasta").path, "Pasta", 500, true);
        const chosen = await (options.choose ?? chooseFolder)(start);
        if (chosen === undefined) throw new HttpError(409, "Não consegui abrir a janela do computador. Escolha pela lista abaixo.");
        return { path: chosen };
      }],
      ["POST", /^\/api\/folders$/, async (_, input) => {
        const v = record(await input(), "Pasta");
        const root = resolveProjectRoot(text(v.path, "Pasta", 500));
        return { path: root, parent: path.dirname(root), folders: listFolders(root).map(name => ({ name, path: path.join(root, name) })) };
      }],
      ["POST", /^\/api\/projects$/, async (_, input) => catalog.saveProject(null, await input())],
      ["POST", /^\/api\/projects\/([\w-]+)$/, async ([id], input) => catalog.saveProject(id!, await input())],
      ["POST", /^\/api\/projects\/([\w-]+)\/archive$/, async ([id], input) => {
        const v = record(await input(), "Projeto");
        if (typeof v.archived !== "boolean") throw new HttpError(400, "Informe a situação do projeto.");
        return catalog.archiveProject(id!, v.archived);
      }],
      ["GET", /^\/api\/projects\/([\w-]+)\/repository$/, async ([id]) => {
        const project = catalog.project(id!);
        const { rootPath } = project;
        const parts = await Promise.all(projectParts(project).slice(1).map(async p => ({
          id: p.id, folder: isPlainFolder(p.path), ...await inspectRepository(p.path).catch(() => ({ status: "unavailable" as const, branch: null, dirty: false })),
        })));
        return rootPath ? { ...await inspectRepository(rootPath), folder: isPlainFolder(rootPath), parts } : { status: "not-a-repository", branch: null, dirty: false };
      }],
      ["GET", /^\/api\/projects\/([\w-]+)\/tests$/, ([id]) => ({ presets: TEST_PRESETS, found: projectParts(catalog.project(id!)).map(p => ({ partId: p.id, presets: detectTests(p.path) })) })],
      ["POST", /^\/api\/projects\/([\w-]+)\/open$/, async ([id], input) => {
        const v = record(await input(), "Abrir");
        const chosen = choice(v.in, ["editor", "workspace", "terminal", "folder"] satisfies (OpenIn | "workspace")[], "Programa"), target = chosen === "workspace" ? "editor" : chosen;
        const project = catalog.project(id!), parts = projectParts(project), part = v.partId === undefined ? parts[0] : parts.find(p => p.id === v.partId);
        if (!part) throw new HttpError(404, "Este projeto não tem essa pasta.");
        const root = resolveProjectRoot(part.path);
        const file = chosen === "workspace" ? workspaceFile(path.join(path.dirname(databasePath), "workspaces"), project, parts.map(p => ({ name: p.name, path: resolveProjectRoot(p.path) }))) : undefined;
        if (!await (options.open ?? openIn)(target, root, file)) throw new HttpError(409, target === "editor" ? "Não encontrei o VS Code neste computador. Instale em https://code.visualstudio.com/ e tente de novo." : "Não consegui abrir. O programa não foi encontrado neste computador.");
        return {};
      }],
      ["POST", /^\/api\/projects\/([\w-]+)\/repository$/, async ([id]) => {
        const project = catalog.project(id!);
        if (!project.rootPath || !project.allowAgents) throw new HttpError(409, "Permita agentes neste projeto antes de preparar o repositório.");
        await initializeRepository(project.rootPath);
        return { ...await inspectRepository(project.rootPath), folder: false };
      }],
      ["POST", /^\/api\/projects\/([\w-]+)\/modules$/, async ([id], input) => catalog.createModule(id!, await input())],
      ["POST", /^\/api\/projects\/([\w-]+)\/modules\/advice$/, async ([id], input, signal) => advisor.advise(id!, await input(), signal)],
      ["POST", /^\/api\/modules\/([\w-]+)\/remove$/, ([id]) => { catalog.removeModule(id!); return {}; }],
      ["GET", /^\/api\/projects\/([\w-]+)\/context$/, ([id]) => readProjectContext(catalog.project(id!).rootPath, clock())],
      ["GET", /^\/api\/mcps\/found$/, () => discoverMcps(catalog.projects().filter(p => !p.archived).flatMap(p => projectParts(p).map(x => ({ name: p.name, path: x.path }))))],
      ["POST", /^\/api\/workflows\/check$/, async (_, input) => ({ problems: catalog.checkWorkflow(await input()) })],
      ["GET", /^\/api\/(agents|skills|mcps|workflows)\/([\w-]+)\/history$/, ([kind, id]) => catalog.history(kindOf(kind!), id!)],
      ["POST", /^\/api\/(agents|skills|mcps|workflows)$/, async ([kind], input) => {
        const v = record(await input(), "Item");
        if (!Number.isInteger(v.expectedVersion)) throw new HttpError(400, "Versão editada não informada.");
        return catalog.save(kindOf(kind!), v.id === null ? null : text(v.id, "Identificador", 64), v.expectedVersion as number, v.body);
      }],
      ["POST", /^\/api\/store\/([\w-]+)\/install$/, ([id]) => catalog.install(id!)],
      ["GET", /^\/api\/items\/(theme|agent|skill|workflow)\/([\w-]+)$/, ([kind, id]) => exportItem(catalog, kind as ItemKind, id!, VERSION)],
      ["POST", /^\/api\/items\/incoming$/, () => { const it = incoming; incoming = null; return { content: it?.content ?? "", error: it?.error ?? "" }; }],
      ["POST", /^\/api\/items\/read$/, async (_, input) => readItem(catalog, record(await input(), "Arquivo").content)],
      ["POST", /^\/api\/items\/install$/, async (_, input) => { const v = record(await input(), "Arquivo"); return transaction(db, () => installItem(catalog, v.content, v.how)); }],
      ["POST", /^\/api\/items\/(theme|agent|skill|workflow)\/([\w-]+)\/remove$/, ([kind, id]) => { if (kind === "theme") catalog.removeTheme(id!); else catalog.remove(kind as "agent", id!); return {}; }],
      ["POST", /^\/api\/themes$/, async (_, input) => { const v = record(await input(), "Tema"); return catalog.saveTheme(v.id === null || v.id === undefined ? null : text(v.id, "Tema", 64), v.body); }],
      ["POST", /^\/api\/runs$/, async (_, input) => runs.create(await input())],
      ["GET", /^\/api\/runs\/(R-\d+)$/, ([id]) => runDetail(id!)],
      ["GET", /^\/api\/runs\/(R-\d+)\/report$/, ([id]) => ({ markdown: runs.report(id!) })],
      ["GET", /^\/api\/runs\/(R-\d+)\/events\/(\d+)$/, ([id, after]) => ({ events: runs.events({ runId: id!, after: Number(after) }) })],
      ["POST", /^\/api\/runs\/(R-\d+)\/advance$/, async ([id], input) => {
        const asked = record(await input(), "Avanço").untilDecision;
        const untilDecision = typeof asked === "boolean" ? asked : undefined;
        runs.requireAdvance(id!);
        if (runs.get(id!).mode === "real") runs.advanceInBackground(id!, untilDecision); else await runs.advance(id!, untilDecision);
        return runDetail(id!);
      }],
      ["POST", /^\/api\/runs\/(R-\d+)\/control$/, async ([id], input) => { runs.control(id!, await input()); return runDetail(id!); }],
      ["POST", /^\/api\/runs\/(R-\d+)\/stop$/, ([id]) => { runs.stop(id!); return runDetail(id!); }],
      ["GET", /^\/api\/runs\/(R-\d+)\/diff$/, ([id]) => runs.diff(id!)],
      ["POST", /^\/api\/runs\/(R-\d+)\/file$/, async ([id], input) => {
        const found = await runs.file(id!, text(record(await input(), "Arquivo").path, "Arquivo", 1000));
        if (!found) throw new HttpError(404, "Este arquivo não faz parte das alterações.");
        return found;
      }],
      ["POST", /^\/api\/runs\/(R-\d+)\/(comment|uncomment|edit)$/, async ([id, action], input) => {
        await runs[action as "comment" | "uncomment" | "edit"](id!, await input());
        return runDetail(id!);
      }],
      ["POST", /^\/api\/runs\/(R-\d+)\/ask$/, async ([id], input) => { runs.ask(id!, await input()); return runDetail(id!); }],
      ["POST", /^\/api\/runs\/(R-\d+)\/(send|answers)$/, async ([id, action], input) => {
        const available = real.availability();
        if (!available.ready) throw new HttpError(409, available.reason);
        if (action === "send") await runs.send(id!); else await runs.answerQuestions(id!, await input());
        runs.advanceInBackground(id!);
        return runDetail(id!);
      }],
      ["POST", /^\/api\/runs\/(R-\d+)\/(decide|reconcile|resume|cancel|apply)$/, async ([id, action], input) => {
        await runs[action as "decide" | "reconcile" | "resume" | "cancel" | "apply"](id!, await input());
        return runDetail(id!);
      }],
      ["POST", /^\/api\/incidents$/, async (_, input) => incidents.report(await input())],
      ["POST", /^\/api\/incidents\/(ERR-\d+)$/, async ([id], input) => incidents.act(id!, await input())],
    ];

    const server = createServer(async (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Referrer-Policy", "no-referrer");
      res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
      res.setHeader("X-Frame-Options", "DENY");
      res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; font-src data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
      try {
        const address = server.address();
        const host = address && typeof address === "object" ? `127.0.0.1:${address.port}` : "";
        if (!host || req.headers.host !== host || (req.headers.origin && req.headers.origin !== `http://${host}`) ||
            req.headers["sec-fetch-site"] === "cross-site" && req.url?.startsWith("/api/")) {
          throw new HttpError(403, `Abra pelo endereço http://${host}/.`);
        }
        const target = (req.url ?? "").split("?", 1)[0]!;
        const asset = ASSETS[target];
        if (asset) {
          if (req.method !== "GET") throw new HttpError(405, "Método não permitido.");
          let bytes: Buffer;
          try { bytes = assets.get(asset[0]) ?? readFileSync(path.join(assetsDir, asset[0])); assets.set(asset[0], bytes); } catch { throw new HttpError(503, "A tela ainda não foi montada. Feche o Primorion, rode npm run preparar e depois npm start."); }
          if (asset[0] === "index.html") bytes = Buffer.from(bytes.toString("utf8").replace("__HARNESS_TOKEN__", token).replace("__HARNESS_THEME__", catalog.settings().theme ?? "system").replace("__HARNESS_ENFEITE__", sceneOf(catalog.settings(), "abertura", new Date(clock()))).replace("__HARNESS_EPOCA__", seasonOf(new Date(clock()))?.id ?? "").replace("__HARNESS_MOVER__", motionOf(catalog.settings())));
          res.writeHead(200, { "Content-Type": `${asset[1]}; charset=utf-8` });
          return void res.end(bytes);
        }
        const supplied = Buffer.from(req.headers.authorization ?? "");
        if (!target.startsWith("/api/")) throw new HttpError(404, "Rota não encontrada.");
        if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) throw new HttpError(401, "Sessão expirada. Recarregue a página.");
        const gone = new AbortController();
        res.once("close", () => { if (!res.writableEnded) gone.abort(); });
        for (const [method, pattern, handler] of routes) {
          const match = pattern.exec(target);
          if (match && method === req.method) return json(res, 200, await handler(match.slice(1), () => readBody(req, target === "/api/backup" ? MAX_BACKUP : MAX_BODY), gone.signal));
        }
        throw new HttpError(404, "Rota não encontrada.");
      } catch (error) {
        if (res.headersSent) return void res.destroy();
        if (error instanceof HttpError) return json(res, error.status, { error: error.message });
        if (error instanceof GitError || error instanceof Interrupted) return json(res, 409, { error: error.message });
        if (error instanceof ProjectPathError) return json(res, 400, { error: error.message });
        if (error instanceof CatalogError) {
          return json(res, { invalid: 400, "not-found": 404, conflict: 409 }[error.code], { error: error.message, problems: error.problems });
        }
        console.error("Falha interna:", error instanceof Error ? error.message : "desconhecida");
        return json(res, 500, { error: "Falha interna. Nenhum resultado foi presumido." });
      }
    });
    server.requestTimeout = 15_000;
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(options.port ?? 4320, "127.0.0.1", () => { server.removeListener("error", reject); resolve(); });
    }).catch(error => { lock.close(); throw error; });
    const address = server.address() as { port: number };
    return {
      url: `http://127.0.0.1:${address.port}`, token, paused: () => catalog.isPaused(), settings: () => catalog.settings(), receive,
      setPaused: async (paused: boolean) => { if (paused !== catalog.isPaused()) await (paused ? pause() : goOn()); },
      /** What the program installs after it ends, when the person is the one closing it. */
      leaving: () => updates.leaving(),
      close: async () => {
        const closed = new Promise<void>(resolve => { server.close(() => resolve()); });
        server.closeAllConnections();
        options.onEnding?.(runs.list().some(r => runs.isWorking(r.id)) ? "Parando os agentes e desfazendo a etapa em andamento" : "Encerrando o que está aberto");
        await updates.stop();
        await environment.close();
        await advisor.shutdown();
        await runs.shutdown(); // Ends running agents and records it before the database closes.
        options.onEnding?.("Salvando os seus dados");
        await closed;
        db.close();
        lock.close();
      },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  /**
   * `--programa`: opened by the desktop program, without a terminal. One JSON line says that it is ready or why not.
   * The end of the input means that the program is gone, so the server never stays behind alone.
   */
  const program = process.argv.includes("--programa"), port = process.argv.slice(2).find(a => /^\d+$/.test(a));
  // The program that listens may be gone, for instance closed by the installer. That must not stop the server from ending well.
  process.stdout.on("error", () => {});
  const look = (s: Record<string, string>) => tell({ estado: "ajustes", tema: s.theme ?? "system", abrir: s.opening ?? "window", barra: s.titleBar ?? "primorion", cena: scenesOf(s), mover: motionOf(s) });
  const tell = (message: Record<string, string>) => { if (program) process.stdout.write(`${JSON.stringify(message)}\n`); };
  (async () => {
    if (bringFormerData() && !program) console.log(`\nSeus dados foram copiados para ${path.dirname(operationalDatabasePath())}.\nOs originais continuam na pasta data.`);
    return startServer({ port: port ? Number(port) : 4320, ...(program ? { onSettings: look, onUpdate: arquivo => tell({ estado: "atualizar", arquivo }), onNews: versao => tell({ estado: "versao-nova", versao }) } : {}), onPaused: paused => tell({ estado: paused ? "parado" : "trabalhando" }), onEnding: passo => tell({ estado: "encerrando", passo }) });
  })().then(server => {
    let closing = false;
    const stop = () => {
      if (closing) return;
      closing = true;
      if (!program) console.log("Encerrando…");
      void server.close().finally(() => { process.stdin.destroy(); });
    };
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
    if (program) {
      process.stdin.on("end", stop).on("error", stop);
      createInterface({ input: process.stdin }).on("line", line => {
        if (line === "desligar") { const file = server.leaving(); if (file) tell({ estado: "atualizar-ao-sair", arquivo: file }); stop(); }
        else if (line.startsWith("arquivo ")) server.receive(line.slice(8));
        else if (line === "parar" || line === "religar") server.setPaused(line === "parar").catch(error => { console.error(error); });
      });
      look(server.settings());
      tell({ estado: "aberto", endereco: server.url, versao: VERSION });
      return tell({ estado: server.paused() ? "parado" : "trabalhando" });
    }
    console.log(`\nPrimorion ${VERSION} aberto. No navegador: ${server.url}\nPara fechar, volte aqui e aperte Ctrl+C.\n`);
    if (!existsSync(path.join(assetsDir, "app.js"))) console.log("A tela ainda não foi montada. Feche com Ctrl+C e rode: npm run preparar\n");
  }).catch(error => {
    const busy = (error as NodeJS.ErrnoException)?.code === "EADDRINUSE";
    const reason = busy ? "Outro programa já usa o endereço do Primorion neste computador. Pode ser uma versão aberta pelo terminal." : error instanceof Error ? error.message : "erro desconhecido";
    if (program) tell({ estado: "erro", motivo: reason }); else console.error("Não foi possível iniciar:", reason);
    process.exitCode = 1;
  });
}
