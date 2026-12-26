import { useCallback, useEffect, useState } from "react";
import { api, type Diagnostics as Report } from "../api.ts";
import { ActivateDialog, Command, GROUPS, RELEASE, versionOf, type Verifiable } from "../operations.tsx";
import { Badge, dateTime, Dialog, Fold, useApp, type Tone } from "../ui.tsx";
import { Icon } from "./icons.tsx";
import { Done, Progress, Skeleton, Spinner, StepLine } from "./motion.tsx";

export type Tool = Report["tools"][number];
type Kind = Tool["can"][number];

/** The report of this computer, asked again while something is moving. */
export function useReport() {
  const { state, act } = useApp(), paused = !!state.settings.paused;
  const [report, setReport] = useState<Report | null>(null), [error, setError] = useState(""), [doing, setDoing] = useState("");
  const load = useCallback(() => api<Report>("diagnostics").then(r => { setReport(r); setError(""); }, e => setError(e.message)), []);
  useEffect(() => { void load(); }, [paused]);
  const working = !!report?.installation && ["running", "checking"].includes(report.installation.state);
  const moving = !!report && (working || (!paused && (report.checking || report.checkedAt === null || !!report.verification?.running)));
  useEffect(() => { if (!moving) return; const timer = setInterval(() => void load(), 1000); return () => clearInterval(timer); }, [moving]);
  const send = async (key: string, action: string, body: object = {}) => { setDoing(key); const ok = await act(async () => { setReport(await api<Report>(`diagnostics/${action}`, body)); }); setDoing(""); return ok; };
  return { report, error, doing, moving, working, paused, send };
}
type Reporter = ReturnType<typeof useReport>;

/** The one thing to do next with a tool. */
export function nextStep(t: Tool): Readonly<{ kind: Kind | "linux" | "activate"; label: string }> | null {
  if (t.state === "checking") return null;
  const can = (kind: Kind) => t.can.includes(kind);
  if (t.state === "missing") return can("install") ? t.needsLinux ? { kind: "linux", label: "Instalar o Linux" } : { kind: "install", label: "Instalar" } : null;
  if (can("fix")) return { kind: "fix", label: "Resolver" };
  if (t.test?.ok === false && can("login") && /conta/.test(t.test.detail)) return { kind: "login", label: "Entrar na conta" };
  if ((t.state === "old" || t.latest) && can("update")) return { kind: "update", label: "Atualizar" };
  if (t.released && (!t.released.ready || t.released.changed)) return { kind: "activate", label: t.released.ready ? "Conferir de novo" : "Ativar" };
  return null;
}
export function standing(t: Tool): readonly [string, Tone] {
  if (t.state === "checking") return ["Verificando", "idle"];
  if (t.state === "missing") return t.test?.ok ? ["Funcionando", "ok"] : t.group === "essential" ? ["Falta instalar", "bad"] : ["Não instalado", "idle"];
  if (t.state === "old") return ["Antiga demais", "bad"];
  if (t.test?.ok === false) return [/conta/.test(t.test.detail) ? "Falta entrar na conta" : "Precisa de atenção", "warn"];
  if (t.latest) return t.latest.security ? ["Atualização de segurança", "warn"] : ["Há versão nova", "info"];
  if (t.released) return t.released.ready ? t.released.changed ? ["Mudou de versão", "warn"] : ["Ativada", "ok"] : ["Instalada", "info"];
  return ["Pronto", "ok"];
}

