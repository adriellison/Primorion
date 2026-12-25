import { AIS, listed } from "../../catalog/ais.ts";
import { MAIN_PART, PART_KINDS, projectParts } from "../../catalog/parts.ts";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { decisionName } from "../../core/runs/decision-names.ts";
import type { TestPreset } from "../../catalog/test-commands.ts";
import { activeWorkflow, isFinalApproval, type Workflow } from "../../workflows/definition.ts";
import { Changes } from "./changes.tsx";
import { Mark } from "./nova/common.tsx";
import { Icon } from "./nova/icons.tsx";
import { isNew } from "./nova/switch.ts";
import { RunList } from "./nova/runs.tsx";
import { api, type OpenQuestion, type Run, type RunDetail, type StageChecks, type StagePlan, type StageReview, type StageWork, type Scenario } from "./api.ts";
import { Checks, Area, Badge, Card, clockTime, Dialog, duration, Empty, Head, Input, isLive, Markdown, projectName, PROVIDER, readyNames, ReasonDialog, Select, STAGE_STATE, StateBadge, useApp, type Tone } from "./ui.tsx";

const cp = (n: number) => `CP-${String(n).padStart(3, "0")}`;
const eventName = (kind: string) => kind === "RETRY" ? "Correção" : kind.charAt(0) + kind.slice(1).toLowerCase();
const EVENT_TONE: Record<string, Tone> = { FALHA: "bad", ERRO: "bad", PARADA: "warn", AUTORIZAÇÃO: "warn", BLOQUEIO: "warn", RETRY: "warn", CONCLUÍDA: "ok", APLICADA: "ok" };

type Pace = Run["pace"];
export const PACE: Record<Pace, readonly [string, string, string]> = {
  etapa: ["A cada etapa", "Faz uma etapa, salva e espera você mandar continuar.", "Avançar uma etapa"],
  decisao: ["Só nas decisões", "Anda sozinha e para quando precisa do seu sim: aprovar o design, rodar os testes e aprovar o resultado.", "Continuar até precisar de mim"],
  fim: ["Só no fim", "Decide tudo no caminho e espera você só para aprovar o resultado. Para antes se a IA tiver uma pergunta, em erro ou limite.", "Continuar até a aprovação final"],
};
/** What this workflow asks of the person, in order. */
const RESULT = "aprovar o resultado";
function decisionsOf(flow: Workflow, runsTests: boolean): string[] {
  return flow.nodes.flatMap(n => {
    if (n.kind === "gate") return runsTests ? ["autorizar os testes"] : [];
    if (n.kind !== "approval") return [];
    return [isFinalApproval(flow, n.id) ? RESULT : n.name.charAt(0).toLowerCase() + n.name.slice(1)];
  });
}
const sentence = (items: readonly string[]) => items.length > 1 ? `${items.slice(0, -1).join(", ")} e ${items.at(-1)}` : items[0] ?? "";
export function PacePicker({ value, onChange, decisions, disabled = false, legend = "Quando a execução para e espera você" }: { value: Pace; onChange: (value: Pace) => void; /** Left out where the workflow is not known. */ decisions?: readonly string[]; disabled?: boolean; legend?: string }) {
  const alone = (decisions ?? []).filter(d => d !== RESULT);
  const about = (p: Pace) => !decisions || p === "etapa" ? PACE[p][1] : !decisions.length ? (p === "decisao" ? "Este fluxo não pede nenhuma decisão. Só para se a IA tiver uma pergunta, em erro ou limite." : PACE[p][1])
    : p === "decisao" ? `Anda sozinha e espera você para: ${sentence(decisions)}.` : `${alone.length ? `Não espera você para ${sentence(alone)}: decide sozinha. ` : ""}${decisions.includes(RESULT) ? "No fim, espera você aprovar o resultado. " : ""}Para antes se a IA tiver uma pergunta, em erro ou limite.`;
  return <fieldset className="places pace" disabled={disabled}><legend>{legend}</legend>{(Object.keys(PACE) as Pace[]).map(p => <label key={p} className={value === p ? "on" : ""}><input type="radio" name="pace" checked={value === p} onChange={() => onChange(p)} /><span><b>{PACE[p][0]}</b><small>{about(p)}</small></span></label>)}</fieldset>;
}
const thousands = (n: number) => n >= 1e6 ? `${(n / 1e6).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mi` : n >= 1000 ? `${Math.round(n / 1000).toLocaleString("pt-BR")} mil` : String(n);
type Deliver = NonNullable<Run["snapshot"]["deliver"]>;
export const DELIVER: Record<Deliver, readonly [string, string]> = {
  documentos: ["Só documentação", "Requisitos, decisões e desenho. Nenhum código."],
  completo: ["Documentação e código", "A funcionalidade pronta e testada, com o README."],
  codigo: ["Só código", "A funcionalidade pronta e testada."],
};
type Presets = Readonly<{ presets: readonly TestPreset[]; found: readonly Readonly<{ partId: string; presets: readonly TestPreset[] }>[] }>;

