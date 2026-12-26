/** The Loja: a shop window, a catalogue with filters, the page of each item and what the person has. Everything is free. */
import { wearNames } from "../../../catalog/wear.ts";
import { useEffect, useState, type ReactNode } from "react";
import { AREAS, installed, needs, STORE, type StoreItem } from "../../../catalog/store.ts";
import { slugify } from "../../../catalog/parts.ts";
import { themesOf, type ColourTheme } from "../../../catalog/themes.ts";
import type { Workflow } from "../../../workflows/definition.ts";
import { api, type State } from "../api.ts";
import { skillTitle } from "../catalog.tsx";
import { Badge, Dialog, Markdown, useApp } from "../ui.tsx";
import { Icon, type IconName } from "./icons.tsx";
import { ExportButton, FromFile, Installer, KIND, Tag, type Kind } from "./installer.tsx";
import { seasonNow } from "./dress.tsx";
import { isStill } from "./still.ts";
import { isDark, Sample, Sides, Swatches, ThemeMaker, useTheme } from "./themes.tsx";
import "./store.css";

type AreaKey = keyof typeof AREAS;
const KINDS = Object.keys(KIND) as Kind[], SHELF: Readonly<Record<string, Kind>> = { temas: "theme", agentes: "agent", skills: "skill", fluxos: "workflow" };
const NOTE: Readonly<Record<Kind, string>> = { theme: "Cores para o programa inteiro, no claro e no escuro.", agent: "Papéis prontos para a equipe dos seus projetos.", skill: "Instruções que um agente segue quando a tarefa pede.", workflow: "Caminhos prontos para o trabalho, com os agentes que cada um usa." };
const FRONT: readonly (readonly [id: string, call: string])[] = [["com-seguranca", "Mais um par de olhos antes de aprovar"], ["tema-mar-profundo", "Troque a cor do seu dia"], ["olhar-de-quem-usa", "Sua tela se explica sozinha?"]];
const START = ["ajuste-rapido", "corrigir-um-erro", "seguranca", "testes-que-pegam-erro"];
const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const find = (id: string) => STORE.find(i => i.id === id)!;
/** The item of the computer that came from this one of the Loja. */
const mineOf = (item: StoreItem, state: State) => installed(item, (item.kind === "theme" ? themesOf(state.settings) : item.kind === "agent" ? state.agents : item.kind === "skill" ? state.skills : state.workflows) as readonly Readonly<{ id: string; body: Readonly<{ name: string }> }>[]);
const writes = (item: StoreItem): boolean => item.kind === "agent" ? item.body.permissions.write !== "deny" : item.kind === "workflow";

const Art = ({ item }: { item: StoreItem }) => <span className={`art ${KIND[item.kind][3]}`}>{item.kind === "theme" ? <Sample body={item.body} dark={isDark()} /> : <><i className="art-back"><Icon name={KIND[item.kind][2]} /></i><Icon name={item.icon} /></>}</span>;
function Offer({ item, onInstall }: { item: StoreItem; onInstall: (item: StoreItem) => void }) {
  const { state, go } = useApp(), mine = mineOf(item, state), had = ownOf(item, state), [leaving, setLeaving] = useState(false);
  return <article className={`card offer ${KIND[item.kind][3]}`}><button className="offer-open" onClick={() => go(`loja/${item.id}`)}><Art item={item} /><span className="about"><b>{item.title}</b><span>{item.summary}</span></span></button>
    <footer><Tag of={item.kind} />{item.area === "animados" && <small className="moves">Animado</small>}{mine ? <span className="has"><small className="t-ok have"><Icon name="check" />Instalado</small>{had && <button className="icon" aria-label={`Desinstalar ${item.title}`} title="Desinstalar" onClick={() => setLeaving(true)}><Icon name="trash" /></button>}</span> : <button className="get" aria-label={`Instalar ${item.title}`} onClick={() => onInstall(item)}>Instalar</button>}</footer>{leaving && had && <Leaving of={had} onClose={() => setLeaving(false)} />}</article>;
}
export function Store({ id }: { id?: string }) {
  const [installing, setInstalling] = useState<StoreItem | null>(null), item = STORE.find(i => i.id === id);
  return <>{id === "criar-tema" ? <ThemeMaker /> : id?.startsWith("editar-") ? <ThemeMaker id={id.slice(7)} /> : id === "meus-itens" ? <Mine /> : item ? <Item item={item} onInstall={setInstalling} /> : <Browse key={id ?? ""} only={SHELF[id ?? ""] ?? null} onInstall={setInstalling} />}
    {installing && <Installer source={{ item: installing }} onClose={() => setInstalling(null)} />}</>;
}

