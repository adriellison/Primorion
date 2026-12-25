import { listed } from "../../catalog/ais.ts";
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import "./app.css";
import { api, loadState, type State } from "./api.ts";
import { Agents, Mcps, Skills } from "./catalog.tsx";
import { DiagnosticsPage, Help, Incidents, News, Settings } from "./operations.tsx";
import { Overview } from "./overview.tsx";
import { Projects } from "./projects.tsx";
import { Runs } from "./runs.tsx";
import { AppContext, Dialog, isLive, plural, readyNames } from "./ui.tsx";
import { Workflows } from "./workflows.tsx";
import { Frame, TITLES } from "./nova/frame.tsx";
import { Symbol } from "./nova/icons.tsx";
import { isNew } from "./nova/switch.ts";
import { Releases } from "./nova/releases.tsx";
import { Panel } from "./nova/panel.tsx";
import { SettingsPage } from "./nova/settings.tsx";
import { Home } from "./nova/home.tsx";
import { Store } from "./nova/store.tsx";
import { STORE } from "../../catalog/store.ts";
import { Projects as NewProjects } from "./nova/projects.tsx";

declare const UI_VERSION: string;
const PAGES: Record<string, readonly [string, string, (id?: string) => ReactElement]> = {
  "": ["◈", "Visão geral", () => <Overview />], projetos: ["▣", "Projetos", id => <Projects id={id} />], execucoes: ["▶", "Execuções", id => <Runs id={id} />],
  workflows: ["◇", "Fluxos", id => <Workflows id={id} />], agentes: ["▥", "Agentes", id => <Agents id={id} />], skills: ["▤", "Skills", id => <Skills id={id} />],
  mcps: ["⊕", "MCPs", id => <Mcps id={id} />], erros: ["!", "Erros & aprendizado", id => <Incidents id={id} />], diagnostico: ["✓", "Diagnóstico", id => <DiagnosticsPage key={id} start={id} />], configuracoes: ["⚙", "Configurações", () => <Settings />], ajuda: ["?", "Ajuda", () => <Help />],
};
/** Reached from the version number, not from the menu. */
const NEWS = ["", "Novidades", () => <News />] as const;
/** The new interface, screen by screen. What is not here yet opens the current screen inside the new shell. */
const NEW = isNew(), NEW_PAGES: Record<string, (id?: string) => ReactElement> = { "": () => <Home />, painel: () => <Panel />, configuracoes: id => <SettingsPage id={id} />, projetos: id => <NewProjects id={id} />, loja: id => <Store key={id} id={id} />, novidades: () => <Releases /> };
if (NEW) document.documentElement.dataset.ui = "nova";
/** “system” follows the computer, also when it changes with the Primorion open. */
const systemDark = matchMedia("(prefers-color-scheme: dark)");
const paint = (theme: string | undefined) => { document.documentElement.dataset.theme = theme === "dark" || theme === "light" ? theme : systemDark.matches ? "dark" : "light"; };
paint(document.documentElement.dataset.theme);
const readRoute = () => location.hash.replace(/^#\/?/, "");

/** A small notice in the corner of the program, on any screen. Corrections do not ask for anything, so they do not appear here. */
function UpdatePop({ update, act, busy }: { update: State["update"]; act: (work: () => Promise<unknown>, done?: string) => Promise<boolean>; busy: boolean }) {
  // “Depois” holds until the program opens again; the version stays in the menu and in Configurações.
  const [hidden, setHidden] = useState("");
  // A failure is told here only when it followed a click here.
  const [asked, setAsked] = useState(false);
  if (!update?.latest || update.small || update.later || !(["newer", "downloading", "ready"].includes(update.state) || (asked && update.state === "failed")) || hidden === `${update.latest} ${update.state === "ready"}`) return null;
  const send = (action: string, done?: string) => void act(() => api("updates", { action }), done), hide = () => setHidden(`${update.latest} ${update.state === "ready"}`);
  return <div className="update-pop" role="status"><b>{update.state === "ready" ? "Pronta para instalar" : update.state === "failed" ? "A atualização não deu certo" : "Nova versão do Primorion"}</b>
    <p>{update.state === "ready" ? `A ${update.latest} já foi baixada. Você ainda usa a ${update.installed}.` : update.state === "downloading" ? `Baixando a ${update.latest}… Pode continuar usando.` : update.state === "failed" ? update.reason : `A ${update.latest} está disponível. A sua é a ${update.installed}.`}</p>
    {update.state === "ready" ? <div className="row"><button className="primary" disabled={busy} onClick={() => send("install")}>Instalar e reiniciar</button><button className="ghost" disabled={busy} onClick={() => send("later", "Certo. A versão nova é instalada quando você desligar o Primorion.")}>Depois</button></div>
      : update.state === "downloading" ? <hr /> : <div className="row"><button className="primary" disabled={busy} onClick={() => { setAsked(true); send(update.state === "failed" ? "check" : "download"); }}>{update.state === "failed" ? "Tentar de novo" : "Atualizar"}</button><button className="ghost" onClick={hide}>Depois</button></div>}</div>;
}

function Shell() {
  const [state, setState] = useState<State | null>(null);
  const [offline, setOffline] = useState("");
  const [route, setRoute] = useState(readRoute);
  const [stopping, setStopping] = useState(false);
  const [pending, setPending] = useState(0);
  const [toast, setToast] = useState<Readonly<{ bad: boolean; text: string }> | null>(null);
  const dirty = useRef(false);
  const accepted = useRef(route);
  const refresh = useCallback(async () => {
    try { setState(await loadState()); setOffline(""); } catch (e) { setOffline((e as Error).message); }
  }, []);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => { if (!document.hidden) void refresh(); }, 5000);
    const onHash = () => {
      const next = readRoute();
      if (next === accepted.current) return;
      if (dirty.current && !confirm("Há alterações não salvas. Sair mesmo assim?")) { history.replaceState(null, "", `#/${accepted.current}`); return; }
      dirty.current = false;
      accepted.current = next;
      setRoute(next);
      document.querySelector("main")?.scrollTo(0, 0);
    };
    const onLeave = (e: BeforeUnloadEvent) => { if (dirty.current) e.preventDefault(); };
    addEventListener("hashchange", onHash);
    addEventListener("beforeunload", onLeave);
    return () => { clearInterval(timer); removeEventListener("hashchange", onHash); removeEventListener("beforeunload", onLeave); };
  }, []);
  useEffect(() => { if (toast && !toast.bad) { const t = setTimeout(() => setToast(null), 4500); return () => clearTimeout(t); } }, [toast]);
  const [page = "", id] = route.split("/");
  // A notification, once, and only when a function arrived. Corrections stay in the notes.
  const feature = (version: string) => version.split(".").slice(0, 2).join(".");
  const [fresh, setFresh] = useState(() => { try { const last = localStorage.getItem("harness-versao-vista"); localStorage.setItem("harness-versao-vista", UI_VERSION); return !!last && feature(last) !== feature(UI_VERSION); } catch { return false; } });
  useEffect(() => { if (page === "novidades") setFresh(false); if (!fresh) return; const t = setTimeout(() => setFresh(false), 12_000); return () => clearTimeout(t); }, [fresh, page]);
  const entry = page === "novidades" ? NEWS : PAGES[page] ?? PAGES[""]!;
  useEffect(() => { document.title = `${NEW ? TITLES[page] ?? "Início" : entry[1]} · Primorion`; }, [entry, page]);
  useEffect(() => {
    if (!state) return;
    const apply = () => paint(state.settings.theme);
    apply(); document.documentElement.dataset.density = state.settings.density;
    systemDark.addEventListener("change", apply);
    return () => systemDark.removeEventListener("change", apply);
  }, [state?.settings.theme, state?.settings.density]);
  const act = async (work: () => Promise<unknown>, done?: string) => {
    setPending(n => n + 1);
    setToast(null);
    try { await work(); if (done) setToast({ bad: false, text: done }); return true; }
    catch (e) { setToast({ bad: true, text: (e as Error).message }); return false; }
    finally { await refresh(); setPending(n => n - 1); }
  };
  const problems = state?.problems ?? [], live = state?.runs.filter(isLive).length ?? 0, ready = state ? readyNames(state.real) : [];
  const waiting = state?.runs.filter(r => ["BLOCKED", "AWAITING_APPROVAL"].includes(r.state)).length ?? 0;
  // Until the first answer, what index.html already drew stays as it is.
  if (!state && !offline) return <div className="opening" role="status"><Symbol />Abrindo o Primorion…<hr /></div>;
  const notices = <>{state && state.version !== UI_VERSION && <p className="notice bad" role="alert"><b>Esta tela é da versão {UI_VERSION}, mas o Primorion aberto é {state.version ? `da ${state.version}` : "mais antigo"}.</b> Ela pode mostrar informação errada. Feche o Primorion por completo, abra de novo e recarregue a página.</p>}{state?.settings.paused && <p className="notice warn row" role="status"><span><b>Tudo está parado.</b> Nenhuma IA e nenhum teste rodam até você religar. As execuções abertas continuam salvas.</span><button className="primary" disabled={pending > 0 || !!offline} onClick={() => void act(() => api("resume-all", {}), "Pronto para trabalhar. Retome as execuções quando quiser.")}>Voltar a trabalhar</button></p>}{offline && <p className="notice bad" role="alert">{offline}{state && " Os dados abaixo podem estar desatualizados."}</p>}</>;
  const content = <>{state ? <AppContext.Provider value={{ state, refresh, act, busy: pending > 0 || !!offline, go: path => { location.hash = `#/${path}`; }, setDirty: d => { dirty.current = d; } }}>{(NEW && NEW_PAGES[page] || entry[2])(id || undefined)}</AppContext.Provider> : !offline && <p className="muted">Carregando…</p>}</>;
  const crumb = NEW && page === "loja" ? STORE.find(i => i.id === id)?.title ?? "" : id && id !== "novo" && !["diagnostico", "configuracoes"].includes(page) ? id.startsWith("p-") ? state?.projects.find(p => p.id === id)?.name ?? id : id : "";
  return <>{NEW ? <Frame page={page} id={id} crumb={crumb} state={state} offline={!!offline} working={!!state && !state.settings.paused && state.runs.some(r => r.working)} onStop={() => setStopping(true)} notices={notices}>{content}</Frame> : <div className="shell">
    <a className="skip" href="#conteudo" onClick={e => { e.preventDefault(); document.querySelector("main")?.focus(); }}>Ir para o conteúdo</a>
    <aside><div className="brand"><Symbol /><div><b>Primorion</b><small>Controle local</small></div></div>
      <nav aria-label="Principal">{Object.entries(PAGES).map(([key, [icon, label]]) => <a key={key} href={`#/${key}`} aria-current={entry === PAGES[key] ? "page" : undefined}><i aria-hidden="true">{icon}</i>{label}{key === "execucoes" && waiting > 0 && <em title="Aguardando você">{waiting}</em>}{key === "diagnostico" && !!problems.length && <em title={problems.join(" ")}>{problems.length}</em>}</a>)}</nav>
      <footer><i className={`dot ${offline ? "bad" : !state ? "idle" : problems.length ? "warn" : "ok"}`} /><div>{offline ? <b>O Primorion está fechado</b> : !state ? <b>Abrindo…</b> : problems.length ? <a href="#/diagnostico"><b>Precisa de atenção</b><small>{problems[0]}</small></a> : <b>Pronto para usar</b>}
        {state && !offline && <small>{live ? plural(live, "execução em aberto", "execuções em aberto") : "Nenhuma execução em aberto"}</small>}{state?.version && (state.program && state.update && ["newer", "downloading", "ready"].includes(state.update.state) ? <a className="version new" href="#/configuracoes" title="Ver a versão nova">Versão {state.version} · há a {state.update.latest}</a> : <a className="version" href="#/novidades" title="Ver o que mudou em cada versão">Versão {state.version} · Novidades</a>)}</div></footer></aside>
    <div className="body"><header className="top"><span>{entry[1]}{crumb && ` / ${crumb}`}</span><div>{state && !state.settings.paused && <button className="stop-all" disabled={!!offline} onClick={() => setStopping(true)}>Parar os agentes</button>}{state && <a className={`badge ${state.real.ready ? "ok" : "warn"}`} href="#/configuracoes" title="Clique para escolher as IAs">{state.settings.paused ? "Tudo parado" : ready.length ? `${ready.length === 1 ? "IA dos projetos" : "IAs dos projetos"}: ${listed(ready)}` : "Nenhuma IA para os projetos: só simulação"}</a>}</div></header>
      <main id="conteudo" tabIndex={-1}>{notices}{content}</main></div></div>}
    {stopping && state && <AppContext.Provider value={{ state, refresh, act, busy: pending > 0, go: () => {}, setDirty: () => {} }}><Dialog title="Parar os agentes agora?" onClose={() => setStopping(false)}><div className="stack"><p>As IAs e os testes em andamento são interrompidos agora. A etapa que não terminou é desfeita, e as anteriores ficam salvas. Nada novo começa até você clicar em “Voltar a trabalhar”.</p>
      <footer className="row end"><button className="ghost" onClick={() => setStopping(false)}>Voltar</button><button className="danger" onClick={() => { setStopping(false); void act(() => api("stop-all", {}), "Tudo parado."); }}>Parar os agentes</button></footer></div></Dialog></AppContext.Provider>}
    {state?.program && !state.settings.paused && !offline && <UpdatePop update={state.update} act={act} busy={pending > 0} />}
    {fresh && !toast && page !== "novidades" && <div className="toast news" role="status" popover="manual" ref={el => { el?.showPopover(); }}><span><b>Chegou novidade no Primorion</b><small>Versão {UI_VERSION}</small></span><a href="#/novidades">Ver o que mudou</a><button className="icon" aria-label="Dispensar" onClick={() => setFresh(false)}>✕</button></div>}
    {toast && <div className={`toast ${toast.bad ? "bad" : ""}`} role={toast.bad ? "alert" : "status"} popover="manual" ref={el => { el?.showPopover(); }}><span>{toast.text}</span><button className="icon" aria-label="Dispensar" onClick={() => setToast(null)}>✕</button></div>}
  </>;
}
createRoot(document.getElementById("root")!).render(<Shell />);