export function NewRun({ projectId, moduleId = null, start, seed, onClose }: { projectId?: string; moduleId?: string | null; start?: Deliver; seed?: Readonly<{ title: string; objective: string; criteria: string }>; onClose: () => void }) {
  const { state, act, busy, go } = useApp();
  const projects = state.projects.filter(p => !p.archived);
  const [project, setProject] = useState(projectId ?? projects[0]?.id ?? "");
  const [module, setModule] = useState(moduleId ?? "");
  const [writes, setWrites] = useState<readonly string[]>([MAIN_PART]);
  // What the project and its last run already say; typing over it always wins.
  const suggest = (id: string, feature: string) => {
    const p = projects.find(x => x.id === id), m = state.modules.find(x => x.id === feature), last = state.runs.find(r => r.projectId === id);
    return { title: m?.name ?? p?.name ?? "", objective: m?.description || p?.description || "", criteria: last?.criteria ?? "" };
  };
  const [texts, setTexts] = useState(seed ?? suggest(project, module));
  const [touchedTexts, setTouched] = useState<readonly string[]>(seed ? ["title", "objective", "criteria"] : []);
  const write = (key: keyof typeof texts) => (value: string) => { setTexts({ ...texts, [key]: value }); setTouched([...touchedTexts, key]); };
  const change = (id: string, feature: string) => {
    const next = suggest(id, feature);
    setProject(id); setModule(feature); setWrites([MAIN_PART]);
    setTexts({ title: touchedTexts.includes("title") ? texts.title : next.title, objective: touchedTexts.includes("objective") ? texts.objective : next.objective, criteria: touchedTexts.includes("criteria") ? texts.criteria : next.criteria });
  };
  const [scenario, setScenario] = useState<Scenario>("success");
  const [requireApproval, setApproval] = useState(true);
  const [mode, setMode] = useState<"simulation" | "real">(state.real.ready ? "real" : "simulation");
  const [pace, setPace] = useState<Pace>((state.settings.pace as Pace | undefined) ?? "decisao");
  const [minutes, setMinutes] = useState(""), [tokens, setTokens] = useState(""), [budget, setBudget] = useState("");
  const real = mode === "real";
  const chosen = projects.find(p => p.id === project);
  const flow = state.workflows.find(w => w.id === chosen?.workflowId)?.body;
  const steps = flow ? activeWorkflow(flow).nodes.filter(n => ["agent", "gate", "review", "approval"].includes(n.kind)) : [];
  const needed = new Set(steps.flatMap(n => n.agentId ? [n.agentId] : []));
  const absent = state.agents.filter(a => needed.has(a.id) && !chosen?.team.includes(a.id)).map(a => a.body.name);
  const modules = state.modules.filter(m => m.projectId === project);
  const parts = chosen ? projectParts(chosen) : [];
  const touched = module ? modules.find(m => m.id === module)?.targets.map(t => t.partId) ?? [] : writes;
  const uncheckedParts = parts.filter(p => touched.includes(p.id) && !p.checks.length);
  const tested = steps.some(n => n.kind === "gate");
  // Until the person chooses: code when the project can prove it, documents otherwise.
  const [picked, setPicked] = useState<Deliver | null>(start ?? null);
  const deliver = picked ?? (tested && uncheckedParts.length ? "documentos" : "completo");
  const needTests = real && deliver !== "documentos" && tested && !!uncheckedParts.length;
  const [presets, setPresets] = useState<Presets | null>(null);
  useEffect(() => { setPresets(null); if (needTests) { let live = true; api<Presets>(`projects/${project}/tests`).then(p => { if (live) setPresets(p); }, () => {}); return () => { live = false; }; } }, [needTests, project]);
  const setTests = (id: string, name: string, commands: readonly string[]) => void patchProject(id === MAIN_PART ? { checks: [...commands] } : { parts: chosen!.parts.map(p => p.id === id ? { ...p, checks: [...commands] } : p) }, `Testes de ${name}: ${commands.join(" e ")}.`);
  const missing = !real ? "" : !state.real.ready ? state.real.reason : "";
  const fixable = real && !missing && chosen ? [...(chosen.allowAgents ? [] : ["permitir que agentes trabalhem nele"]), ...(absent.length ? [`incluir na equipe: ${absent.join(", ")}`] : [])] : [];
  if (!projects.length) return <Dialog title="Nova execução" onClose={onClose}><Empty title="Cadastre um projeto primeiro"><button className="link" onClick={() => go("projetos/novo")}>Cadastrar projeto</button></Empty></Dialog>;
  const patchProject = (patch: object, done: string) => act(() => api(`projects/${project}`, { ...chosen, ...patch }), done);
  const amount = (value: string) => value.trim() ? Number(value) : null;
  const save = async () => {
    let run: Run | undefined;
    if (await act(async () => { run = await api<Run>("runs", { projectId: project, ...texts, scenario, requireApproval, mode, pace, maxMinutes: amount(minutes), maxTokens: tokens.trim() ? Number(tokens) * 1000 : null, ...(module ? { moduleId: module } : parts.length > 1 ? { partIds: writes } : {}), ...(real ? { budgetUsd: Number(budget) || 0, deliver } : {}) }); }, "Execução criada.")) { onClose(); go(`execucoes/${run!.id}`); }
  };
  const base = state.history;
  return <Dialog wide title={projectId && chosen ? `Executar ${chosen.name}` : "Nova execução"} onClose={onClose}><form className="new-run" onSubmit={e => { e.preventDefault(); void save(); }}>
    <div className="stack">
      {!projectId && <Select label="Projeto" value={project} onChange={id => change(id, "")} options={projects.map(p => [p.id, p.name] as const)} />}
      {!!modules.length && <Select label="Módulo" value={module} onChange={id => change(project, id)} options={[["", "Projeto inteiro"], ...modules.map(m => [m.id, m.name] as const)]} />}
      {parts.length > 1 && (module ? <p className="muted">O agente pode alterar: {parts.filter(p => touched.includes(p.id)).map(p => p.name).join(", ")}. As outras pastas são só leitura.</p>
        : <Checks label="Pastas que o agente pode alterar" value={writes} onChange={setWrites} options={parts.map(p => [p.id, `${p.name} (${PART_KINDS[p.kind]})`] as const)} empty="" />)}
      {real && <fieldset className="places pace"><legend>O que entregar</legend>{(Object.keys(DELIVER) as Deliver[]).map(d => <label key={d} className={deliver === d ? "on" : ""}><input type="radio" name="deliver" checked={deliver === d} onChange={() => setPicked(d)} /><span><b>{DELIVER[d][0]}</b><small>{DELIVER[d][1]}</small></span></label>)}</fieldset>}
      <Input label="Título" value={texts.title} onChange={write("title")} max={160} />
      <Area label="Objetivo" value={texts.objective} onChange={write("objective")} rows={5} />
      <Area label="Critérios de aceite" value={texts.criteria} onChange={write("criteria")} rows={4} />
      {missing && <p className="notice warn">{missing}</p>}
      {!!fixable.length && <div className="notice warn row"><span>Falta neste projeto: {fixable.join("; ")}.</span><button type="button" className="secondary" disabled={busy} onClick={() => void patchProject({ allowAgents: true, team: [...new Set([...chosen!.team, ...needed])] }, "Projeto pronto para agentes.")}>Resolver</button></div>}
      {needTests && !fixable.length && <div className="notice info stack"><p><b>Como saber se o código funciona?</b> Antes de concluir, o Primorion roda estes testes. O agente cria os testes junto com o código.</p>
        {uncheckedParts.map(p => { const found = presets?.found.find(f => f.partId === p.id)?.presets ?? []; const offer = found.length ? found : presets?.presets ?? []; return <div key={p.id} className="stack tight-start"><small>{parts.length > 1 && <b>{p.name}: </b>}{found.length ? "Encontrei isto na pasta. Clique para usar." : presets ? "A pasta ainda não mostra a linguagem do projeto. Escolha uma." : "Olhando a pasta…"}</small>
          <div className="row">{offer.map(o => <button type="button" key={o.language} className="secondary" disabled={busy} title={o.commands.join(" e ")} onClick={() => setTests(p.id, p.name, o.commands)}>{o.language}</button>)}</div></div>; })}
        <button type="button" className="link" onClick={() => { onClose(); go(`projetos/${project}`); }}>Usar outros comandos, em Configurar</button></div>}
    </div>
    <aside className="run-side stack" aria-label="Como executar">
      <Select label="Modo" value={mode} onChange={setMode} options={[["real", `Real, com ${listed(readyNames(state.real)) || "as suas IAs"}`], ["simulation", "Simulação, sem agentes"]]} />
      <PacePicker value={pace} onChange={setPace} decisions={flow && decisionsOf(activeWorkflow(flow), real && deliver !== "documentos")} />
      {real ? <><section className="stack tight-start"><h3>Estimativa</h3>{base ? <><dl className="facts"><dt>Tempo de trabalho</dt><dd>~{duration(base.ms)}</dd><dt>Tokens</dt><dd>~{thousands(base.tokens)}</dd><dt>Valor de referência</dt><dd>US$ {base.costUsd.toFixed(2)}</dd></dl>
          <small className="muted">Mediana de {base.runs} {base.runs === 1 ? "execução anterior" : "execuções anteriores"}. Tarefas maiores gastam mais. No plano, o valor não é cobrado: conta da sua cota.</small></> : <small className="muted">Aparece depois da primeira execução real concluída.</small>}</section>
        <details><summary>Limites{minutes || tokens || budget ? " · definidos" : " · nenhum"}</summary><div className="stack"><Input label="Tempo de trabalho (min)" type="number" value={minutes} onChange={setMinutes} placeholder="Sem limite" /><Input label="Tokens (mil)" type="number" value={tokens} onChange={setTokens} placeholder="Sem limite" />
          <Input label="US$ por etapa do Claude" type="number" value={budget} onChange={setBudget} placeholder="Sem limite" /><small className="muted">Tempo e tokens são conferidos entre etapas: a etapa em andamento termina antes de parar.</small></div></details>
        <small className="muted">O conteúdo do projeto é enviado {listed(AIS.filter(ai => state.real.ais.some(a => a.id === ai.id && a.ready && a.approved)).map(ai => ai.sentTo)) || "às IAs que você aprovar"}. Seus arquivos só mudam quando você aplicar o resultado.</small>
        {pace === "fim" && tested && deliver !== "documentos" && !uncheckedParts.length && <p className="notice warn">Neste ritmo, os testes rodam código recém-escrito no seu computador, com o seu acesso, sem você olhar antes.</p>}</>
        : <><p className="notice info">Mostra o fluxo. Nenhum agente roda e nenhum arquivo muda.</p><Select label="Cenário simulado" value={scenario} onChange={setScenario} options={Object.entries(state.scenarios) as [Scenario, string][]} />
          <label className="check"><input type="checkbox" checked={requireApproval} onChange={e => setApproval(e.target.checked)} />Exigir minha aprovação antes de concluir</label></>}
    </aside>
    <footer className="row end"><button type="button" className="ghost" onClick={onClose}>Voltar</button><button className="primary" disabled={busy || !!missing || !!fixable.length || needTests || (parts.length > 1 && !touched.length) || !Object.values(texts).every(v => v.trim())}>Criar execução</button></footer>
  </form></Dialog>;
}

