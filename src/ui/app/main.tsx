import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import "./app.css";
import { api, loadState, type State } from "./api.ts";
import { Agents, Mcps, Skills } from "./catalog.tsx";
import { arrived, Help, Incidents } from "./operations.tsx";
import { Runs } from "./runs.tsx";
import { AppContext, Dialog } from "./ui.tsx";
import { Workflows } from "./workflows.tsx";
import { Frame, TITLES } from "./nova/frame.tsx";
import { Releases } from "./nova/releases.tsx";
import { Panel } from "./nova/panel.tsx";
import { SettingsPage } from "./nova/settings.tsx";
import { Home } from "./nova/home.tsx";
import { Progress } from "./nova/motion.tsx";
import { Setup } from "./nova/setup.tsx";
import { keepStill } from "./nova/still.ts";
import { SeasonNotice, seasonNow } from "./nova/dress.tsx";
import { ownBar, TitleBar } from "./nova/titlebar.tsx";
import { Tools } from "./nova/tools.tsx";
import { Store } from "./nova/store.tsx";
import { Alone, ALONE, FileDoor } from "./nova/installer.tsx";
import { ask } from "./nova/titlebar.tsx";
import { paintColours } from "./nova/themes.tsx";
import { seasonOf } from "../../catalog/seasons.ts";
import { STORE } from "../../catalog/store.ts";
import { Projects } from "./nova/projects.tsx";

declare const UI_VERSION: string, UI_TITLE: string;
const PAGES: Record<string, (id?: string) => ReactElement> = {
  "": () => <Home />, painel: () => <Panel />, projetos: id => <Projects id={id} />, execucoes: id => <Runs id={id} />, erros: id => <Incidents id={id} />,
  workflows: id => <Workflows id={id} />, agentes: id => <Agents id={id} />, skills: id => <Skills id={id} />, mcps: id => <Mcps id={id} />, loja: id => <Store key={id} id={id} />,
  diagnostico: id => <Tools start={id} />, configuracoes: id => <SettingsPage id={id} />, ajuda: () => <Help />, novidades: () => <Releases />,
};
/** What index.html draws while this loads. It goes on, the same, until the first answer, and then fades. */
const first = document.querySelector<HTMLElement>("#root .opening"), OPENING = { html: first?.innerHTML ?? "", scene: first?.dataset.enfeite ?? "off", season: first?.dataset.epoca ?? "", move: first?.dataset.mover ?? "on" };
const Opening = ({ leaving }: { leaving?: boolean }) => <div className={`opening ${leaving ? "leaving" : ""}`} data-enfeite={OPENING.scene} data-epoca={OPENING.season} data-mover={OPENING.move} {...(leaving ? { "aria-hidden": true } : { role: "status" })} dangerouslySetInnerHTML={{ __html: OPENING.html }} />;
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
    <p>{update.state === "ready" ? `A ${update.latest} já foi baixada. Você ainda usa a ${update.installed}.` : update.state === "downloading" ? `Baixando a ${update.latest}… ${arrived(update.received)}Pode continuar usando.` : update.state === "failed" ? update.reason : `A ${update.latest} está disponível. A sua é a ${update.installed}.`}</p>
    {update.state === "ready" ? <div className="row"><button className="primary" disabled={busy} onClick={() => send("install")}>Instalar e reiniciar</button><button className="ghost" disabled={busy} onClick={() => send("later", "Certo. A versão nova é instalada quando você desligar o Primorion.")}>Depois</button></div>
      : update.state === "downloading" ? <Progress label={`Baixando a versão ${update.latest}`} /> : <div className="row"><button className="primary" disabled={busy} onClick={() => { setAsked(true); send(update.state === "failed" ? "check" : "download"); }}>{update.state === "failed" ? "Tentar de novo" : "Atualizar"}</button><button className="ghost" onClick={hide}>Depois</button></div>}</div>;
}

