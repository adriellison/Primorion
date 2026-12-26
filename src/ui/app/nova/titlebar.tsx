import { useEffect, useRef, useState } from "react";
import { STORE } from "../../../catalog/store.ts";
import type { State } from "../api.ts";
import { Icon, Symbol } from "./icons.tsx";
import { dressed } from "./dress.tsx";
import "./titlebar.css";

/** Told by the program before the page exists: this is its window, and whether it came without the frame of Windows. */
declare global { interface Window { primorionJanela?: Readonly<{ barra: boolean }> } }
export const inWindow = () => !!window.primorionJanela;
export const ownBar = (state: State | null) => inWindow() && (state ? state.settings.titleBar !== "windows" : window.primorionJanela!.barra);
/** The page has no access to the program. It asks for an address that does not exist, and the program catches it before any request. */
export const ask = (what: "minimizar" | "maximizar" | "esconder" | "arrastar" | "caixa-pronta" | "fechar-caixa" | `abrir/${string}`) => { window.open(`http://acao.harness/${what}`); };

type Found = Readonly<{ path: string; name: string; about: string }>;
const PLACES: readonly Found[] = ([["", "Início"], ["painel", "Painel"], ["projetos", "Projetos"], ["execucoes", "Execuções"], ["workflows", "Fluxos"], ["agentes", "Agentes"], ["skills", "Skills"], ["mcps", "MCPs"], ["loja", "Loja"], ["erros", "Erros e aprendizado"], ["diagnostico", "Diagnóstico"], ["configuracoes", "Configurações"], ["configuracoes/aparencia", "Aparência: temas"], ["configuracoes/animacoes", "Aparência: animações"], ["configuracoes/ias", "IAs"], ["configuracoes/backup", "Backup"], ["configuracoes/atualizacao", "Atualização"], ["ajuda", "Ajuda"], ["novidades", "Novidades"]] as const).map(([path, name]) => ({ path, name, about: "Tela" }));
const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
export function find(state: State, query: string): readonly Found[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const all: Found[] = [...PLACES, ...state.projects.filter(p => !p.archived).map(p => ({ path: `projetos/${p.id}`, name: p.name, about: "Projeto" })), ...state.runs.map(r => ({ path: `execucoes/${r.id}`, name: r.title, about: `Execução ${r.id}` })),
    ...state.workflows.map(w => ({ path: `workflows/${w.id}`, name: w.body.name, about: "Fluxo" })), ...state.agents.map(a => ({ path: `agentes/${a.id}`, name: a.body.name, about: "Agente" })), ...state.skills.map(s => ({ path: `skills/${s.id}`, name: s.body.name, about: "Skill" })), ...STORE.map(i => ({ path: `loja/${i.id}`, name: i.title, about: "Loja" }))];
  return all.filter(f => { const text = plain(`${f.name} ${f.about}`); return words.every(w => text.includes(w)); }).sort((a, b) => Number(plain(b.name).startsWith(words[0]!)) - Number(plain(a.name).startsWith(words[0]!))).slice(0, 8);
}
function Search({ state }: { state: State }) {
  const [text, setText] = useState(""), [at, setAt] = useState(0), [open, setOpen] = useState(false), field = useRef<HTMLInputElement>(null);
  useEffect(() => { const key = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); field.current?.focus(); field.current?.select(); } }; addEventListener("keydown", key); return () => removeEventListener("keydown", key); }, []);
  const found = find(state, text), shown = open && !!text.trim();
  const go = (f?: Found) => { if (!f) return; setText(""); setOpen(false); field.current?.blur(); location.hash = `#/${f.path}`; };
  return <div className="bar-search"><Icon name="search" /><input ref={field} type="text" role="combobox" aria-label="Buscar no Primorion" aria-expanded={shown} aria-controls="busca-achados" aria-activedescendant={shown && found[at] ? `achado-${at}` : undefined} placeholder="Buscar projetos, execuções e telas" value={text} maxLength={80}
    onChange={e => { setText(e.target.value); setAt(0); setOpen(true); }} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
    onKeyDown={e => { if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (found.length) setAt((at + (e.key === "ArrowDown" ? 1 : found.length - 1)) % found.length); } else if (e.key === "Enter") go(found[at]); else if (e.key === "Escape") { setText(""); field.current?.blur(); } }} /><kbd>Ctrl K</kbd>
    {shown && <ul id="busca-achados" role="listbox">{found.map((f, i) => <li key={f.path} id={`achado-${i}`} role="option" aria-selected={i === at} onMouseEnter={() => setAt(i)} onMouseDown={e => { e.preventDefault(); go(f); }}><b>{f.name}</b><small>{f.about}</small></li>)}{!found.length && <li className="nothing">Nada encontrado</li>}</ul>}</div>;
}
/** The bar of the window, drawn by the Primorion. Double click maximizes and dragging moves it, as in any window. */
export function TitleBar({ state }: { state: State | null }) {
  const hat = dressed(state)("logo");
  const [full, setFull] = useState(false);
  useEffect(() => { const told = (e: Event) => setFull((e as CustomEvent<boolean>).detail); addEventListener("primorion-janela", told); return () => removeEventListener("primorion-janela", told); }, []);
  useEffect(() => { document.documentElement.dataset.bar = ""; return () => { delete document.documentElement.dataset.bar; }; }, []);
  return <header className="title-bar" onMouseDown={e => { if (e.button !== 0 || (e.target as Element).closest("button, input, .bar-search")) return; e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur(); ask(e.detail === 2 ? "maximizar" : "arrastar"); }}>
    <div className="bar-name"><Symbol />{hat && <hat.Draw still={hat.still} />}<b>Primorion</b></div>
    {state && <div className="bar-way"><button aria-label="Voltar" title="Voltar" onClick={() => history.back()}><Icon name="back" /></button><button aria-label="Avançar" title="Avançar" onClick={() => history.forward()}><Icon name="forward" /></button></div>}
    <div className="bar-middle">{state && <Search state={state} />}</div>
    <div className="bar-window"><button aria-label="Minimizar" title="Minimizar" onClick={() => ask("minimizar")}><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M1.500 6h9" /></svg></button><button aria-label={full ? "Restaurar" : "Maximizar"} title={full ? "Restaurar" : "Maximizar"} onClick={() => ask("maximizar")}><svg viewBox="0 0 12 12" aria-hidden="true">{full ? <path d="M1.500 3.500h7v7h-7zM3.500 3.500v-2h7v7h-2" /> : <path d="M1.500 1.500h9v9h-9z" />}</svg></button><button className="shut" aria-label="Fechar a janela" title="Fechar. O Primorion continua perto do relógio." onClick={() => ask("esconder")}><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M1.500 1.500l9 9M10.500 1.500l-9 9" /></svg></button></div></header>;
}
