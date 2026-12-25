import { useEffect, useState, type ReactNode } from "react";
import type { State } from "../api.ts";
import { STORE } from "../../../catalog/store.ts";
import { waitOf } from "./common.tsx";
import { Icon, Symbol, type IconName } from "./icons.tsx";
import "./nova.css";
import { switchTo } from "./switch.ts";

const MAIN: readonly (readonly [string, IconName, string])[] = [["", "home", "Início"], ["painel", "panel", "Painel"], ["projetos", "folder", "Projetos"], ["execucoes", "play", "Execuções"]];
const STUDIO = [["workflows", "Fluxos"], ["agentes", "Agentes"], ["skills", "Skills"], ["mcps", "MCPs"]] as const;
export const SHOP = [["", "Explorar"], ["agentes", "Agentes"], ["skills", "Skills"], ["meus-itens", "Meus itens"]] as const;
const LOW: readonly (readonly [string, IconName, string])[] = [["diagnostico", "tools", "Diagnóstico"], ["configuracoes", "gear", "Configurações"], ["ajuda", "help", "Ajuda"]];
export const TITLES: Record<string, string> = { ...Object.fromEntries([...MAIN, ...LOW].map(([k, , label]) => [k, label])), ...Object.fromEntries(STUDIO), loja: "Loja", erros: "Erros e aprendizado", novidades: "Novidades" };

/** The new shell around every screen. Screens without a new drawing keep their content and take the new colours. */
export function Frame({ page, id, crumb, state, offline, working, onStop, children, notices }: { page: string; id: string | undefined; crumb: string; state: State | null; offline: boolean; working: boolean; onStop: () => void; children: ReactNode; notices: ReactNode }) {
  const inStudio = STUDIO.some(([key]) => key === page);
  // One group at a time: both have “Agentes” and “Skills”.
  const [open, setOpen] = useState<"studio" | "shop" | "">(page === "loja" ? "shop" : "studio");
  useEffect(() => { if (page === "loja") setOpen("shop"); else if (inStudio) setOpen("studio"); }, [page]);
  const waiting = state?.runs.filter(waitOf).length ?? 0, problems = state?.problems ?? [], news = state?.program && state.update && ["newer", "downloading", "ready"].includes(state.update.state);
  const link = (key: string, icon: IconName | null, label: string, extra?: ReactNode) => <a key={key} href={`#/${key}`} aria-current={page === key ? "page" : undefined}>{icon && <Icon name={icon} />}<span>{label}</span>{extra}</a>;
  const item = STORE.find(i => i.id === id), shelf = item ? (item.kind === "agent" ? "agentes" : "skills") : id ?? "";
  const group = (key: "studio" | "shop", icon: IconName, label: string, links: ReactNode) => <><button aria-expanded={open === key} onClick={() => setOpen(open === key ? "" : key)}><Icon name={icon} /><span>{label}</span><Icon name={open === key ? "down" : "right"} /></button>{open === key && <div className="sub">{links}</div>}</>;
  return <div className="shell nova"><a className="skip" href="#conteudo" onClick={e => { e.preventDefault(); document.querySelector("main")?.focus(); }}>Ir para o conteúdo</a>
    <aside><div className="logo"><Symbol /><b>Primorion</b></div>
      <nav aria-label="Principal">{MAIN.map(([key, icon, label]) => link(key, icon, label, key === "execucoes" && waiting > 0 && <em title={`${waiting} esperando você`}>{waiting}</em>))}
        {group("studio", "studio", "Estúdio", STUDIO.map(([key, label]) => link(key, null, label)))}
        {group("shop", "store", "Loja", SHOP.map(([key, label]) => <a key={key} href={`#/loja${key && `/${key}`}`} aria-current={page === "loja" && shelf === key ? "page" : undefined}><span>{label}</span></a>))}
        {link("erros", "alert", "Erros e aprendizado")}</nav>
      <nav className="low" aria-label="Programa">{LOW.map(([key, icon, label]) => link(key, icon, label, key === "diagnostico" && problems.length > 0 && <em title={problems.join(" ")}>{problems.length}</em>))}
        {state?.version && <a className="version" href={news ? "#/configuracoes/atualizacao" : "#/novidades"}>Versão {state.version}{news ? ` · há a ${state.update!.latest}` : " · Novidades"}</a>}<button className="version" onClick={() => switchTo(false)}>Interface antiga</button></nav></aside>
    <div className="body">{(crumb || working) && <header className="top">{crumb ? <span className="crumb"><a className="secondary" href={`#/${page}${page === "loja" ? `/${shelf}` : ""}`}><Icon name="back" />Voltar</a><small>{TITLES[page]} /</small> {crumb}</span> : <span />}{working && <button className="stop-all" disabled={offline} onClick={onStop}><Icon name="stop" />Parar os agentes</button>}</header>}
      <main id="conteudo" tabIndex={-1}>{notices}{children}</main></div></div>;
}