function Front({ onInstall }: { onInstall: (item: StoreItem) => void }) {
  const { state, go } = useApp(), [at, setAt] = useState(0), [held, setHeld] = useState(false), still = isStill(state.settings.motion), [id, call] = FRONT[at]!, item = find(id);
  useEffect(() => { if (still || held) return; const t = setTimeout(() => setAt((at + 1) % FRONT.length), 8000); return () => clearTimeout(t); }, [at, still, held]);
  return <section className={`front ${KIND[item.kind][3]}`} aria-label="Destaques" onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)} onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}>
    <div key={id} className="front-in"><div className="front-text"><span className="row"><Tag of={item.kind} /><small>Em destaque</small></span><h2>{call}</h2><p><b>{item.title}.</b> {item.summary}</p>
      <span className="row">{mineOf(item, state) ? <span className="have"><Icon name="check" />Instalado</span> : <button className="front-get" onClick={() => onInstall(item)}>Instalar grátis</button>}<button className="front-see" onClick={() => go(`loja/${id}`)}>Conhecer</button></span></div>
      <div className="front-art">{item.kind === "theme" ? <Sample body={item.body} dark large /> : item.kind === "workflow" ? <Path of={item.body} /> : <span className="front-icon"><Icon name={item.icon} /></span>}</div></div>
    <div className="dots">{FRONT.map(([key], i) => <button key={key} aria-label={`Destaque ${i + 1}: ${find(key).title}`} aria-current={i === at} onClick={() => setAt(i)} />)}</div></section>;
}
function Row({ title, note, to, items, onInstall }: { title: string; note: string; to?: string; items: readonly StoreItem[]; onInstall: (item: StoreItem) => void }) {
  return <section className="store-row"><header><h2>{title}</h2>{to && <a href={`#/loja/${to}`} aria-label={`Ver todos: ${title}`}>Ver todos<Icon name="right" /></a>}<p>{note}</p></header><div className="shelf">{items.map(i => <Offer key={i.id} item={i} onInstall={onInstall} />)}</div></section>;
}
const THEME_AREAS: readonly (readonly [AreaKey, string])[] = [["animados", "Cores e enfeites que se mexem pelo programa."], ["cores", "Só a troca de cores, sem nada se mexendo."]];
type Picked = Readonly<{ kinds: readonly Kind[]; areas: readonly AreaKey[]; mine: "" | "sim" | "nao"; can: "" | "ler" | "escrever" }>;
const NONE: Picked = { kinds: [], areas: [], mine: "", can: "" };
/** The front of the shop while nothing is asked, and the catalogue as soon as something is. */
function Browse({ only, onInstall }: { only: Kind | null; onInstall: (item: StoreItem) => void }) {
  const { state, go } = useApp(), [search, setSearch] = useState(""), [picked, setPicked] = useState(NONE), [open, setOpen] = useState(false);
  const all = STORE.filter(i => !only || i.kind === only), words = plain(search).split(/\s+/).filter(Boolean);
  // A filter counts with the others on, so a number never promises what is not there.
  const passes = (i: StoreItem, but = "") => (but === "kinds" || !picked.kinds.length || picked.kinds.includes(i.kind)) && (but === "areas" || !picked.areas.length || picked.areas.includes(i.area)) && (but === "mine" || !picked.mine || !!mineOf(i, state) === (picked.mine === "sim"))
    && (but === "can" || !picked.can || (i.kind !== "theme" && i.kind !== "skill" && writes(i) === (picked.can === "escrever"))) && words.every(w => plain(`${i.title} ${i.summary} ${AREAS[i.area]} ${KIND[i.kind].slice(0, 2).join(" ")}`).includes(w));
  const count = (but: string, test: (i: StoreItem) => boolean) => all.filter(i => passes(i, but) && test(i)).length, shown = all.filter(i => passes(i));
  const toggle = <T,>(list: readonly T[], v: T) => list.includes(v) ? list.filter(x => x !== v) : [...list, v];
  const chosen = picked.kinds.length + picked.areas.length + Number(!!picked.mine) + Number(!!picked.can);
  const clear = () => { setSearch(""); setPicked(NONE); }, catalogue = !!only || !!words.length || chosen > 0 || open;
  const box = (key: string, label: ReactNode, on: boolean, n: number, change: () => void) => <label key={key} className={n || on ? "" : "none"}><input type="checkbox" checked={on} disabled={!n && !on} onChange={change} /><span>{label}</span><small>{n}</small></label>;
  return <><header className="page-head store-head"><div><h1>{only ? KIND[only][1] : "Loja"}</h1><p>{only ? NOTE[only] : "Partes prontas para o seu Primorion. É tudo grátis, e nada roda só por ser instalado."}</p></div><span className="row">{only === "theme" && <button className="secondary" onClick={() => go("loja/criar-tema")}><Icon name="palette" />Criar tema</button>}<FromFile /></span></header>
    <div className="store-bar"><label className="search"><Icon name="search" /><input type="search" aria-label="Buscar na Loja" placeholder={only ? `Buscar em ${KIND[only][1]}` : "Buscar na Loja"} value={search} onChange={e => setSearch(e.target.value)} /></label>
      {!only && <nav aria-label="Tipos">{Object.entries(SHELF).map(([to, k]) => <a key={k} className={KIND[k][3]} href={`#/loja/${to}`}><Icon name={KIND[k][2]} />{KIND[k][1]}</a>)}</nav>}{only === "theme" && <span className="seg" role="group" aria-label="Categoria">{([null, "animados", "cores"] as const).map(a => <button key={a ?? ""} aria-pressed={a ? picked.areas.includes(a) : !picked.areas.length} onClick={() => setPicked({ ...picked, areas: a ? [a] : [] })}>{a === "animados" ? "Animados" : a ? AREAS[a] : "Tudo"} <small>{count("areas", i => !a || i.area === a)}</small></button>)}</span>}{only === "theme" ? <span className="seg" role="group" aria-label="No seu computador">{([["", "Todos"], ["nao", "Ainda não tenho"], ["sim", "Já instalados"]] as const).map(([v, label]) => <button key={v} aria-pressed={picked.mine === v} onClick={() => setPicked({ ...picked, mine: v })}>{label} <small>{count("mine", i => !v || !!mineOf(i, state) === (v === "sim"))}</small></button>)}</span>
        : only ? <button className="secondary only-small" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="tools" />Filtros{chosen > 0 && ` (${chosen})`}</button>
        : <button className="secondary" aria-expanded={open} onClick={() => { if (open) setPicked(NONE); setOpen(!open); }}><Icon name="tools" />{open ? "Fechar filtros" : "Filtros"}</button>}
      {catalogue && <p className="found" role="status"><b>{shown.length}</b> {shown.length === 1 ? "item" : "itens"}{words.length > 0 && <> para “{search.trim()}”</>}</p>}</div>
    {!catalogue ? <><Front onInstall={onInstall} /><Row title="Comece por aqui" note="O que mais ajuda nos primeiros projetos." items={START.map(find)} onInstall={onInstall} />{Object.entries(SHELF).map(([to, k]) => <Row key={k} title={KIND[k][1]} note={NOTE[k]} to={to} items={STORE.filter(i => i.kind === k).sort((a, b) => Number(START.includes(a.id)) - Number(START.includes(b.id))).slice(0, 4)} onInstall={onInstall} />)}</>
      : <div className={`catalogue ${open ? "filters-open" : ""} ${only === "theme" ? "whole" : ""}`}>{only !== "theme" && <aside className="filters card" aria-label="Filtros"><header><h2>Filtros</h2>{chosen > 0 && <button className="link" onClick={() => setPicked(NONE)}>Limpar</button>}</header>
          {!only && <fieldset><legend>Tipo</legend>{KINDS.map(k => box(k, <><i className={`kind-dot ${KIND[k][3]}`} />{KIND[k][1]}</>, picked.kinds.includes(k), count("kinds", i => i.kind === k), () => setPicked({ ...picked, kinds: toggle(picked.kinds, k) })))}</fieldset>}
          <fieldset><legend>Área</legend>{(Object.keys(AREAS) as AreaKey[]).filter(a => all.some(i => i.area === a)).map(a => box(a, AREAS[a], picked.areas.includes(a), count("areas", i => i.area === a), () => setPicked({ ...picked, areas: toggle(picked.areas, a) })))}</fieldset>
          <fieldset><legend>No seu computador</legend>{([["nao", "Ainda não tenho"], ["sim", "Já instalados"]] as const).map(([v, label]) => box(v, label, picked.mine === v, count("mine", i => !!mineOf(i, state) === (v === "sim")), () => setPicked({ ...picked, mine: picked.mine === v ? "" : v })))}</fieldset>
          {only !== "skill" && <fieldset><legend>O que pode fazer</legend>{([["ler", "Só lê o projeto"], ["escrever", "Escreve na cópia de trabalho"]] as const).map(([v, label]) => box(v, label, picked.can === v, count("can", i => i.kind !== "theme" && i.kind !== "skill" && writes(i) === (v === "escrever")), () => setPicked({ ...picked, can: picked.can === v ? "" : v })))}</fieldset>}
        </aside>}<div className="results">
          {only === "theme" && !picked.areas.length && !words.length ? THEME_AREAS.map(([a, note]) => { const some = shown.filter(i => i.area === a); return some.length > 0 && <section key={a} className="store-row"><header><h2>{AREAS[a]}</h2><p>{note}</p></header><div className="shelf">{some.map(i => <Offer key={i.id} item={i} onInstall={onInstall} />)}</div></section>; })
            : shown.length ? <div className="shelf">{shown.map(i => <Offer key={i.id} item={i} onInstall={onInstall} />)}</div> : <div className="card empty"><strong>Nada com esses filtros</strong><button className="link" onClick={clear}>Limpar filtros</button></div>}</div></div>}</>;
}