export function Steps({ detail }: { detail: RunDetail }) {
  const { run, stages } = detail;
  const nodes = run.snapshot.workflow.nodes.filter(n => ["agent", "gate", "review", "approval"].includes(n.kind) && (n.kind !== "approval" || run.requireApproval));
  const waiting = run.state === "AWAITING_APPROVAL";
  return <ol className="steps">{nodes.map((n, i) => {
    const visits = stages.filter(s => s.nodeId === n.id);
    const last = visits.at(-1);
    const here = run.node === n.id && isLive(run);
    const [label, tone] = here && run.state !== "BLOCKED" ? detail.working ? ["Trabalhando", "info" as Tone] : waiting ? ["Sua decisão", "warn" as Tone] : ["Próxima", "info" as Tone] : last ? STAGE_STATE[last.state]! : ["Pendente", "idle" as Tone];
    return <li key={n.id} className={here ? "here" : ""} aria-current={here ? "step" : undefined}><b>{i + 1}. {n.name}</b><Badge tone={tone}>{label}</Badge><small>{visits.length > 1 ? `${visits.length} rodadas` : last?.provider ? PROVIDER[last.provider] ?? "Seu computador" : "\u00a0"}</small></li>;
  })}</ol>;
}

export function Runs({ id }: { id?: string }) {
  const { state, go, act, busy } = useApp();
  const [filter, setFilter] = useState<"all" | "live" | "waiting" | "done">("all");
  const [creating, setCreating] = useState(false);
  const nova = isNew(), selected = id ?? (nova ? undefined : state.runs[0]?.id);
  const summary = state.runs.find(r => r.id === selected);
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    setError("");
    if (selected) api<RunDetail>(`runs/${selected}`).then(d => { if (current) setDetail(d); }, e => { if (current) { setDetail(null); setError(e.message); } });
    return () => { current = false; };
  }, [selected, summary?.version, summary?.working, summary?.working ? state.now : 0]);
  const shown = state.runs.filter(r => filter === "all" || (filter === "done" ? !isLive(r) : filter === "live" ? isLive(r) : ["BLOCKED", "AWAITING_APPROVAL"].includes(r.state)));
  const command = (action: string, body: unknown, done?: string) => act(async () => setDetail(await api<RunDetail>(`runs/${selected}/${action}`, body)), done);
  if (nova) return !selected ? <RunList /> : error ? <p className="notice bad" role="alert">{error}</p> : detail && detail.run.id === selected ? <Detail key={selected} detail={detail} busy={busy} command={command} /> : <p className="muted">Carregando…</p>;
  return <>
    <Head title="Execuções" sub="O que as IAs fizeram, o que mudou e o que espera você."><button className="primary" onClick={() => setCreating(true)}>+ Nova execução</button></Head>
    <div className="grid side-main">
      <Card title="Histórico"><Select label="Filtrar" value={filter} onChange={setFilter} options={[["all", "Todas as execuções"], ["live", "Em andamento"], ["waiting", "Aguardando você"], ["done", "Encerradas"]]} />
        <nav className="picker" aria-label="Execuções">{shown.map(r => <button key={r.id} aria-current={r.id === selected} onClick={() => go(`execucoes/${r.id}`)}><b>{r.id}</b><span>{projectName(state.projects, r.projectId)}</span><small>{r.title}</small><StateBadge of={r.state} /></button>)}</nav>
        {!shown.length && <Empty title="Nenhuma execução aqui" />}</Card>
      {error ? <Card><p className="notice bad" role="alert">{error}</p></Card> : detail && detail.run.id === selected ? <Detail key={selected} detail={detail} busy={busy} command={command} />
        : <Card>{selected ? <p className="muted">Carregando…</p> : <Empty title="Nenhuma execução ainda">Crie a primeira para ver o fluxo completo: plano, implementação, testes, revisão e aprovação.</Empty>}</Card>}
    </div>
    {creating && <NewRun onClose={() => setCreating(false)} />}
  </>;
}

