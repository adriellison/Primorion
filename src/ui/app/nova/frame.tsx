import { useEffect, useRef, useState, type ReactNode } from "react";
import type { State } from "../api.ts";
import { STORE } from "../../../catalog/store.ts";
import { waitOf } from "./common.tsx";
import { Icon, Symbol, type IconName } from "./icons.tsx";
import "./nova.css";
import "./motion.css";
import { dressed, edgeOf } from "./dress.tsx";
import "./season.css";
import "./newyear.css";
import "./wear.css";
import { isStill } from "./still.ts";

const MAIN: readonly (readonly [string, IconName, string])[] = [["", "home", "Início"], ["painel", "panel", "Painel"], ["projetos", "folder", "Projetos"], ["execucoes", "play", "Execuções"], ["erros", "alert", "Erros e aprendizado"]];
/** The class that carries the colour of each kind. */
const KINDS: Readonly<Record<string, string>> = { workflows: "k-flow", fluxos: "k-flow", temas: "k-theme", agentes: "k-agent", skills: "k-skill", mcps: "k-mcp" };
const Dot = ({ of }: { of: string }) => KINDS[of] ? <i className={`kind-dot ${KINDS[of]}`} aria-hidden="true" /> : <i className="kind-dot none" aria-hidden="true" />;
const STUDIO = [["workflows", "Fluxos"], ["agentes", "Agentes"], ["skills", "Skills"], ["mcps", "MCPs"]] as const;
export const SHOP = [["", "Explorar"], ["temas", "Temas"], ["agentes", "Agentes"], ["skills", "Skills"], ["fluxos", "Fluxos"], ["meus-itens", "Meus itens"]] as const;
const LOW: readonly (readonly [string, IconName, string])[] = [["diagnostico", "tools", "Diagnóstico"], ["configuracoes", "gear", "Configurações"], ["ajuda", "help", "Ajuda"]];
export const TITLES: Record<string, string> = { ...Object.fromEntries([...MAIN, ...LOW].map(([k, , label]) => [k, label])), ...Object.fromEntries(STUDIO), loja: "Loja", novidades: "Novidades" };

/** The free space of the menu, with the scene resting on its floor. Too little space, no scene. */
function SideRoom({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null), [fits, setFits] = useState(false);
  useEffect(() => { const watch = new ResizeObserver(([box]) => setFits(box!.contentRect.height >= 96)); watch.observe(ref.current!); return () => watch.disconnect(); }, []);
  return <div ref={ref} className="side-room">{fits && children}</div>;
}
/** What is around every screen: the menu, the way back and the notices. */
export function Frame({ page, id, crumb, state, offline, working, onStop, children, notices }: { page: string; id: string | undefined; crumb: string; state: State | null; offline: boolean; working: boolean; onStop: () => void; children: ReactNode; notices: ReactNode }) {
  const inStudio = STUDIO.some(([key]) => key === page);
  // One group at a time: both have “Agentes” and “Skills”.
  const [open, setOpen] = useState<"studio" | "shop" | "">(page === "loja" ? "shop" : "studio");
  useEffect(() => { if (page === "loja") setOpen("shop"); else if (inStudio) setOpen("studio"); }, [page]);
  const waiting = state?.runs.filter(waitOf).length ?? 0, problems = state?.problems ?? [], news = state?.program && state.update && ["newer", "downloading", "ready"].includes(state.update.state);
  const link = (key: string, icon: IconName | null, label: string, extra?: ReactNode) => <a key={key} href={`#/${key}`} aria-current={page === key ? "page" : undefined}>{icon && <Icon name={icon} />}<span>{label}</span>{extra}</a>;
  const item = STORE.find(i => i.id === id), shelf = item ? { theme: "temas", agent: "agentes", skill: "skills", workflow: "fluxos" }[item.kind] : id === "criar-tema" ? "temas" : id?.startsWith("editar-") ? "meus-itens" : id ?? "";
  const group = (key: "studio" | "shop", icon: IconName, label: string, links: ReactNode) => <><button aria-expanded={open === key} onClick={() => setOpen(open === key ? "" : key)}><Icon name={icon} /><span>{label}</span><Icon name={open === key ? "down" : "right"} /></button>{open === key && <div className="sub">{links}</div>}</>;
  const wear = dressed(state), air = wear("air"), hat = wear("logo"), garland = wear("garland"), side = wear("side"), crowd = !page && wear("crowd"), edge = edgeOf(wear("card"));
  return <div className="shell nova"><a className="skip" href="#conteudo" onClick={e => { e.preventDefault(); document.querySelector("main")?.focus(); }}>Ir para o conteúdo</a>
    <aside><div className="logo"><Symbol /><b>Primorion</b>{hat && <hat.Draw still={hat.still} />}</div>{garland && <garland.Draw still={garland.still} />}
      <nav aria-label="Principal">{MAIN.map(([key, icon, label]) => link(key, icon, label, key === "execucoes" && waiting > 0 && <em title={`${waiting} esperando você`}>{waiting}</em>))}
        {group("studio", "studio", "Estúdio", STUDIO.map(([key, label]) => <a key={key} href={`#/${key}`} aria-current={page === key ? "page" : undefined}><Dot of={key} /><span>{label}</span></a>))}
        {group("shop", "store", "Loja", SHOP.map(([key, label]) => <a key={key} href={`#/loja${key && `/${key}`}`} aria-current={page === "loja" && shelf === key ? "page" : undefined}><Dot of={key} /><span>{label}</span></a>))}</nav>{side && <SideRoom><side.Draw still={side.still} /></SideRoom>}
      <nav className="low" aria-label="Programa">{LOW.map(([key, icon, label]) => link(key, icon, label, key === "diagnostico" && problems.length > 0 && <em title={problems.join(" ")}>{problems.length}</em>))}
        {state?.version && <a className="version" href={news ? "#/configuracoes/atualizacao" : "#/novidades"}>Versão {state.version}{news ? ` · há a ${state.update!.latest}` : " · Novidades"}</a>}</nav></aside>
    <div className={`body ${crowd ? "season-first" : ""} ${edge.className}`} style={edge.style}>{air && <air.Draw still={air.still || isStill(state?.settings.motion)} />}{crowd && <crowd.Draw still={crowd.still} />}{(crumb || working) && <header className="top">{crumb ? <span className="crumb"><a className="secondary" href={`#/${page}${page === "loja" ? `/${shelf}` : ""}`}><Icon name="back" />Voltar</a><small>{TITLES[page]} /</small> {crumb}</span> : <span />}{working && <button className="stop-all" disabled={offline} onClick={onStop}><Icon name="stop" />Parar os agentes</button>}</header>}
      <main id="conteudo" tabIndex={-1}>{notices}<div key={`${page}/${id ?? ""}`} className={`page arrive ${KINDS[page] ?? ""}`}>{children}</div></main></div></div>;
}