/** The way of a flow, from the first step to the person. */
const Path = ({ of }: { of: Workflow }) => { const steps: string[] = []; for (let at: string | undefined = of.start; at && steps.length < 12;) { const node = of.nodes.find(n => n.id === at)!; if (node.kind === "finish") break; steps.push(node.name); at = (of.edges.find(e => e.from === at && e.on === "human") ?? of.edges.find(e => e.from === at && e.on === "success"))?.to; } return <ol className="path-steps">{steps.map((s, i) => <li key={s}><i>{i + 1}</i>{s}</li>)}</ol>; };
function Item({ item, onInstall }: { item: StoreItem; onInstall: (item: StoreItem) => void }) {
  const { state, go, busy, act } = useApp(), use = useTheme(), [dark, setDark] = useState(isDark), mine = mineOf(item, state), extra = needs(item), had = ownOf(item, state), [leaving, setLeaving] = useState(false), inUse = item.kind === "theme" && !!mine && state.settings.colours === mine.id;
  const text = item.kind === "agent" ? item.body.instructions : item.kind === "skill" ? item.body.files[0]!.content.replace(/^---\n[^]*?\n---\n+/, "").replace(/^# .+\n+/, "") : "";
  const alike = STORE.filter(i => i.id !== item.id && (item.kind === "theme" ? i.kind === "theme" : i.area === item.area || i.kind === item.kind)).sort((a, b) => Number(b.area === item.area) - Number(a.area === item.area)).slice(0, 4);
  return <div className={`item-page ${KIND[item.kind][3]}`}><header className="item-top"><span className="item-icon">{<Icon name={item.icon} />}</span><div><h1>{item.title}</h1><p>{item.summary}</p><span className="row"><Tag of={item.kind} /><small className="by"><Icon name="shield" />Por Primorion</small><small>Grátis</small></span></div>
      <div className="item-do">{mine ? <><span className="have t-ok"><Icon name="check" /><b>{inUse ? "Em uso" : "Instalado"}</b></span>{item.kind === "theme" ? inUse ? <button className="secondary" disabled={busy} onClick={() => void use("", "")}>Voltar às cores do Primorion</button> : <button className="primary" disabled={busy} onClick={() => void use(mine.id, item.title)}>Usar agora</button> : <button className="primary" onClick={() => go(`${KIND[item.kind][4]}/${mine.id}`)}>Abrir no Estúdio</button>}{had && <button className="link leave" onClick={() => setLeaving(true)}><Icon name="trash" />Desinstalar</button>}</> : <button className="primary big-get" onClick={() => onInstall(item)}>Instalar</button>}</div></header>
    <div className="offer-page"><section className="card reading">{item.kind === "theme" ? <><div className="row maker-side"><h2>Como fica</h2><Sides dark={dark} set={setDark} /></div><Sample body={item.body} dark={dark} large />{item.area === "animados" && seasonNow(state) && <p className="notice info season-over"><span>O tema de {seasonNow(state)!.name} está por cima agora, e por isso os enfeites deste não aparecem no programa.</span><button className="link" disabled={busy} onClick={() => void act(() => api("settings", { season: "off" }), "Tema de época desligado. Para religar: Configurações, Animações.")}>Desligar o de {seasonNow(state)!.name}</button></p>}<Swatches of={dark ? item.body.dark : item.body.light} /></>
        : item.kind === "workflow" ? <><h2>O caminho do trabalho</h2><Path of={item.body} /><p className="muted">Se um teste falhar, volta para corrigir, com limite de tentativas. Se a revisão reprovar ou as tentativas acabarem, a execução para e espera você.</p></> : <><h2>{item.kind === "agent" ? "O que este agente vai seguir" : "Instruções da skill"}</h2><Markdown text={text} /></>}</section>
      <div className="offer-side">
        <section><h3>O que pode fazer</h3>{item.kind === "theme" ? <><p className="muted">Muda as cores{wearNames(item.body.wear).length > 0 && " e os enfeites"}. Não roda nada.</p>{wearNames(item.body.wear).length > 0 && <ul className="bullets">{wearNames(item.body.wear).map(w => <li key={w}>{w}</li>)}</ul>}</> : item.kind === "skill" ? <p className="muted">É só texto. Ler, escrever e usar a internet dependem do agente que segue a skill.</p> : <ul className="bullets">{writes(item) ? <li>Lê o projeto e escreve na cópia de trabalho.</li> : <li>Só lê o projeto. Não altera arquivos.</li>}<li>Não usa a internet para pesquisar.</li>{item.kind === "workflow" && <li>O resultado só entra na sua pasta quando você aprovar.</li>}<li>Você pode mudar tudo isso depois, no Estúdio.</li></ul>}</section>
        {extra.length > 0 && <section><h3>Vem junto</h3>{extra.map(s => <button key={s.id} className="link" onClick={() => go(`loja/${s.id}`)}>{KIND[s.kind][0]} {s.title}{!mine && mineOf(s, state) ? " (você já tem)" : ""}</button>)}</section>}
        {item.kind === "skill" && <section><h3>Em quais agentes faz sentido</h3><p className="row">{item.suits.map(name => <Badge key={name}>{name}</Badge>)}</p></section>}
        <section><h3>Detalhes</h3><dl className="facts"><dt>Área</dt><dd>{AREAS[item.area]}</dd><dt>Quem fez</dt><dd>Primorion</dd><dt>Preço</dt><dd>Grátis</dd></dl></section></div></div>
    <Row title="Parecidos" note="Outros itens que combinam com este." items={alike} onInstall={onInstall} />{leaving && had && <Leaving of={had} onClose={() => setLeaving(false)} />}</div>;
}

type Own = Readonly<{ kind: Kind; id: string; name: string; about: string; from: "loja" | "arquivo" | "voce" | "fabrica"; author: string; store: StoreItem | undefined; colours: ColourTheme | null }>;
/** What the Primorion puts in place on the first start. */
const FACTORY = new Set(["skill/test-regression", "skill/engineering-local", "agent/planejamento", "agent/engenharia", "agent/qualidade", "agent/revisao", "agent/design", "skill/animacao-de-interface", "skill/detalhes-de-uso", "workflow/implementacao", "workflow/implementacao-com-design"]);
function own(state: State): readonly Own[] {
  const origins: Record<string, string> = (() => { try { return JSON.parse(state.settings.origins || "{}"); } catch { return {}; } })();
  const of = (kind: Kind, id: string, name: string, about: string): Own => { const key = `${kind}/${id}`, store = STORE.find(s => s.kind === kind && slugify(s.body.name) === slugify(name)); return { kind, id, name: store && kind === "skill" ? store.title : name, about, store, colours: null, author: origins[key] ?? "", from: key in origins ? "arquivo" : FACTORY.has(key) ? "fabrica" : store ? "loja" : "voce" }; };
  return [...themesOf(state.settings).map((t): Own => ({ ...of("theme", t.id, t.body.name, t.body.about), colours: t.body, store: STORE.find(s => t.from === `loja:${s.id}`), author: t.from.startsWith("arquivo:") ? t.from.slice(8) : "", from: t.from.startsWith("loja:") ? "loja" : t.from.startsWith("arquivo:") ? "arquivo" : "voce" })),
    ...state.agents.map(a => of("agent", a.id, a.body.name, a.body.role)), ...state.skills.map(s => ({ ...of("skill", s.id, s.body.name, s.body.description), name: skillTitle(s.body) })), ...state.workflows.map(w => of("workflow", w.id, w.body.name, w.body.description))];
}
/** What came from the Loja, or from a file, and can leave from its page there. What came with the Primorion cannot. */
const ownOf = (item: StoreItem, state: State) => { const mine = mineOf(item, state); return mine && own(state).find(o => o.kind === item.kind && o.id === mine.id && o.from !== "fabrica"); };
const leaveWord = (o: Own) => o.from === "voce" ? "Remover" : "Desinstalar";
function Leaving({ of: o, onClose }: { of: Own; onClose: () => void }) {
  const { state, act, busy } = useApp(), [along, setAlong] = useState(false), word = leaveWord(o);
  // The parts that came with it, in the order in which they can leave: who uses goes before what is used.
  const parts = [...new Set((o.store ? needs(o.store) : []).flatMap(i => [i, ...needs(i)]))].sort((a, b) => Number(a.kind === "skill") - Number(b.kind === "skill")).flatMap(i => ownOf(i, state) ?? []);
  const remove = () => act(async () => { await api(`items/${o.kind}/${o.id}/remove`, {}); if (along) for (const p of parts) try { await api(`items/${p.kind}/${p.id}/remove`, {}); } catch { /* Something else uses it: it stays. */ } }, `${o.name}: ${word === "Remover" ? "remov" : "desinstal"}${word === "Remover" ? "id" : "ad"}${o.kind === "skill" ? "a" : "o"}.`).then(onClose);
  return <Dialog title={`${word} ${o.name}?`} onClose={onClose}><div className="stack"><p>{o.kind === "theme" ? o.from === "voce" ? "Este tema foi feito aqui e não dá para recuperar depois. Exporte antes, se quiser guardar." : `${state.settings.colours === o.id ? "O programa volta às cores do Primorion. " : ""}Você pode instalar de novo quando quiser.` : "Ele sai das telas e deixa de ser usado. As execuções antigas continuam mostrando o que usaram."}{o.kind !== "theme" && o.from === "voce" && " Exporte antes, se quiser guardar uma cópia."}</p>
    {parts.length > 0 && <label className="check"><input type="checkbox" checked={along} onChange={e => setAlong(e.target.checked)} /><span>Tirar também o que veio junto<small className="muted">{parts.map(p => p.name).join(", ")}. O que outro item ainda usa continua.</small></span></label>}
    <footer className="row end"><button className="ghost" onClick={onClose}>Voltar</button><button className="danger" disabled={busy} onClick={() => void remove()}>{word}</button></footer></div></Dialog>;
}
const GROUPS: readonly (readonly [string, string, (o: Own) => boolean])[] = [["Instalados", "Vieram da Loja ou de um arquivo.", o => o.from === "loja" || o.from === "arquivo"], ["Criados por você", "Só neste computador, até você exportar.", o => o.from === "voce"], ["Vieram com o Primorion", "A equipe e o fluxo com que o programa começa.", o => o.from === "fabrica"]];
function Mine() {
  const { state, go, busy } = useApp(), use = useTheme(), [search, setSearch] = useState(""), [kind, setKind] = useState<Kind | "">(""), [leaving, setLeaving] = useState<Own | null>(null);
  const all = own(state), found = all.filter(o => plain(`${o.name} ${o.about} ${o.author}`).includes(plain(search.trim()))), shown = found.filter(o => !kind || o.kind === kind);
  const open = (o: Own) => o.kind === "theme" ? o.from === "voce" ? go(`loja/editar-${o.id}`) : o.store ? go(`loja/${o.store.id}`) : go(`loja/editar-${o.id}`) : go(`${KIND[o.kind][4]}/${o.id}`);
  return <><header className="page-head store-head"><div><h1>Meus itens</h1><p>O que você instalou, o que criou e o que veio com o programa.</p></div><span className="row"><button className="secondary" onClick={() => go("loja/criar-tema")}><Icon name="palette" />Criar tema</button><FromFile className="primary" /></span></header>
    <div className="toolbar"><label className="search"><Icon name="search" /><input type="search" aria-label="Buscar nos meus itens" placeholder="Buscar nos meus itens" value={search} onChange={e => setSearch(e.target.value)} /></label>
      <span className="seg" role="group" aria-label="Tipo"><button aria-pressed={!kind} onClick={() => setKind("")}>Tudo <small>{found.length}</small></button>{KINDS.map(k => <button key={k} className={KIND[k][3]} aria-pressed={kind === k} onClick={() => setKind(k)}><i className="kind-dot" aria-hidden="true" />{KIND[k][1]} <small>{found.filter(o => o.kind === k).length}</small></button>)}</span></div>
    {GROUPS.map(([title, note, test]) => { const rows = shown.filter(test); return rows.length || (title !== "Vieram com o Primorion" && !search && !kind) ? <section key={title} className="mine"><header><h2>{title}<span className="count">{rows.length}</span></h2><p>{note}</p></header>
      {rows.length ? <ul className="card">{rows.map(o => { const now = o.kind === "theme" && state.settings.colours === o.id; return <li key={`${o.kind}/${o.id}`} className={KIND[o.kind][3]}><span className="mine-art">{o.colours ? <Sample body={o.colours} dark={isDark()} /> : <Icon name={o.store?.icon ?? (KIND[o.kind][2] as IconName)} />}</span>
        <div className="grow"><b>{o.name}</b><small>{o.about}</small><span className="row"><Tag of={o.kind} /><small>{o.from === "loja" ? "Da Loja, por Primorion" : o.from === "arquivo" ? `De um arquivo${o.author ? `, por ${o.author}` : ""}` : o.from === "voce" ? "Só neste computador" : "Do Primorion"}</small>{now && <small className="have t-ok"><Icon name="check" />Em uso</small>}</span></div>
        <span className="row mine-do">{o.kind === "theme" && <button className="secondary" disabled={busy} onClick={() => void use(now ? "" : o.id, o.name)}>{now ? "Deixar de usar" : "Usar"}</button>}<button className="secondary" onClick={() => open(o)}>{o.kind === "theme" && o.store ? "Ver" : o.kind === "theme" ? "Editar" : "Abrir"}</button><ExportButton className="secondary" kind={o.kind} id={o.id} name={o.name} />{o.from !== "fabrica" && <button className="icon" aria-label={`${leaveWord(o)} ${o.name}`} title={leaveWord(o)} onClick={() => setLeaving(o)}><Icon name="trash" /></button>}</span></li>; })}</ul>
        : <div className="card empty"><strong>{title === "Instalados" ? "Você ainda não instalou nada" : "Nada criado por você ainda"}</strong><button className="link" onClick={() => go(title === "Instalados" ? "loja" : "loja/criar-tema")}>{title === "Instalados" ? "Ver a Loja" : "Criar um tema"}</button></div>}</section> : null; })}
    {!shown.length && (search || kind) && <div className="card empty"><strong>Nada encontrado</strong><button className="link" onClick={() => { setSearch(""); setKind(""); }}>Limpar a busca</button></div>}
    {leaving && <Leaving of={leaving} onClose={() => setLeaving(null)} />}</>;
}