function Detail({ detail, busy, command }: { detail: RunDetail; busy: boolean; command: (action: string, body: unknown, done?: string) => Promise<boolean> }) {
  const { state, go } = useApp();
  const { run, events, checkpoints, attempts, stages, decisions } = detail;
  const [dialog, setDialog] = useState<"approve" | "reject" | "resume" | "cancel" | "applied" | "not-applied" | "report" | "apply" | "develop" | null>(null);
  const [all, setAll] = useState(false);
  const [point, setPoint] = useState("");
  const [report, setReport] = useState("");
  // Until the person picks a tab, the one that matters now: the result when it is ready, the conversation before that.
  const [picked, setTab] = useState<"changes" | "answers" | "events" | "details" | null>(null);
  const tab = picked ?? (run.mode !== "real" ? "events" : run.candidate && run.candidate !== run.baseCommit && run.state !== "BLOCKED" ? "changes" : "answers");
  const real = run.mode === "real";
  const { working, outputs } = detail;
  const forChecks = run.state === "AWAITING_APPROVAL" && run.snapshot.workflow.nodes.find(n => n.id === run.node)?.kind === "gate";
  const forDesign = run.state === "AWAITING_APPROVAL" && !forChecks && !!run.snapshot.agents.find(a => a.id === stages.findLast(s => s.kind === "agent")?.agentId)?.design;
  const isUsage = (o: { kind: string }) => o.kind === "agent" || o.kind === "claude";
  // Only Claude Code says how much each answer would cost.
  const uncounted = AIS.filter(ai => ai.id !== "claude-code" && outputs.some(o => o.kind === "agent" && o.body.provider === ai.id)).map(ai => ai.name);
  const writers = stages.filter(s => s.kind === "agent" && s.state === "SUCCEEDED" && run.snapshot.agents.find(a => a.id === s.agentId)?.permissions.write !== "deny").map(s => s.provider);
  const sameReviewer = writers.includes(stages.findLast(s => s.kind === "review" && s.state === "SUCCEEDED")?.provider ?? null);
  const cost = outputs.filter(isUsage).reduce((sum, o) => sum + (o.body.costUsd ?? 0), 0);
  const documentsOnly = real && !!run.snapshot.checks?.length && run.snapshot.checks.every(c => c.endsWith("harness:documentos"));
  const automatic = decisions.some(d => d.kind === "approval-auto");
  const awaiting = run.state === "AWAITING_APPROVAL";
  const questions = detail.questions ?? [];
  const comments = detail.comments ?? [], drafts = comments.filter(t => t.state === "draft").length;
  const reviewable = real && isLive(run) && !working && !run.uncertain && !!run.candidate && run.candidate !== run.baseCommit;
  const frozen = run.snapshot.parts ?? [];
  const plain = frozen.length ? frozen.filter(p => p.write && p.repository).map(p => p.path) : run.snapshot.repository ? [run.snapshot.rootPath!] : [];
  const merges = run.branch ? frozen.length ? frozen.filter(p => p.write && !p.repository).map(p => p.path) : run.snapshot.repository ? [] : [run.snapshot.rootPath!] : [];
  const canApply = run.state === "COMPLETED" && plain.length > 0 && !decisions.some(d => d.kind === "apply");
  const nodes = run.snapshot.workflow.nodes;
  const name = (id: string | null) => nodes.find(n => n.id === id)?.name ?? "nenhuma";
  const points = checkpoints.filter(c => c.nextNode && !["approval", "finish", "pause"].includes(nodes.find(n => n.id === c.nextNode)?.kind ?? ""));
  const running = isLive(run) && !["BLOCKED", "AWAITING_APPROVAL"].includes(run.state);
  const target = point ? points.find(c => c.sequence === Number(point))?.nextNode ?? null : run.resumeNode;
  const log = [...events].reverse();
  /** The answers given in one decision: everything said since the previous one of the same kind. */
  const answersOf = (index: number) => { const since = decisions.slice(0, index).findLast(d => d.kind === "answers")?.at ?? 0; return (detail.messages ?? []).filter(m => m.author === "voce" && m.question && m.at > since && m.at <= decisions[index]!.at); };
  const openReport = () => { setDialog("report"); setReport(""); api<{ markdown: string }>(`runs/${run.id}/report`).then(r => setReport(r.markdown), e => setReport(e.message)); };
  const nova = isNew();
  const branchLine = <p className="muted">{run.snapshot.module && <><b>Módulo {run.snapshot.module.name}</b> · </>}{merges.length ? <>Branch <code>{run.branch}</code></> : frozen.length ? "Cópia das pastas do projeto" : "Cópia da pasta do projeto"}{detail.used && ` · ${thousands(detail.used.tokens)} tokens · ${duration(detail.used.ms)} de trabalho`} · US$ {cost.toFixed(2)} de referência{!!uncounted.length && `, sem contar ${listed(uncounted)}`}</p>;
  const controls = isLive(run) && run.pace && <div className="controls"><PacePicker value={run.pace} disabled={busy} decisions={decisionsOf(run.snapshot.workflow, real && !!run.snapshot.checks?.some(c => !c.endsWith("harness:documentos")))} onChange={pace => void command("control", { pace })} />
      <Limits key={`${run.maxMinutes} ${run.maxTokens}`} run={run} busy={busy} save={body => void command("control", body, "Limites atualizados.")} /></div>;
  const changesView = <>{documentsOnly && <p className="notice info">Esta execução só entrega documentos.</p>}
      {run.workspace ? <Changes run={run} tick={stages.length} reviewing={{ comments, can: reviewable, send: (action, body, done) => command(action, body, done) }} /> : <Empty title="A execução ainda não começou" />}</>;
  const answersView = <Conversation detail={detail} busy={busy} command={command} />;
  const eventsView = <><ul className="log">{(all ? log : log.slice(0, 12)).map(e => <li key={e.sequence}><time>{clockTime(e.at)}</time><b className={`t-${EVENT_TONE[e.kind] ?? "info"}`}>{eventName(e.kind)}</b><span>{e.message}</span></li>)}</ul>{events.length > 12 && <button className="link" onClick={() => setAll(!all)}>{all ? "Mostrar recentes" : `Ver todos (${events.length})`}</button>}</>;
  const detailsView = <div className="stack">
      <section><h3>Objetivo</h3><p className="pre">{run.objective}</p></section><section><h3>Critérios de aceite</h3><p className="pre">{run.criteria}</p></section>
      <section><h3>Decisões</h3>{decisions.length ? <ul className="log">{decisions.map((d, i) => <li key={i}><time>{clockTime(d.at)}</time><b>{decisionName(d.kind)}</b>{d.kind === "answers" ? <span className="stack tight-start">{answersOf(i).map(m => <span key={m.id}><small>{m.question}</small><br /><b>{m.body}</b></span>)}</span> : <span>{d.reason}</span>}</li>)}</ul> : <p className="muted">Nenhuma até agora.</p>}</section>
      <details><summary>Etapas e tentativas</summary><div className="scroll"><table className="list"><thead><tr><th>Etapa</th><th>Resultado</th><th>Tentativas</th></tr></thead><tbody>{stages.map(s => <tr key={s.id}><td><b>{s.name}</b><small>rodada {s.visit}{s.provider ? ` · ${PROVIDER[s.provider] ?? "Seu computador"}${real ? "" : " (simulado)"}` : ""}</small></td><td><StateBadge of={s.state} map={STAGE_STATE} /></td><td>{attempts.filter(a => a.stageId === s.id).length || "nenhuma"}</td></tr>)}</tbody></table></div></details>
      <details><summary>Versões usadas</summary><p className="muted">Como estava cada coisa quando esta execução foi criada. O que você mudar depois vale para as próximas.</p><ul className="plain repos">{run.snapshot.agents.map(a => <li key={a.id}><b>{a.name}</b><small>agente · versão {a.version}</small></li>)}{run.snapshot.skills.map(s => <li key={s.id}><b>{state.skills.find(k => k.id === s.id)?.body.name ?? s.id}</b><small>skill · versão {s.version}</small></li>)}{run.snapshot.context.map(c => <li key={c.name}><b>{c.name}</b><small title={c.digest}>documento lido do projeto</small></li>)}</ul></details>
      {run.workspace && <section><h3>Cópia de trabalho</h3><p className="muted">As IAs trabalham aqui. A pasta do seu projeto só muda quando você decidir.</p><small className="path">{run.workspace}</small></section>}</div>;
  return <section className={nova ? "run-page" : "card run"}>
    {nova ? <header className="run-head"><Mark project={{ id: run.projectId, name: projectName(state.projects, run.projectId) }} size="mid" /><div className="grow"><h1>{run.title}</h1><p className="muted"><button className="link" onClick={() => go(`projetos/${run.projectId}`)}>{projectName(state.projects, run.projectId)}</button> · {run.id}{run.startedAt ? ` · ${duration((run.finishedAt ?? state.now) - run.startedAt)}` : ""}</p></div><span className="row">{!real && <Badge tone="warn">Simulação</Badge>}{working ? <Badge tone="info">{detail.talking ? "Respondendo…" : "Trabalhando…"}</Badge> : <StateBadge of={run.state} />}</span></header>
      : <header className="run-head"><div><h2>{run.id} / {run.title}</h2><p className="muted">{run.snapshot.workflow.name} v{run.snapshot.workflowVersion} · <button className="link" onClick={() => go(`projetos/${run.projectId}`)}>{projectName(state.projects, run.projectId)}</button>
      {run.startedAt ? ` · iniciada às ${clockTime(run.startedAt)} · ${duration((run.finishedAt ?? state.now) - run.startedAt)}` : " · não iniciada"}</p></div><span className="row">{!real && <Badge tone="warn">Simulação</Badge>}{working ? <Badge tone="info">{detail.talking ? "Respondendo…" : "Trabalhando…"}</Badge> : <StateBadge of={run.state} />}</span></header>}
    {!nova && run.branch && branchLine}
    <Steps detail={detail} />
    {!!frozen.length && <p className="muted">Altera: {frozen.filter(p => p.write).map(p => p.slug).join(", ")}{frozen.some(p => !p.write) && ` · Só leitura: ${frozen.filter(p => !p.write).map(p => p.slug).join(", ")}`}</p>}
    {real && run.state === "COMPLETED" && !!merges.length && <p className="notice info">Para aproveitar o resultado, rode <code>git merge {run.branch}</code> em {merges.map((m, i) => <span key={m}>{i ? " e em " : ""}<code>{m}</code></span>)}.</p>}
    {!!questions.length && <Questions key={questions[0]!.round} questions={questions} busy={busy} send={answers => void command("answers", { answers, round: questions[0]!.round }, "Respostas enviadas. A IA continua.")} />}
    {run.blockedReason && !questions.length && <p className="notice warn"><b>Bloqueio:</b> {run.blockedReason}</p>}
    {awaiting && !working && <section className="decision"><div><h3>{forChecks ? "Decisão: rodar os testes?" : forDesign ? "Decisão: aprovar o design?" : "Decisão: aprovar o resultado?"}</h3>
      {forChecks ? <><p>Estes comandos rodam código que o agente acabou de escrever, no seu computador e com o seu acesso. Confira as alterações abaixo antes.</p><pre className="commands">{run.snapshot.checks?.map(c => c.replace(/harness:documentos$/, "conferência de documentos")).join("\n")}</pre></>
        : forDesign ? <p>{real ? "As telas estão em “O que mudou”, na pasta design. Para pedir ajustes, comente no arquivo e envie. Depois da sua aprovação, a IA programa seguindo estas telas." : "Na simulação nenhuma tela é desenhada."}</p> : <p>{!real ? "Testes e revisão passaram na simulação." : `${nodes.some(n => n.kind === "gate") ? "Os testes passaram" : "Os testes estão desligados neste fluxo"} e ${!nodes.some(n => n.kind === "review") ? "a revisão está desligada" : sameReviewer ? "outra sessão da mesma IA revisou" : "outra IA revisou"}. Confira as alterações abaixo.`}</p>}{drafts > 0 && <p><b>Você tem comentários não enviados.</b> Envie ou apague antes de aprovar.</p>}</div>
      <div className="row"><button className="primary" disabled={busy || drafts > 0} onClick={() => setDialog("approve")}>{forChecks ? "Autorizar" : "Aprovar"}</button><button className="secondary" disabled={busy} onClick={() => setDialog("reject")}>{forChecks ? "Não autorizar" : "Negar"}</button></div></section>}
    {canApply && <section className="decision"><div><h3>Falta trazer o resultado para o projeto</h3><p>{automatic ? "Ninguém conferiu este resultado: a execução foi até o fim sozinha. Veja as alterações antes." : "O resultado está aprovado, mas ainda só existe na cópia do Primorion."}</p></div>
      <div className="row"><button className="primary" disabled={busy} onClick={() => setDialog("apply")}>{plain.length > 1 ? "Aplicar nas pastas" : "Aplicar na pasta"}</button></div></section>}
    {documentsOnly && run.state === "COMPLETED" && <section className="decision"><div><h3>Hora de desenvolver?</h3><p>{canApply ? "Aplique antes estes documentos na pasta. " : merges.length ? "Traga antes estes documentos com o git merge acima. " : ""}A próxima execução lê os documentos do projeto e escreve o código a partir deles.</p></div>
      <div className="row"><button className={canApply ? "secondary" : "primary"} disabled={busy} onClick={() => setDialog("develop")}>Iniciar desenvolvimento</button></div></section>}
    {run.uncertain ? <section className="decision"><div><h3>Reconciliar efeito incerto</h3><p>O Primorion não sabe se “{name(run.resumeNode ?? run.node)}” alterou algo. Confira a evidência e diga o que encontrou.</p></div>
        <div className="row"><button className="secondary" onClick={() => setDialog("not-applied")}>Nada foi aplicado</button><button className="secondary" onClick={() => setDialog("applied")}>Foi aplicado</button></div></section>
      : run.state === "BLOCKED" && !questions.length && <section className="decision"><div><h3>Retomar a execução</h3><Select label="Retomar de" value={point} onChange={setPoint} options={[["", run.resumeNode ? `Recomendado: ${name(run.resumeNode)}` : "Escolha um checkpoint"], ...points.map(c => [String(c.sequence), `${cp(c.sequence)} · ${name(c.nextNode)}`] as const)]} /></div>
        <div className="row"><button className="primary" disabled={busy || !target} onClick={() => setDialog("resume")}>Verificar e retomar</button></div></section>}
    {checkpoints.some(c => !c.intact) && <p className="notice bad">Um checkpoint foi alterado fora do Primorion.</p>}
    {!nova && controls}
    <div className="row toolbar">
      {working && detail.talking && <button className="danger" onClick={() => void command("stop", {}, "Interrompendo a resposta.")}>Interromper a resposta</button>}
      {working && !detail.talking && <><span className="muted">{PROVIDER[stages.at(-1)?.provider ?? ""] ?? "O agente"} está trabalhando. Pode levar vários minutos; você pode sair desta tela.</span><button className="danger" onClick={() => void command("stop", {}, "Interrompendo e desfazendo a etapa incompleta.")}>Interromper agora</button></>}
      {(running || (awaiting && run.pace === "fim" && !isFinalApproval(run.snapshot.workflow, run.node))) && !working && <button className="primary" disabled={busy || drafts > 0} onClick={() => void command("advance", {})}>{run.state === "PENDING" ? "Iniciar execução" : PACE[run.pace ?? "decisao"][2]}</button>}
      {run.state === "PENDING" && !working && <span className="muted">Criada, mas ainda não começou.</span>}
      <button className="ghost" onClick={openReport}>Relatório</button>
      {isLive(run) && !working && <button className="ghost bad" disabled={busy || run.uncertain} title={run.uncertain ? "Reconcilie o efeito incerto antes" : undefined} onClick={() => setDialog("cancel")}>Cancelar execução</button>}
    </div>
    {nova ? <>
      {real && <Part title="Conversa" start><div className="run-talk">{answersView}</div></Part>}
      {real && <Part title="O que mudou" note={tab === "changes" ? "Pronto para você conferir" : undefined} start={tab === "changes"}>{changesView}</Part>}
      {controls && <Part title="Ritmo e limites" note={PACE[run.pace ?? "decisao"][0]}>{controls}</Part>}
      <Part title="Eventos" note={`${events.length} ${events.length === 1 ? "registro" : "registros"}`} start={!real}>{eventsView}</Part>
      <Part title="Detalhes" note="O pedido, as decisões e as versões usadas">{run.branch && branchLine}{detailsView}</Part></>
      : <><div className="tabs" role="tablist">{([...(real ? [["answers", "Conversa"], ["changes", "O que mudou"]] : []), ["events", "Eventos"], ["details", "Detalhes"]] as [typeof tab, string][]).map(([key, label]) => <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>{label}</button>)}</div>{tab === "changes" ? changesView : tab === "answers" ? answersView : tab === "events" ? eventsView : detailsView}</>}
    {(dialog === "approve" || dialog === "reject") && <ReasonDialog title={forChecks ? (dialog === "approve" ? "Autorizar as verificações desta versão?" : "Não autorizar as verificações?") : dialog === "approve" ? `Aprovar ${run.id}?` : `Negar ${run.id}?`} label="Motivo da decisão" confirm={forChecks ? (dialog === "approve" ? "Autorizar" : "Não autorizar") : dialog === "approve" ? "Aprovar" : "Negar"} danger={dialog === "reject"}
      body={dialog === "approve" ? (forChecks ? "Vale só para esta versão do código. Se o agente corrigir algo, você decide de novo." : "A decisão vale só para o resultado que está na tela.") : "A execução para e pode ser retomada depois."} onClose={() => setDialog(null)}
      onConfirm={reason => command("decide", { decision: dialog === "approve" ? "approved" : "rejected", reason, fingerprint: detail.fingerprint }, "Decisão registrada.").then(async ok => { if (ok && dialog === "approve" && (forChecks || forDesign)) await command("advance", {}); return ok; })} />}
    {dialog === "apply" && <Dialog title={`Aplicar ${run.id} na pasta?`} onClose={() => setDialog(null)}><div className="stack"><p>Os arquivos alterados serão gravados em {plain.map((p, i) => <span key={p}>{i ? " e " : ""}<code>{p}</code></span>)}, inclusive exclusões. Se algum deles mudou na pasta depois do início da execução, nada é gravado.</p>
      <footer className="row end"><button className="ghost" onClick={() => setDialog(null)}>Voltar</button><button className="primary" disabled={busy} onClick={() => void command("apply", { fingerprint: detail.fingerprint }, "Resultado aplicado na pasta.").then(ok => { if (ok) setDialog(null); })}>Aplicar</button></footer></div></Dialog>}
    {dialog === "resume" && <ReasonDialog title={`Retomar de “${name(target)}”?`} label="O que mudou desde o bloqueio" confirm="Autorizar retomada" body="Se o limite de correções acabou, a retomada libera exatamente mais uma." onClose={() => setDialog(null)}
      onConfirm={reason => command("resume", { reason, checkpoint: point ? Number(point) : null }, "Retomada autorizada.")} />}
    {dialog === "cancel" && <ReasonDialog title={`Cancelar ${run.id}?`} label="Motivo" confirm="Cancelar execução" danger body="Uma execução cancelada não pode ser reaberta. O histórico continua disponível." onClose={() => setDialog(null)} onConfirm={reason => command("cancel", { reason }, "Execução cancelada.")} />}
    {(dialog === "applied" || dialog === "not-applied") && <ReasonDialog title={dialog === "applied" ? "Confirmar que o efeito foi aplicado?" : "Confirmar que nada foi aplicado?"} label="Evidência conferida" confirm="Registrar"
      body={dialog === "applied" ? (real ? "O que está na pasta da execução vira um commit na branch dela." : "A etapa não será repetida.") : (real ? "O que ficou sem commit na pasta da execução será apagado, e a etapa poderá ser refeita." : "A etapa poderá ser refeita quando você autorizar a retomada.")} onClose={() => setDialog(null)} onConfirm={evidence => command("reconcile", { finding: dialog, evidence }, "Reconciliação registrada.")} />}
    {dialog === "develop" && <NewRun projectId={run.projectId} moduleId={run.snapshot.module?.id ?? null} start="completo" onClose={() => setDialog(null)} seed={{
      title: `Desenvolver: ${run.title}`.slice(0, 160), objective: `Desenvolva, de ponta a ponta, o que os documentos deste projeto descrevem.\n\nPedido original:\n${run.objective}`.slice(0, 4000),
      criteria: "O programa roda seguindo só o README.\nOs testes passam.\nTudo o que os documentos pedem funciona ou está nas pendências, com o motivo." }} />}
    {dialog === "report" && <Dialog wide title={`Relatório de ${run.id}`} onClose={() => setDialog(null)}><div className="doc-body">{report ? <Markdown text={report} /> : "Gerando…"}</div>
      <footer className="row end"><button className="primary" disabled={!report} onClick={() => { const url = URL.createObjectURL(new Blob([report], { type: "text/markdown" })); const a = document.createElement("a"); a.href = url; a.download = `${run.id}.md`; a.click(); URL.revokeObjectURL(url); }}>Baixar .md</button></footer></Dialog>}
  </section>;
}