/** What is about to run, before anything opens. */
export function InstallDialog({ tool, kind, onClose, onStart }: { tool: Tool; kind: Kind; onClose: () => void; onStart: () => void }) {
  const login = tool.install.filter(s => / login$/.test(s.command)), title = { install: `Instalar o ${tool.name}`, update: `Atualizar o ${tool.name}`, login: `Entrar na conta do ${tool.name}`, fix: `Resolver o ${tool.name}` }[kind];
  const steps = kind === "login" ? login : kind === "fix" ? tool.fix : kind === "update" ? [{ where: "", command: tool.updateCommand ?? "" }] : tool.install;
  return <Dialog title={title} onClose={onClose}><div className="stack">
    <p>O Primorion abre uma janela do terminal e roda {steps.length === 1 ? "o comando oficial abaixo" : "os comandos oficiais abaixo, na ordem"}. Você acompanha tudo por aqui.</p>
    <ol className="step-lines">{steps.map((s, i) => <StepLine key={i} state="next"><code className="shell-line">{s.command}</code>{"note" in s && s.note && <small>{s.note}</small>}</StepLine>)}</ol>
    <p className="notice info">Se pedir senha, conta ou confirmação, responda na janela que abrir. O Primorion não vê nem guarda o que você digita lá.{tool.restart && kind === "install" && " No fim, será preciso reiniciar o computador."}</p>
    <footer className="row end"><button className="ghost" onClick={onClose}>Voltar</button><button className="primary" onClick={onStart}>Abrir e {{ install: "instalar", update: "atualizar", login: "entrar", fix: "resolver" }[kind]}</button></footer></div></Dialog>;
}
export function InstallWork({ work }: { work: NonNullable<Report["installation"]> }) {
  const going = work.state === "running" || work.state === "checking", at = work.state === "checking" ? work.steps.length : work.step - 1;
  if (work.state === "done") return <div className="kit-work ok" role="status"><div className="step-line"><Done /><div><b>{work.kind === "login" ? "Conta conectada" : work.kind === "update" ? "Atualizado" : work.kind === "fix" ? "Resolvido" : "Instalado"}</b>{work.detail && <small>{work.detail}</small>}</div></div></div>;
  if (work.state === "failed") return <div className="kit-work bad" role="alert"><div><b>Não deu certo desta vez</b><p>{work.detail}</p></div></div>;
  return <div className="kit-work" role="status"><div className="row"><b>{work.state === "checking" ? "Conferindo se ficou pronto…" : `Passo ${work.step} de ${work.steps.length}`}</b><small>{going && work.state === "running" ? "Acompanhe na janela que abriu" : ""}</small></div>
    <Progress value={(at + .5) / (work.steps.length + 1)} label={`Andamento: ${work.name}`} />
    <ol className="step-lines">{work.steps.map((s, i) => <StepLine key={i} state={i < at ? "done" : i === at ? "now" : "next"}><span>{s.note ?? s.command}</span></StepLine>)}<StepLine state={work.state === "checking" ? "now" : "next"}><span>Conferir se ficou pronto</span></StepLine></ol></div>;
}
/** Why an AI was not turned on, for who does not program: what it means and what to do. The words of the checks stay under "Ver detalhes". */
const CAUSES: readonly (readonly [RegExp, (name: string) => string, string])[] = [
  [/não respondeu com os modelos|O Google não respondeu/, n => `O serviço do ${n} não respondeu.`, "Quase sempre é a internet ou o serviço fora do ar por um momento. Confira a sua internet, espere alguns minutos e ative de novo."],
  [/saiu da lista gratuita/, n => `A IA gratuita que o Primorion usa no ${n} não é mais oferecida.`, "Atualize o Primorion. Se ele já está na última versão, conte para nós em Ajuda."],
  [/ login|na conta|conectado à sua conta/, n => `Falta entrar na sua conta do ${n}.`, "Entre na conta pelo Diagnóstico e ative de novo."],
  [/Faltam -|Faltam /, n => `O ${n} deste computador está desatualizado.`, "Atualize pelo Diagnóstico e ative de novo."],
  [/sem internet/, () => "O computador está sem internet.", "Conecte e ative de novo."],
  [/isolamento não iniciou/, () => "A proteção que separa a IA dos seus arquivos não ligou.", "Reinicie o computador e ative de novo. Se repetir, abra o Diagnóstico: ele mostra o que falta instalar."],
  [/Conseguiu /, n => `O ${n} passou de um limite de segurança no teste.`, "O teste usa só arquivos inventados, nada seu foi tocado. Por isso ele fica bloqueado. Atualize-o pelo Diagnóstico e ative de novo."],
  [/Interromper|continuou rodando|encerramento/, n => `O ${n} não parou quando pedimos.`, "Feche outros programas pesados e ative de novo."],
  [/Git /, () => "O Git não está pronto neste computador.", "Instale pelo Diagnóstico e ative de novo."],
  [/instalado: |Não respondeu/, n => `O ${n} não abriu.`, "Instale de novo pelo Diagnóstico e depois ative."],
];
export function whyNot(lines: readonly string[], name: string): readonly [what: string, todo: string] {
  const failed = lines.filter(l => /^\s*FALHA/.test(l)).join(" "), cause = CAUSES.find(([said]) => said.test(failed));
  return cause ? [cause[1](name), cause[2]] : ["Um dos testes de segurança não terminou como devia.", "Ative de novo. Se repetir, copie os detalhes e conte para nós em Ajuda."];
}
export function ActivationWork({ work }: { work: NonNullable<Report["verification"]> }) {
  const name = RELEASE.find(([key]) => key === work.tool)?.[1];
  const [what, todo] = work.running || work.ok ? ["", ""] : whyNot(work.lines, name ?? "");
  if (!work.running) return <div className={`kit-work ${work.ok ? "ok" : "bad"}`} role={work.ok ? "status" : "alert"}><div className="step-line">{work.ok && <Done />}<div><b>{work.ok ? `${name} ativado` : `O ${name} ainda não foi ativado`}</b>{work.ok ? <small>Já pode trabalhar nos seus projetos.</small> : <><p>{what}</p><p><b>O que fazer:</b> {todo}</p><small>As outras IAs continuam funcionando.</small></>}</div></div>{!work.ok && <details><summary>Ver detalhes</summary><pre className="output">{work.lines.join("\n")}</pre><button className="link" onClick={() => void navigator.clipboard?.writeText(work.lines.join("\n"))}>Copiar os detalhes</button></details>}</div>;
  return <div className="kit-work" role="status"><div className="row"><b>Ativando o {name}…</b><small>Leva alguns minutos. Você pode sair desta tela.</small></div><Progress label={`Ativando o ${name}`} /><small>{work.lines.at(-1) ?? "Começando…"}</small><details><summary>Ver tudo</summary><pre className="output">{work.lines.join("\n")}</pre></details></div>;
}