/** The window of the installer: the look in use and one file, without the rest of the program. */
function InstallerOnly() {
  const [state, setState] = useState<State | null>(null), [pending, setPending] = useState(0), refresh = useCallback(async () => { try { setState(await loadState()); } catch { /* The next answer brings it. */ } }, []);
  useEffect(() => { void refresh(); const t = setInterval(refresh, 5000); addEventListener("primorion-arquivo", refresh); document.title = "Instalador do Primorion"; return () => { clearInterval(t); removeEventListener("primorion-arquivo", refresh); }; }, []);
  useEffect(() => keepStill(state?.settings.motion), [state?.settings.motion]);
  useEffect(() => { if (!state) return; const season = seasonNow(state)?.id; if (season) document.documentElement.dataset.season = season; paint(state.settings.theme); paintColours(state.settings, document.documentElement.dataset.theme === "dark", !!season); }, [state]);
  const act = async (work: () => Promise<unknown>) => { setPending(n => n + 1); try { await work(); return true; } catch { return false; } finally { await refresh(); setPending(n => n - 1); } };
  return state && <AppContext.Provider value={{ state, refresh, act, busy: pending > 0, go: path => ask(`abrir/${path}`), setDirty: () => {} }}><Alone /></AppContext.Provider>;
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
  useEffect(() => { document.title = `${page === "comecar" ? "Bem-vindo" : TITLES[page] ?? "Início"} · Primorion`; }, [page]);
  useEffect(() => keepStill(state ? state.settings.motion : { auto: "system", still: "off" }[OPENING.move]), [state?.settings.motion]);
  const season = seasonNow(state)?.id;
  useEffect(() => { const { dataset } = document.documentElement; if (season) dataset.season = season; else delete dataset.season; }, [season]);
  useEffect(() => {
    if (!state) return;
    const apply = () => { paint(state.settings.theme); paintColours(state.settings, document.documentElement.dataset.theme === "dark", !!season); };
    apply(); document.documentElement.dataset.density = state.settings.density;
    systemDark.addEventListener("change", apply);
    return () => systemDark.removeEventListener("change", apply);
  }, [state?.settings.theme, state?.settings.density, state?.settings.colours, state?.settings.themes, season]);
  const act = async (work: () => Promise<unknown>, done?: string) => {
    setPending(n => n + 1);
    setToast(null);
    try { await work(); if (done) setToast({ bad: false, text: done }); return true; }
    catch (e) { setToast({ bad: true, text: (e as Error).message }); return false; }
    finally { await refresh(); setPending(n => n - 1); }
  };
  // The first opening shows itself once, and only to whoever has nothing here yet.
  const [veil, setVeil] = useState(true), loaded = !!state;
  useEffect(() => { if (!loaded) return; if (!readRoute() && ["", "ia"].includes(state!.settings.setup ?? "") && !state!.projects.length && !state!.runs.length) location.hash = state!.settings.setup ? "#/comecar/ia" : "#/comecar"; const t = setTimeout(() => setVeil(false), 320); return () => clearTimeout(t); }, [loaded]);
  // Until the first answer, what index.html already drew stays as it is.
  const bar = ownBar(state) && <TitleBar state={state} />;
  if (!state && !offline) return <>{bar}<Opening /></>;
  const notices = <>{state && state.version !== UI_VERSION && <p className="notice bad" role="alert"><b>Esta tela é da versão {UI_VERSION}, mas o Primorion aberto é {state.version ? `da ${state.version}` : "mais antigo"}.</b> Ela pode mostrar informação errada. Feche o Primorion por completo, abra de novo e recarregue a página.</p>}{state?.settings.paused && <p className="notice warn row" role="status"><span><b>Tudo está parado.</b> Nenhuma IA e nenhum teste rodam até você religar. As execuções abertas continuam salvas.</span><button className="primary" disabled={pending > 0 || !!offline} onClick={() => void act(() => api("resume-all", {}), "Pronto para trabalhar. Retome as execuções quando quiser.")}>Voltar a trabalhar</button></p>}{offline && <p className="notice bad" role="alert">{offline}{state && " Os dados abaixo podem estar desatualizados."}</p>}</>;
  const content = <>{state ? <AppContext.Provider value={{ state, refresh, act, busy: pending > 0 || !!offline, go: path => { location.hash = `#/${path}`; }, setDirty: d => { dirty.current = d; } }}>{(PAGES[page] ?? PAGES[""]!)(id || undefined)}</AppContext.Provider> : !offline && <p className="muted">Carregando…</p>}</>;
  const crumb = page === "loja" ? id === "criar-tema" ? "Criar tema" : id?.startsWith("editar-") ? "Editar tema" : STORE.find(i => i.id === id)?.title ?? "" : id && id !== "novo" && !["diagnostico", "configuracoes"].includes(page) ? id.startsWith("p-") ? state?.projects.find(p => p.id === id)?.name ?? id : id : "";
  const over = <>{bar}{veil && !offline && <Opening leaving />}{pending > 0 && <div className="top-bar" aria-hidden="true"><i /></div>}</>;
  const lost = <>{offline && <p className="notice bad" role="alert">{offline}</p>}</>;
  return <>{over}{page === "comecar" && state ? <AppContext.Provider value={{ state, refresh, act, busy: pending > 0 || !!offline, go: path => { location.hash = `#/${path}`; }, setDirty: () => {} }}>{lost}<Setup start={id === "ia" ? 3 : 0} /></AppContext.Provider> : <Frame page={page} id={id} crumb={crumb} state={state} offline={!!offline} working={!!state && !state.settings.paused && state.runs.some(r => r.working)} onStop={() => setStopping(true)} notices={notices}>{content}</Frame>}
    {stopping && state && <AppContext.Provider value={{ state, refresh, act, busy: pending > 0, go: () => {}, setDirty: () => {} }}><Dialog title="Parar os agentes agora?" onClose={() => setStopping(false)}><div className="stack"><p>As IAs e os testes em andamento são interrompidos agora. A etapa que não terminou é desfeita, e as anteriores ficam salvas. Nada novo começa até você clicar em “Voltar a trabalhar”.</p>
      <footer className="row end"><button className="ghost" onClick={() => setStopping(false)}>Voltar</button><button className="danger" onClick={() => { setStopping(false); void act(() => api("stop-all", {}), "Tudo parado."); }}>Parar os agentes</button></footer></div></Dialog></AppContext.Provider>}
    {state?.program && !state.settings.paused && !offline && <UpdatePop update={state.update} act={act} busy={pending > 0} />}
    {state && !offline && <AppContext.Provider value={{ state, refresh, act, busy: pending > 0, go: path => { location.hash = `#/${path}`; }, setDirty: () => {} }}><FileDoor /></AppContext.Provider>}
    {state && !offline && !fresh && !veil && page !== "comecar" && <AppContext.Provider value={{ state, refresh, act, busy: pending > 0, go: path => { location.hash = `#/${path}`; }, setDirty: () => {} }}><SeasonNotice key={seasonOf(new Date(state.now))?.id ?? ""} /></AppContext.Provider>}
    {fresh && !toast && !["novidades", "comecar"].includes(page) && <div className="toast news" role="status" popover="manual" ref={el => { el?.showPopover(); }}><span><b>Chegou novidade no Primorion</b><small>Versão {UI_VERSION}{UI_TITLE && ` · ${UI_TITLE}`}</small></span><a href="#/novidades">Ver o que mudou</a><button className="icon" aria-label="Dispensar" onClick={() => setFresh(false)}>✕</button></div>}
    {toast && <div className={`toast ${toast.bad ? "bad" : ""}`} role={toast.bad ? "alert" : "status"} popover="manual" ref={el => { el?.showPopover(); }}><span>{toast.text}</span><button className="icon" aria-label="Dispensar" onClick={() => setToast(null)}>✕</button></div>}
  </>;
}
createRoot(document.getElementById("root")!).render(ALONE ? <InstallerOnly /> : <Shell />);