/** A part of the run that opens in place. What is closed is not loaded. */
function Part({ title, note, start = false, children }: { title: string; note?: string | undefined; start?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(start);
  return <section className="card part"><button className="part-head" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name={open ? "down" : "right"} /><h2>{title}</h2>{note && <small>{note}</small>}</button>{open && <div className="part-body">{children}</div>}</section>;
}

function Limits({ run, busy, save }: { run: Run; busy: boolean; save: (body: { maxMinutes: number | null; maxTokens: number | null }) => void }) {
  const [minutes, setMinutes] = useState(run.maxMinutes?.toString() ?? "");
  const [tokens, setTokens] = useState(run.maxTokens ? String(run.maxTokens / 1000) : "");
  const next = { maxMinutes: minutes ? Number(minutes) : null, maxTokens: tokens ? Math.round(Number(tokens) * 1000) : null };
  return <details open={!!run.maxMinutes || !!run.maxTokens}><summary>Limites{run.maxMinutes || run.maxTokens ? "" : " · nenhum"}</summary><form className="row bottom" onSubmit={e => { e.preventDefault(); save(next); }}><Input label="Tempo (min)" type="number" value={minutes} onChange={setMinutes} placeholder="Sem limite" /><Input label="Tokens (mil)" type="number" value={tokens} onChange={setTokens} placeholder="Sem limite" />
    <button className="secondary" disabled={busy || (next.maxMinutes === run.maxMinutes && next.maxTokens === run.maxTokens)}>Salvar</button></form></details>;
}

/** What the agents actually answered, newest round last. Real runs only. */
/** What happened, in the order it happened, as a conversation: the AIs speak first, the operator answers here or by the buttons. */
function Conversation({ detail, busy, command }: { detail: RunDetail; busy: boolean; command: (action: string, body: unknown, done?: string) => Promise<boolean> }) {
  const { run, outputs, stages, decisions, messages = [], working, talking } = detail;
  const { state, setDirty } = useApp();
  const [text, setText] = useState("");
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { setDirty(!!text.trim()); return () => setDirty(false); }, [!!text.trim()]);
  // Each answer has a record of the AI that gave it, in the same order.
  const spoke = outputs.filter(o => o.kind === "agent" && o.stageId.endsWith("-conversa") && o.body.outcome === "answered").map(o => PROVIDER[String(o.body.provider)]);
  const said: { at: number; who: "me" | "agent" | "system"; name: string; body: ReactNode }[] = [
    ...outputs.filter(o => !["agent", "claude", "design"].includes(o.kind)).map(o => {
      const stage = stages.find(s => s.id === o.stageId);
      return { at: o.at, who: o.kind === "checks" ? "system" as const : "agent" as const, name: `${stage?.name ?? "IA"}${stage && stage.visit > 1 ? ` · rodada ${stage.visit}` : ""}${o.kind !== "checks" && stage?.provider ? ` · ${PROVIDER[stage.provider]}` : ""}`,
        body: o.kind === "checks" ? (o.body as StageChecks).checks.map(c => <div key={c.command}><p className="row"><Badge tone={c.passed ? "ok" : "bad"}>{c.passed ? "Passou" : "Falhou"}</Badge><code>{checkName(c.command)}</code><small>{c.detail} · {duration(c.elapsedMs)}</small></p>{c.output && <details><summary>Ver a saída</summary><pre className="diff output">{c.output}</pre></details>}</div>) : <Answer kind={o.kind} body={o.body} /> };
    }),
    ...messages.map(m => ({ at: m.at, who: m.author === "voce" ? "me" as const : m.author === "ia" ? "agent" as const : "system" as const, name: m.author === "voce" ? "Você" : m.author === "ia" ? spoke[messages.filter(o => o.author === "ia").indexOf(m)] ?? "IA" : "Primorion", body: <>{m.question && <p className="asked">{m.question}</p>}{m.author === "ia" ? <Markdown text={m.body} /> : <p className="pre">{m.body}</p>}</> })),
    ...decisions.filter(d => !["answers", "edit"].includes(d.kind)).map(d => { const alone = d.kind.endsWith("-auto"); return { at: d.at, who: alone ? "system" as const : "me" as const, name: alone ? "Primorion, sozinho" : "Você", body: <p className="pre"><b>{DECIDED[`${d.kind.replace("-auto", "")}:${d.decision}`] ?? "Decisão registrada"}.</b>{!alone && d.reason && ` ${d.reason}`}</p> }; }),
  ].sort((a, b) => a.at - b.at);
  if (run.state === "BLOCKED" && !detail.questions?.length && run.blockedReason) said.push({ at: Infinity, who: "system", name: "Primorion", body: <p><b>Não dá para seguir ainda.</b> {run.blockedReason}</p> });
  useEffect(() => { const box = end.current?.parentElement; if (box) box.scrollTop = box.scrollHeight; }, [said.length, talking]);
  const talkers = state.real.ais.filter(a => a.ready), [chosen, setChosen] = useState("");
  const ai = talkers.find(a => a.id === chosen)?.id ?? talkers[0]?.id;
  const why = !run.workspace ? "A conversa começa quando a execução começar." : !ai ? "Nenhuma IA está ativada e ligada para conversar. Veja em Configurações." : run.uncertain ? "Reconcilie o efeito incerto antes." : working && !talking ? "A IA está trabalhando nesta etapa. Você pode escrever quando ela terminar." : "";
  const send = async () => { if (await command("ask", { body: text, ai })) setText(""); };
  return <div className="talk-box"><div className="talk-feed" role="log" aria-label="Conversa da execução">
      {!said.length && <Empty title="A IA fala primeiro">Quando a execução começar, o resultado de cada etapa e as perguntas aparecem aqui.</Empty>}
      {said.map((m, i) => <article key={i} className={m.who}><header><b>{m.name}</b>{m.at !== Infinity && <time>{clockTime(m.at)}</time>}</header><div className="stack tight-start">{m.body}</div></article>)}
      {talking && <p className="muted" role="status">A IA está lendo o resultado para responder…</p>}<div ref={end} /></div>
    <form className="talk-write" onSubmit={e => { e.preventDefault(); void send(); }}><textarea aria-label="Mensagem para a IA" rows={2} maxLength={4000} value={text} disabled={!!why || talking} placeholder={why || "Pergunte ou diga o que pensa. Ex.: falta alguma coisa? Posso seguir?"} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (text.trim() && !busy) void send(); } }} />
      {talkers.length > 1 && <Select label="Conversar com" value={ai!} onChange={setChosen} options={talkers.map(a => [a.id, PROVIDER[a.id]!] as const)} />}
      <button className="primary" disabled={busy || !!why || !!talking || !text.trim()}>Enviar</button></form>
    <small className="muted">Cada mensagem usa um pouco da sua cota. Aqui a IA só lê e responde. Para aprovar, use os botões.</small></div>;
}
const checkName = (command: string) => command.replace(/harness:documentos$/, "conferência de documentos").replace(/harness:credenciais$/, "conferência de senhas e chaves");
const DECIDED: Record<string, string> = {
  "checks:approved": "Testes autorizados", "checks:rejected": "Testes não autorizados", "approval:approved": "Resultado aprovado", "approval:rejected": "Resultado negado", "cancel:cancelled": "Execução cancelada",
  "comments:sent": "Comentários enviados", "apply:applied": "Resultado aplicado", "reconciliation:applied": "Efeito confirmado", "reconciliation:not-applied": "Nada tinha sido aplicado",
};
const LET_AI = "Decida você e registre a escolha.";
/** The questions that hold the run. Options are shortcuts: any answer can be typed. */
function Questions({ questions, busy, send }: { questions: readonly OpenQuestion[]; busy: boolean; send: (answers: readonly string[]) => void }) {
  const { setDirty } = useApp();
  const [answers, setAnswers] = useState<readonly string[]>(questions.map(() => ""));
  const dirty = answers.some(a => a.trim());
  useEffect(() => { setDirty(dirty); return () => setDirty(false); }, [dirty]);
  const set = (i: number, value: string) => setAnswers(answers.map((a, n) => n === i ? value : a));
  return <form className="questions" onSubmit={e => { e.preventDefault(); send(answers); }}><h3>{questions.length === 1 ? "A IA precisa de uma resposta para continuar" : `A IA precisa de ${questions.length} respostas para continuar`}</h3>
    {questions.map((q, i) => <fieldset key={i}><legend>{q.pergunta}</legend>{q.motivo && <p className="muted">{q.motivo}</p>}
      <div className="row">{[...q.opcoes.slice(0, 6), LET_AI].map((o, n) => <button type="button" key={n} className="choice" aria-pressed={answers[i] === o} onClick={() => set(i, answers[i] === o ? "" : o)}>{o === LET_AI ? "Decida você" : o}{n === 0 && q.opcoes.length > 1 && <small> recomendada</small>}</button>)}</div>
      <textarea aria-label={`Resposta: ${q.pergunta}`} rows={2} maxLength={2000} value={answers[i]} placeholder="Escolha acima ou escreva a sua resposta" onChange={e => set(i, e.target.value)} /></fieldset>)}
    <button className="primary" disabled={busy || !answers.every(a => a.trim())}>Responder e continuar</button></form>;
}
function Answer({ kind, body }: { kind: string; body: StagePlan | StageWork | StageReview }) {
  const items = (title: string, list: readonly string[]) => list.length > 0 && <div><b>{title}</b><ul className="bullets">{list.map((t, i) => <li key={i}>{t}</li>)}</ul></div>;
  return <><p className="pre">{body.resumo}</p>
    {kind === "plan" && <>{items("Passos", (body as StagePlan).passos)}{items("Riscos", (body as StagePlan).riscos)}</>}
    {kind === "review" && items("Achados", (body as StageReview).achados.map(a => `${a.gravidade === "bloqueante" ? "Bloqueante" : "Melhoria"} · ${a.arquivo}: ${a.descricao}`))}
    {"pendencias" in body && items("Pendências", body.pendencias)}</>;
}
