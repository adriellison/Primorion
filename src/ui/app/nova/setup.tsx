import { useEffect, useState, type ReactNode } from "react";
import { api } from "../api.ts";
import { FolderPicker } from "../projects.tsx";
import { Badge, Input, useApp } from "../ui.tsx";
import { Icon, Symbol, type IconName } from "./icons.tsx";
import { Skeleton, Spinner, StepLine } from "./motion.tsx";
import { ActivationWork, InstallWork, nextStep, standing, useReport, useSteps, type Tool } from "./tools.tsx";
import { dressed } from "./dress.tsx";
import { isStill } from "./still.ts";
import "./setup.css";

const STEPS = ["Do seu jeito", "Pasta dos projetos", "Ativar uma IA"] as const;
const TRIO: readonly (readonly [IconName, string, string])[] = [["pen", "Você pede", "Escreve em português o que quer no seu software."], ["studio", "A IA faz", "Trabalha em uma cópia. Uma escreve, outra confere."], ["check", "Você decide", "Nada muda na sua pasta sem a sua aprovação."]];

/** The first opening. Every step can be skipped, and “Configurar depois” opens the program at once. */
export function Setup({ start }: { start: number }) {
  const { state, act, go } = useApp();
  const [at, setAt] = useState(start), [way, setWay] = useState<"forward" | "back">("forward");
  const move = (to: number) => { setWay(to > at ? "forward" : "back"); setAt(to); };
  const leave = (setup: "depois" | "feita") => void act(() => api("settings", { setup })).then(() => go(""));
  const foot = (next: ReactNode, back = true) => <footer className="foot">{back ? <button className="secondary" onClick={() => move(at - 1)}><Icon name="back" />Voltar</button> : <span />}{next}</footer>;
  const air = dressed(state)("air");
  return <div className="setup">{air && <air.Draw still={air.still || isStill(state.settings.motion)} />}<header><button className="secondary" onClick={() => leave("depois")}>Configurar depois</button></header>
    <main id="conteudo" tabIndex={-1}><div className="setup-card arrive"><div className="setup-logo"><Symbol />Primorion</div>
      {at > 0 && <ol className="way" aria-label="Passos">{STEPS.map((name, i) => <li key={name} className={i + 1 < at ? "done" : i + 1 === at ? "now" : ""} aria-current={i + 1 === at ? "step" : undefined}>{i > 0 && <i aria-hidden="true" />}<b>{i + 1 < at ? <Icon name="check" /> : i + 1}</b>{name}</li>)}</ol>}
      <div key={at} className={`setup-page ${way}`}>{at === 0 ? <Welcome foot={foot(<button className="primary" onClick={() => move(1)}>Começar</button>, false)} />
        : at === 1 ? <Look foot={foot(<button className="primary" onClick={() => move(2)}>Continuar</button>)} />
        : at === 2 ? <Where foot={(ready, keep) => foot(<><button className="secondary" onClick={() => move(3)}>Pular este passo</button><button className="primary" disabled={!ready} onClick={() => void keep().then(ok => { if (ok) move(3); })}>Continuar</button></>)} />
        : <First foot={<footer className="foot"><button className="secondary" onClick={() => move(2)}><Icon name="back" />Voltar</button>{state.real.ready ? <button className="primary" onClick={() => leave("feita")}>Abrir o Primorion</button> : <button className="secondary" onClick={() => leave("depois")}>Pular este passo</button>}</footer>} />}</div></div></main></div>;
}
function Welcome({ foot }: { foot: ReactNode }) {
  return <><div><h1>Bem-vindo ao Primorion</h1><p className="lead">Um lugar para dirigir as IAs que você já tem. São três passos curtos, e dá para pular todos.</p></div>
    <ul className="trio">{TRIO.map(([icon, name, text]) => <li key={name}><Icon name={icon} /><b>{name}</b><small>{text}</small></li>)}</ul>{foot}</>;
}
function Look({ foot }: { foot: ReactNode }) {
  const { state, act } = useApp(), { settings } = state, [picked, setPicked] = useState<Record<string, string>>({});
  // Marked at once; if it could not be saved, it goes back to what is.
  const choose = (patch: Record<string, string>) => { setPicked({ ...picked, ...patch }); void act(() => api("settings", patch)).then(() => setPicked({})); };
  const pick = (name: string, value: string, label: string, note: string, look?: ReactNode) => <label key={value}><input type="radio" name={name} checked={(picked[name] ?? settings[name]) === value} onChange={() => choose({ [name]: value })} />{look}<span>{label}{note && <small>{note}</small>}</span></label>;
  return <><div><h1>Do seu jeito</h1><p className="lead">Dá para trocar quando quiser, em Configurações.</p></div>
    <fieldset className="picks"><legend>Tema</legend>{([["system", "Igual ao computador"], ["light", "Claro"], ["dark", "Escuro"]] as const).map(([value, label]) => pick("theme", value, label, "", <i className={`look ${value}`} aria-hidden="true" />))}</fieldset>
    {state.program && <fieldset className="picks"><legend>Onde o Primorion abre</legend>{pick("opening", "window", "Janela própria", "Um programa como os outros.")}{pick("opening", "browser", "Navegador", "Uma aba no navegador que você usa.")}</fieldset>}{foot}</>;
}
function Where({ foot }: { foot: (ready: boolean, keep: () => Promise<boolean>) => ReactNode }) {
  const { state, act } = useApp(), [folder, setFolder] = useState(state.settings.projectsRoot ?? ""), [picking, setPicking] = useState(false);
  return <><div><h1>Onde ficam os seus projetos?</h1><p className="lead">É só para a escolha de pasta começar no lugar certo. O Primorion não lê nem muda nada nela agora.</p></div>
    <div className="with-action"><Input label="Pasta" value={folder} onChange={setFolder} max={500} placeholder="C:\Projetos" /><button className="secondary" onClick={() => setPicking(true)}><Icon name="folder" />Procurar</button></div>
    {foot(!!folder.trim(), () => act(() => api("settings", { projectsRoot: folder })))}{picking && <FolderPicker start={folder} onClose={() => setPicking(false)} onPick={path => { setFolder(path); setPicking(false); }} />}</>;
}
/** What each account gives today, checked in the pages of each company on 25/12/2026. Limits change, so none is written as a number. */
const ACCOUNTS = [
  ["chatgpt", "ChatGPT", "Serve até a conta gratuita", "codex", "Funciona com a sua conta do ChatGPT. No plano gratuito o limite é menor; nos pagos, dá para trabalhar mais."],
  ["claude", "Claude, pago", "Plano Pro ou maior", "claude", "Já vem no seu plano pago e é a mais simples de instalar no Windows. A conta gratuita do Claude não serve."],
  ["google", "Google", "A conta do Gmail", "agy", "Funciona com a sua conta do Google, com uma cota gratuita por semana."],
  ["nenhuma", "Nenhuma, ou não sei", "Começar de graça", "opencode", "Grátis e sem criar conta: usa modelos gratuitos. É o jeito de experimentar sem gastar. Depois você pode somar outra."],
] as const;
type Account = (typeof ACCOUNTS)[number][0];
const kept = (): Account | "" => { try { const v = localStorage.getItem("primorion-conta"); return ACCOUNTS.some(a => a[0] === v) ? v as Account : ""; } catch { return ""; } };
/** From the account the person has to the one AI to begin with, and from there one button at a time. */
function First({ foot }: { foot: ReactNode }) {
  const { state, busy } = useApp(), r = useReport(), steps = useSteps(r), { report } = r;
  const [account, setAccount] = useState<Account | "">(kept);
  // Installing the Linux restarts the computer: the next opening comes back to this step.
  useEffect(() => { if (state.settings.setup !== "ia" && !state.real.ready) void api("settings", { setup: "ia" }).catch(() => {}); }, []);
  const choose = (value: Account) => { setAccount(value); try { localStorage.setItem("primorion-conta", value); } catch { /* only for this time */ } };
  const install = report?.installation, activation = report?.verification, agents = report?.tools.filter(t => t.group === "agent") ?? [], ready = agents.filter(t => t.released?.ready);
  const chosen = ACCOUNTS.find(a => a[0] === account), pick = chosen && agents.find(t => t.command === chosen[3]), blocked = busy || r.moving || r.paused;
  const closed = !!report && ["closed", "failed"].includes(report.wsl.state);
  const look = <p className="notice info row"><span className="grow">O Linux está fechado, e pode ser que a IA já esteja nele.</span><button className="secondary" disabled={blocked} onClick={() => void r.send("linux", "check", { linux: true })}>{r.doing === "linux" && <Spinner />}Olhar no Linux</button></p>;
  return <><div><h1>{ready.length ? "Tudo pronto" : "Vamos ligar a primeira IA"}</h1><p className="lead">{ready.length ? `${ready.map(t => t.name).join(" e ")} já pode trabalhar nos seus projetos.` : "É ela que faz o trabalho nos seus projetos. Uma já basta."}</p></div>
    {r.error && <p className="notice bad" role="alert">{r.error}</p>}
    <fieldset className="picks two"><legend>Qual destas contas você já tem?</legend>{ACCOUNTS.map(([id, name, note]) => <label key={id}><input type="radio" name="conta" checked={account === id} onChange={() => choose(id)} /><span>{name}<small>{note}</small></span></label>)}</fieldset>
    {!report || report.checkedAt === null ? <Skeleton kind="items" rows={2} label="Olhando o que já está instalado" /> : <>
      {pick && <Path key={pick.command} tool={pick} why={chosen![4]} r={r} run={steps.run} />}
      {closed && pick && pick.state === "missing" && pick.home === "Linux" && look}
      <details className="others"><summary>Ver todas as IAs</summary><ul className="setup-list">{agents.map(t => { const next = nextStep(t), [label, tone] = standing(t); return <li key={t.command} className={t.released?.ready ? "on" : ""}><div className="line-top"><div className="grow"><b>{t.name}</b><small>{t.needsLinux && t.state === "missing" ? "Precisa do Linux que o Windows traz (WSL)." : t.purpose}</small></div><Badge tone={tone}>{label}</Badge>
        {next && <button className={next.kind === "activate" ? "primary" : "secondary"} disabled={blocked} onClick={() => steps.run(t)} aria-label={`${next.label}: ${t.name}`}>{next.label}</button>}</div>
        {t !== pick && install?.tool === t.command && <InstallWork work={install} />}{t !== pick && activation && activation.tool === t.key && <ActivationWork work={activation} />}</li>; })}</ul></details></>}
    {foot}{steps.dialogs}</>;
}
/** The recommended one: why it, what is still missing, and one button for the next step. */
function Path({ tool: t, why, r, run }: { tool: Tool; why: string; r: ReturnType<typeof useReport>; run: (t: Tool) => void }) {
  const { busy } = useApp(), { installation: install, verification } = r.report!, next = nextStep(t), done = !!t.released?.ready, there = t.state !== "missing" && t.state !== "checking";
  const inLinux = t.install.some(s => s.where === "Terminal do Ubuntu"), restarted = install?.tool === "wsl" && install.state === "done";
  const mine = install && (install.tool === t.command || (install.tool === "wsl" && inLinux)) ? install : null, activation = verification && verification.tool === t.key ? verification : null;
  const account = t.install.some(s => / login$/.test(s.command)), now = done ? 9 : there ? 3 : t.needsLinux ? 1 : 2;
  const at = (n: number) => now > n ? "done" as const : "next" as const;
  return <section className={`path ${done ? "on" : ""}`} aria-label={`Recomendada: ${t.name}`}><header><div className="grow"><small>Recomendada para você</small><h2>{t.name}</h2></div>{next && !restarted && <button className="primary" disabled={busy || r.moving || r.paused} onClick={() => run(t)}>{{ linux: "Instalar o Linux", install: `Instalar o ${t.name}`, login: "Entrar na conta", activate: `Ativar o ${t.name}`, update: "Atualizar", fix: "Resolver" }[next.kind]}</button>}</header>
    <p>{why}</p>
    <ol className="step-lines">{inLinux && <StepLine state={at(1)}><span>Instalar o Linux que o Windows traz</span>{now === 1 && <small>É onde ela roda, separada do resto do computador. O computador reinicia uma vez. Na volta, o Ubuntu pede para criar um nome e uma senha: anote, porque ela é pedida ao instalar.</small>}</StepLine>}
      <StepLine state={at(2)}><span>Instalar o {t.name}{account ? " e entrar na sua conta" : ""}</span>{now === 2 && <small>O Primorion abre a janela e roda os comandos oficiais. Você só responde o que ela perguntar.</small>}</StepLine>
      <StepLine state={at(3)}><span>Ativar</span>{now === 3 && <small>O Primorion confere uma vez, em uma pasta vazia, se consegue controlá-la. Leva alguns minutos.</small>}</StepLine></ol>
    {restarted && <p className="notice warn"><b>Agora reinicie o computador.</b> Quando voltar, abra o Primorion: ele continua daqui.</p>}
    {mine && !restarted && <InstallWork work={mine} />}{activation && <ActivationWork work={activation} />}</section>;
}
