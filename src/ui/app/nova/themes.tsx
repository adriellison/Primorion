/** The themes of the person: how one is drawn small, chosen, painted on the whole interface and created. */
import { useRef, useState, type CSSProperties } from "react";
import { contrast, corrected, fromPixels, opposite, palette, PARTS, SEASONAL, themeInUse, themesOf, weak, type Colours, type ColourTheme, type SavedTheme } from "../../../catalog/themes.ts";
import { api } from "../api.ts";
import { Fold, Input, useApp } from "../ui.tsx";
import { SLOTS, WARDROBE, wornNew, type Slot, type Wear, type Worn } from "../../../catalog/wear.ts";
import { edgeOf, seasonNow } from "./dress.tsx";
import { Icon, Symbol } from "./icons.tsx";
import { isStill } from "./still.ts";
import { Piece } from "./wear.tsx";

/** Paints the theme in use over the one of the Primorion. What a theme of the time of the year paints goes over both. */
export function paintColours(settings: Readonly<Record<string, string | undefined>>, dark: boolean, seasonal: boolean): void {
  const { style } = document.documentElement, body = themeInUse(settings)?.body, all = body && palette(dark ? body.dark : body.light, dark);
  for (const key of Object.keys(palette(BASE.light, false))) { const value = all && !(seasonal && (SEASONAL as readonly string[]).includes(key)) ? all[key] : undefined; if (value) style.setProperty(key, value); else style.removeProperty(key); }
}
export const BASE: ColourTheme = { name: "Primorion", about: "As cores de fábrica.", light: { bg: "#f8fafc", ink: "#0f172a", brand: "#2563eb", card: "#ffffff" }, dark: { bg: "#1b1c1e", ink: "#dcdee1", brand: "#3b6fe8", card: "#26282b" } };

/** The first page, small, in the colours of a theme. The large one also wears its pieces, and they move. */
export function Sample({ body, dark, large = false }: { body: ColourTheme; dark: boolean; large?: boolean }) {
  const { state } = useApp(), wear = large ? body.wear ?? {} : {}, still = isStill(state.settings.motion), edge = edgeOf(wear.card);
  const put = (slot: Slot) => wear[slot] && <Piece slot={slot} worn={wear[slot]!} still={still} />;
  return <span className={`sample ${large ? "large stage" : ""} ${wear.crowd ? "with-crowd" : ""} ${edge.className}`} style={{ ...palette(dark ? body.dark : body.light, dark), ...edge.style } as CSSProperties} aria-hidden="true">
    <span className="s-menu"><span className="s-logo"><Symbol />{put("logo")}<i /></span>{put("garland")}<i className="on" /><i /><i /><i /><i />{put("side")}</span>
    <span className="s-page">{put("air")}{put("crowd")}<span className="s-hero">{large ? <b>O que vamos fazer hoje?</b> : <i className="s-title" />}<span className="s-ask"><i /><em>{large && "Conferir"}</em></span></span>
      <span className="s-cards">{[0, 1].map(n => <span key={n}>{large ? <b>{["Loja Aurora", "Central de notas"][n]}</b> : <i className="s-name" />}<i />{large && <u>{["Aprovar o resultado", "Testes, etapa 3 de 5"][n]}</u>}</span>)}</span></span></span>;
}
export const isDark = () => document.documentElement.dataset.theme === "dark";
export function Sides({ dark, set }: { dark: boolean; set: (dark: boolean) => void }) {
  return <span className="seg" role="group" aria-label="Claro ou escuro"><button type="button" aria-pressed={!dark} onClick={() => set(false)}>No claro</button><button type="button" aria-pressed={dark} onClick={() => set(true)}>No escuro</button></span>;
}
export const Swatches = ({ of }: { of: Colours }) => <ul className="swatches">{(Object.entries(PARTS) as [keyof Colours, string][]).map(([key, label]) => <li key={key}><i style={{ background: of[key] }} /><span><b>{label}</b><small>{of[key].toUpperCase()}</small></span></li>)}</ul>;
export function useTheme() {
  const { act } = useApp();
  return (id: string, name: string) => act(() => api("settings", { colours: id }), id ? `Usando o tema ${name}.` : "Cores do Primorion de volta.");
}