/** Runs the next step of a tool: the window for the commands, or the activation. */
export function useSteps(r: Reporter) {
  const [asking, setAsking] = useState<Readonly<{ tool: Tool; kind: Kind }> | null>(null), [activating, setActivating] = useState<Verifiable | null>(null);
  const run = (t: Tool) => { const next = nextStep(t), linux = r.report?.tools.find(x => x.command === "wsl"); if (!next) return; if (next.kind === "activate") setActivating(t.key); else if (next.kind === "linux") { if (linux) setAsking({ tool: linux, kind: "install" }); } else setAsking({ tool: t, kind: next.kind }); };
  const dialogs = <>{asking && <InstallDialog {...asking} onClose={() => setAsking(null)} onStart={() => { const { tool, kind } = asking; setAsking(null); void r.send(tool.command, "install", { tool: tool.command, kind }); }} />}
    {activating && r.report && <ActivateDialog tool={activating} platform={r.report.platform} onClose={() => setActivating(null)} onStart={() => { const tool = activating; setActivating(null); void r.send(tool, "verify", { tool }); }} />}</>;
  return { run, dialogs, setActivating };
}

function Line({ tool: t, r, run }: { tool: Tool; r: Reporter; run: (t: Tool) => void }) {
  const report = r.report!, { busy } = useApp(), [open, setOpen] = useState(false);
  const windows = report.platform.startsWith("win32"), next = nextStep(t), [label, tone] = standing(t), main = t.places[0];
  const where = t.places.map(p => p.system === "Linux" && windows ? "Linux (WSL)" : p.system).join(" e ");
  const install = report.installation?.tool === t.command ? report.installation : null, verification = t.key && report.verification?.tool === t.key ? report.verification : null;
  const testable = !!t.key || t.command === "docker", blocked = busy || r.moving || r.paused, shut = !!install && ["running", "checking"].includes(install.state);
  return <li><div className="kit-head"><div className="grow"><b>{t.name}</b><small>{t.purpose}{main && ` · ${versionOf(t.command, main.version)}`}{where && ` · ${where}`}</small></div>
      {t.state === "checking" ? <Spinner /> : <Badge tone={tone}>{label}</Badge>}
      {next ? <button className={next.kind === "activate" ? "primary" : "secondary"} disabled={blocked} onClick={() => run(t)} aria-label={`${next.label}: ${t.name}`}>{next.label}</button> : t.state === "missing" && !t.can.length && !t.test?.ok && <a className="secondary" href={t.site} target="_blank" rel="noreferrer">Site oficial<Icon name="leave" /></a>}
      <button className="icon" aria-expanded={open} aria-label={`Detalhes: ${t.name}`} onClick={() => setOpen(!open)}><Icon name="down" /></button></div>
    {install && <InstallWork work={install} />}{verification && <ActivationWork work={verification} />}
    {t.needsLinux && !shut && t.state === "missing" && open && <p className="notice info">O {t.name} roda no Linux que o Windows traz (WSL). Instale o Linux primeiro e reinicie o computador.</p>}
    {open && <div className="kit-more">{!!t.places.length && <dl className="facts wide">{t.places.map(p => [<dt key={p.system}>{p.system}</dt>, <dd key={`${p.system}-f`} className="path">{p.file}</dd>])}</dl>}
      {t.minimum && <small>Versão mínima: {t.minimum}. {t.state === "old" && t.why}</small>}{t.latest && <small>A versão {t.latest.version} está disponível.</small>}
      {t.test && <span className={t.test.ok ? "t-ok" : "t-bad"}>{t.test.detail}</span>}
      {t.released && t.state !== "missing" && <small>{t.released.ready ? `Ativada em ${dateTime(t.released.at!)}, com a versão ${t.released.version}.` : /npm run/.test(t.released.reason) ? "Ainda não ativada neste computador." : t.released.reason}</small>}
      {(t.fix.length ? t.fix : t.state === "missing" ? t.install : []).map((s, i) => <div key={i} className="stack"><small>{s.where}{s.note && `. ${s.note}`}</small><Command text={s.command} /></div>)}
      {t.updateCommand && t.state !== "missing" && (t.latest || t.state === "old") && <Command text={t.updateCommand} />}
      <div className="row">{testable && <button className="link" disabled={blocked} onClick={() => void r.send(t.command, "test", { tool: t.key ?? t.command })}>{r.doing === t.command ? "Testando…" : t.command === "docker" ? "Testar" : "Testar a conta"}</button>}{t.released?.ready && !t.released.changed && <button className="link" disabled={blocked} onClick={() => run({ ...t, released: { ...t.released!, changed: true }, latest: null, test: null })}>Conferir de novo</button>}<a className="link" href={t.site} target="_blank" rel="noreferrer">Página oficial</a></div></div>}</li>;
}

export function Tools({ start }: { start?: string | undefined }) {
  const r = useReport(), { report } = r, steps = useSteps(r), { busy } = useApp();
  useEffect(() => { const wanted = RELEASE.find(([, , id]) => start === `liberar-${id}`)?.[0]; if (wanted) steps.setActivating(wanted); }, []);
  const head = <header className="page-head"><div><h1>Diagnóstico</h1><p>O que o Primorion usa neste computador, e o que falta.</p></div>{report && <div className="row"><button className="secondary" disabled={busy || r.moving || r.paused} onClick={() => void r.send("updates", "updates")}>{r.doing === "updates" && <Spinner />}{r.doing === "updates" ? "Procurando…" : "Procurar atualizações"}</button><button className="primary" disabled={busy || r.moving || r.paused} onClick={() => void r.send("check", "check")}>{(report.checking || r.doing === "check") && <Spinner />}{report.checking || r.doing === "check" ? "Verificando…" : "Verificar de novo"}</button></div>}</header>;
  if (!report) return <>{head}{r.error ? <p className="notice bad" role="alert">{r.error}</p> : <Skeleton kind="items" rows={4} label="Verificando" />}</>;
  const updates = report.tools.filter(t => t.latest), asking = report.checkedAt === null;
  return <>{head}{r.error && <p className="notice bad" role="alert">{r.error}</p>}
    <section className={`verdict ${asking ? "" : report.problems.length ? "warn" : "ok"}`} role="status">{asking ? r.paused ? <Icon name="stop" /> : <Spinner /> : report.problems.length ? <Icon name="alert" /> : <Done />}
      <div className="grow"><b>{asking ? r.paused ? "Este computador ainda não foi conferido" : "Olhando este computador…" : report.problems.length ? report.problems.join(" ") : "Tudo pronto para usar"}</b>{!asking && <small>{updates.length ? `Há versão nova de ${updates.map(t => t.name).join(", ")}. ` : ""}Conferido em {dateTime(report.checkedAt!)}.</small>}</div></section>
    {report.wsl.state !== "none" && report.wsl.state !== "read" && <p className={`notice ${report.wsl.state === "failed" ? "warn" : "info"} row`}><span className="grow">{report.wsl.state === "failed" ? `O Linux (${report.wsl.name}) não respondeu.` : `O Linux (${report.wsl.name}) está fechado, e algumas IAs ficam nele. Para olhar lá dentro, o Primorion precisa abri-lo.`}</span><button className="secondary" disabled={busy || r.moving || r.paused} onClick={() => void r.send("linux", "check", { linux: true })}>{r.doing === "linux" && <Spinner />}Olhar no Linux também</button></p>}
    {GROUPS.map(([group, title, note]) => <Fold key={group} id={`diag-${group}`} title={title} note={note}>
      {group === "local" && report.suggestion && <p><b>Modelo que cabe aqui: {report.suggestion.model}</b> ({report.suggestion.sizeGb.toLocaleString("pt-BR")} GB). {report.suggestion.fast ? "Cabe na placa de vídeo, então responde rápido." : "Rodaria no processador: funciona, mas devagar."}</p>}
      <ul className="kit">{report.tools.filter(t => t.group === group).map(t => <Line key={t.command} tool={t} r={r} run={steps.run} />)}</ul></Fold>)}
    {!!report.distros.length && <Fold id="diag-wsl" title="Linux dentro do Windows (WSL)" note="Os sistemas Linux instalados neste Windows."><ul className="plain">{report.distros.map(d => <li key={d.name}><div className="grow"><b>{d.name}</b><small>{d.system ?? "Versão desconhecida: ele está fechado"}{d.standard && ". É o padrão, onde o Primorion procura as ferramentas"}.</small></div><Badge tone={d.running ? "ok" : "idle"}>{d.running ? "Aberto" : "Fechado"}</Badge></li>)}</ul></Fold>}
    <Fold id="diag-protecao" title="Como os agentes ficam presos" note="O que impede um agente de mexer onde não deve."><ul className="plain"><li><i className="dot ok" /><div><b>O que a IA faz</b><small>Fica presa à pasta da execução e não abre sites.</small></div></li><li><i className="dot warn" /><div><b>Os testes do projeto</b><small>Ainda rodam direto no seu computador, com o seu acesso, depois da sua autorização.</small></div></li></ul></Fold>
    <Fold id="diag-banco" title="Onde o Primorion guarda tudo" note="Projetos, execuções, agentes e configurações ficam em um só arquivo."><dl className="facts wide"><dt>Arquivo</dt><dd className="path">{report.database.path}</dd><dt>Situação</dt><dd>{report.database.integrity === "ok" ? "Sem defeitos." : "Arquivo com defeito. Feche o Primorion e restaure um backup."}</dd><dt>Para suporte</dt><dd>{report.platform} · SQLite {report.database.sqlite} · organização {report.database.schema}</dd></dl></Fold>
    {steps.dialogs}</>;
}