/** Aparência, Temas: the colours in use, among the ones that are here. */
export function ColourSettings() {
  const { state, go, busy } = useApp(), use = useTheme(), mine = themesOf(state.settings), now = state.settings.colours ?? "";
  return <Fold id="conf-cores" title="Cores" note="Cada tema tem um lado claro e um escuro. Trocar vale na hora."><div className="theme-picks" role="group" aria-label="Tema de cores">
    {[{ id: "", body: BASE } as Pick<SavedTheme, "id" | "body">, ...mine].map(t => <button key={t.id} aria-pressed={now === t.id} disabled={busy} onClick={() => void use(t.id, t.body.name)}><Sample body={t.body} dark={isDark()} /><b>{t.body.name}{now === t.id && <Icon name="check" />}</b></button>)}</div>
    <div className="row"><button className="secondary" onClick={() => go("loja/temas")}><Icon name="store" />Ver temas na Loja</button><button className="secondary" onClick={() => go("loja/criar-tema")}><Icon name="palette" />Criar tema</button></div></Fold>;
}

const pixels = async (file: File): Promise<Uint8ClampedArray> => {
  const picture = await createImageBitmap(file), canvas = document.createElement("canvas"), side = 72;
  canvas.width = side; canvas.height = side;
  const pen = canvas.getContext("2d", { willReadFrequently: true })!; pen.drawImage(picture, 0, 0, side, side); picture.close();
  return pen.getImageData(0, 0, side, side).data;
};
const LEVELS = { much: ["Poucas", "Médio", "Muitas"], pace: ["Calmo", "Normal", "Rápido"] } as const;
/** One place of the program: which piece goes there and, once there is one, how it is. */
function WearRow({ slot, worn, brand, put }: { slot: Slot; worn: Worn | undefined; brand: string; put: (worn: Worn | undefined) => void }) {
  const { name, about, pieces } = WARDROBE[slot], offer = worn && pieces[worn.piece], seg = (key: "much" | "pace", label: string) => <span>{label}<span className="seg" role="group" aria-label={`${name}: ${label.toLowerCase()}`}>{([1, 2, 3] as const).map(n => <button key={n} type="button" aria-pressed={worn![key] === n} onClick={() => put({ ...worn!, [key]: n })}>{LEVELS[key][n - 1]}</button>)}</span></span>;
  return <section className="wear-row"><header><h3>{name}</h3><small>{about}</small></header>
    <div className="wear-picks" role="group" aria-label={name}><button type="button" aria-pressed={!worn} onClick={() => put(undefined)}>Nada</button>{Object.entries(pieces).map(([id, p]) => <button key={id} type="button" aria-pressed={worn?.piece === id} onClick={() => put({ ...(worn ?? wornNew(id)), piece: id, ...(p.tint ? {} : { colour: "" }), ...(p.moves ? {} : { still: false }) })}>{p.name}</button>)}</div>
    {offer && (offer.tint || offer.moves) && <div className="wear-fine">{offer.tint && <span><label>Cor<input type="color" aria-label={`Cor: ${name}`} value={worn.colour || brand} onChange={e => put({ ...worn, colour: e.target.value })} /></label>{worn.colour ? <button type="button" className="link" onClick={() => put({ ...worn, colour: "" })}>Usar a do tema</button> : <small className="muted">A do tema</small>}</span>}
      {slot === "air" && <>{seg("much", "Quantidade")}{seg("pace", "Velocidade")}</>}
      {offer.moves && <span className="seg" role="group" aria-label={`${name}: movimento`}><button type="button" aria-pressed={!worn.still} onClick={() => put({ ...worn, still: false })}>Animado</button><button type="button" aria-pressed={worn.still} onClick={() => put({ ...worn, still: true })}>Parado</button></span>}</div>}</section>;
}
/** Creating or changing a theme: four colours for each side and a piece for each place, seen on the spot. */
export function ThemeMaker({ id }: { id?: string | undefined }) {
  const { state, act, busy, go, setDirty } = useApp(), old = themesOf(state.settings).find(t => t.id === id), start = old?.body ?? themeInUse(state.settings)?.body ?? BASE;
  const [name, setName] = useState(old?.body.name ?? ""), [about, setAbout] = useState(old?.body.about ?? "");
  const [colours, setColours] = useState({ light: start.light, dark: start.dark }), [wear, setWear] = useState<Wear>(start.wear ?? {}), [dark, setDark] = useState(isDark), [fault, setFault] = useState("");
  // While the person only touched one side, the other follows it.
  const [own, setOwn] = useState({ light: !!old, dark: !!old });
  const picture = useRef<HTMLInputElement>(null), side = dark ? "dark" : "light", other = dark ? "light" : "dark", now = colours[side], body = { name, about, ...colours, wear }, problems = weak(now);
  const put = (next: Colours) => { setDirty(true); setOwn({ ...own, [side]: true }); setColours({ ...colours, [side]: next, ...(own[other] ? {} : { [other]: opposite(next, !dark) }) } as typeof colours); };
  const save = async (use: boolean) => { let saved: SavedTheme | undefined; if (await act(async () => { saved = await api<SavedTheme>("themes", { id: old?.id ?? null, body }); if (use) await api("settings", { colours: saved.id }); }, use ? "Tema salvo e em uso." : "Tema salvo em Meus itens.")) { setDirty(false); go("loja/meus-itens"); } };
  return <><header className="page-head"><div><h1>{old ? "Editar tema" : "Criar tema"}</h1><p>Escolha as cores e os enfeites. O Primorion cuida para tudo continuar legível.</p></div></header>
    <div className="maker"><div className="stack"><section className="card">
      <div className="row"><button className="secondary" onClick={() => picture.current?.click()}><Icon name="icons" />Tirar as cores de uma imagem</button><small>A imagem não sai do seu computador.</small>
        <input ref={picture} type="file" accept="image/*" hidden aria-label="Imagem para tirar as cores" onChange={e => { const file = e.target.files?.[0]; e.target.value = ""; if (file) pixels(file).then(p => { setColours(fromPixels(p)); setOwn({ light: true, dark: true }); setDirty(true); setFault(""); }, () => setFault("Não consegui ler esta imagem. Tente um PNG ou JPG.")); }} /></div>
      {fault && <p className="notice bad" role="alert">{fault}</p>}
      <h2>Cores {dark ? "no escuro" : "no claro"}</h2>
      {(Object.entries(PARTS) as [keyof Colours, string][]).map(([key, label]) => <label key={key} className="pick"><input type="color" aria-label={`${label}, ${dark ? "no escuro" : "no claro"}`} value={now[key]} onChange={e => put({ ...now, [key]: e.target.value })} /><span><b>{label}</b><small>{now[key].toUpperCase()}</small></span></label>)}
      {problems.length > 0 ? <div className="notice warn row"><span>{problems.join(" ")}</span><button className="secondary" onClick={() => put(corrected(now))}>Corrigir para mim</button></div> : <p className="have t-ok"><Icon name="check" />Dá para ler bem: contraste {contrast(now.ink, now.bg).toFixed(1).replace(".", ",")} de 21.</p>}
      {!own[other] && <small className="muted">O lado {dark ? "claro" : "escuro"} acompanha este até você mexer nele.</small>}</section>
      <section className="card"><div className="row maker-side"><h2>Enfeites</h2>{Object.keys(wear).length > 0 && <button className="link" onClick={() => { setWear({}); setDirty(true); }}>Tirar todos</button>}</div><p className="muted">Um para cada canto do programa. Nenhum é obrigatório.</p>
        {seasonNow(state) && <p className="notice info">O tema de {seasonNow(state)!.name} está por cima agora. Os seus enfeites aparecem quando ele acabar, ou onde você esconder os dele em <a href="#/configuracoes/animacoes">Animações</a>.</p>}
        <div className="fits-in">{SLOTS.map(slot => <WearRow key={slot} slot={slot} worn={wear[slot]} brand={now.brand} put={worn => { setDirty(true); setWear(old => { const { [slot]: _, ...rest } = old; return worn ? { ...rest, [slot]: worn } : rest; }); }} />)}</div></section></div>
      <section className="card maker-see"><div className="row maker-side"><h2>Prévia</h2><Sides dark={dark} set={setDark} /></div><Sample body={body} dark={dark} large />
        <Input label="Nome do tema" value={name} onChange={v => { setName(v); setDirty(true); }} max={60} placeholder="Ex.: Tarde de chuva" /><Input label="Uma frase sobre ele" hint="Opcional. Aparece para quem receber o tema." value={about} onChange={v => { setAbout(v); setDirty(true); }} max={200} />
        <footer className="row end"><button className="ghost" onClick={() => { setDirty(false); go("loja/meus-itens"); }}>Cancelar</button><button className="secondary" disabled={busy || !name.trim()} onClick={() => void save(false)}>Salvar</button><button className="primary" disabled={busy || !name.trim()} onClick={() => void save(true)}>Salvar e usar</button></footer></section></div></>;
}
