/**
 * Themes. A person chooses four for the light and four for the dark, and the rest of the palette comes from them, always
 * readable. It may also wear pieces drawn by the Primorion. A theme carries no code, no address and no image. Pure code, shared with the interface.
 */
import { wornNew, type Slot, type Wear } from "./wear.ts";
export const PARTS = { bg: "Fundo", ink: "Texto", brand: "Destaque", card: "Cartões" } as const;
export type Colours = Readonly<Record<keyof typeof PARTS, string>>;
export type ColourTheme = Readonly<{ name: string; about: string; light: Colours; dark: Colours; wear?: Wear }>;
/** `from`: the item of the Loja, or who made the file. Empty: made here. */
export type SavedTheme = Readonly<{ id: string; from: string; body: ColourTheme }>;

export const isColour = (value: unknown): value is string => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
type Rgb = readonly [number, number, number];
const rgb = (hex: string): Rgb => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)) as unknown as Rgb;
const hex = (c: readonly number[]) => `#${c.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")}`;
export const mix = (a: string, b: string, much: number) => { const x = rgb(a), y = rgb(b); return hex(x.map((v, i) => v + (y[i]! - v) * much)); };
const light = (c: string) => { const [r, g, b] = rgb(c).map(v => { const s = v / 255; return s <= .03928 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4; }) as unknown as Rgb; return .2126 * r + .7152 * g + .0722 * b; };
/** 1 is no difference and 21 is black over white. Small text needs 4.5. */
export const contrast = (a: string, b: string) => { const x = light(a), y = light(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
/** The same colour, pushed to the white or to the black only as far as needed. */
export function readable(colour: string, over: readonly string[], least: number): string {
  const worst = (c: string) => Math.min(...over.map(o => contrast(c, o)));
  if (worst(colour) >= least) return colour;
  const end = worst("#ffffff") > worst("#000000") ? "#ffffff" : "#000000";
  for (let much = .05; much < 1; much += .05) { const c = mix(colour, end, much); if (worst(c) >= least) return c; }
  return end;
}
/** What makes a theme hard to use, in plain words. */
export function weak(c: Colours): readonly string[] {
  return [...(Math.min(contrast(c.ink, c.bg), contrast(c.ink, c.card)) < 4.5 ? ["O texto quase some no fundo ou nos cartões."] : []), ...(Math.min(contrast(c.brand, c.card), contrast(c.brand, c.bg)) < 2.5 ? ["O destaque quase some: os botões ficam difíceis de achar."] : [])];
}
export const corrected = (c: Colours): Colours => ({ ...c, ink: readable(c.ink, [c.bg, c.card], 7), brand: readable(c.brand, [c.bg, c.card], 3) });
/** The other side of a theme, for who chose only one. */
export function opposite(c: Colours, dark: boolean): Colours {
  return corrected(dark ? { bg: mix("#17181b", c.brand, .05), card: mix("#222428", c.brand, .06), ink: "#e4e7ec", brand: c.brand } : { bg: mix("#fbfbfc", c.brand, .03), card: "#ffffff", ink: mix("#14181f", c.brand, .1), brand: c.brand });
}
/** Every colour of the interface, by the name it has in nova.css. Good, bad and warning stay the ones of the Primorion: they are information. */
export function palette(c: Colours, dark: boolean): Readonly<Record<string, string>> {
  const both = [c.bg, c.card], soft = mix(c.card, c.ink, .035), muted = readable(mix(c.ink, c.bg, .32), [...both, soft], 4.5), select = mix(c.card, c.brand, dark ? .22 : .13);
  return {
    "--bg": c.bg, "--card": c.card, "--ink": c.ink, "--title": c.ink, "--muted": muted, "--line": mix(c.card, c.ink, .14), "--field": dark ? mix(c.card, c.bg, .7) : c.card, "--soft": soft,
    "--brand": c.brand, "--on-brand": contrast("#ffffff", c.brand) >= 4.5 || contrast("#ffffff", c.brand) >= contrast("#101318", c.brand) ? "#ffffff" : "#101318",
    "--select": select, "--info-bg": select, "--info": readable(c.brand, [...both, select], 4.5), "--idle": muted, "--idle-bg": mix(c.card, c.ink, .09), "--edge": mix(c.card, c.ink, .5), "--band": mix(c.card, c.ink, .07), "--side": mix(c.bg, c.ink, .025),
  };
}
/** What a theme of the time of the year paints. It goes over whatever theme the person uses. */
export const SEASONAL = ["--brand", "--on-brand", "--info", "--info-bg", "--select"] as const;

/** Four colours out of a picture, given its pixels (RGBA). */
export function fromPixels(data: ArrayLike<number>): Readonly<{ light: Colours; dark: Colours }> {
  const found = new Map<number, [number, number, number, number]>();
  for (let i = 0; i + 3 < data.length; i += 4) {
    if (data[i + 3]! < 128) continue;
    const at = (data[i]! >> 5) << 6 | (data[i + 1]! >> 5) << 3 | data[i + 2]! >> 5, sum = found.get(at) ?? [0, 0, 0, 0];
    found.set(at, [sum[0] + data[i]!, sum[1] + data[i + 1]!, sum[2] + data[i + 2]!, sum[3] + 1]);
  }
  const all = [...found.values()].map(([r, g, b, n]) => { const c = [r / n, g / n, b / n], top = Math.max(...c), low = Math.min(...c); return { c: hex(c), n, vivid: top ? (top - low) / top * Math.min(1, (top - low) / 70) : 0 }; });
  const brand = all.reduce((best, x) => Math.sqrt(x.n) * x.vivid ** 1.5 > Math.sqrt(best.n) * best.vivid ** 1.5 ? x : best, { c: "#2563eb", n: 0, vivid: 0 }).c;
  const base = { bg: "#ffffff", card: "#ffffff", ink: "#000000", brand };
  return { light: opposite(base, false), dark: opposite(base, true) };
}

const theme = (name: string, about: string, l: readonly [string, string, string, string], d: readonly [string, string, string, string], wear?: Partial<Record<Slot, string>>): ColourTheme => {
  const of = ([bg, ink, brand, card]: readonly [string, string, string, string]): Colours => ({ bg, ink, brand, card });
  return { name, about, light: of(l), dark: of(d), ...(wear ? { wear: Object.fromEntries(Object.entries(wear).map(([slot, piece]) => [slot, { ...wornNew(piece), much: 2 as const }])) } : {}) };
};
export const THEMES = {
  "noite-calma": theme("Noite calma", "Ardósia e azul suave, para trabalhar à noite sem cansar os olhos.", ["#f3f6fa", "#1c2633", "#2a6f9e", "#ffffff"], ["#1a1e25", "#e2e8f0", "#58aee0", "#232933"], { air: "estrelas", logo: "lua", side: "montanhas", card: "brilho" }),
  "mar-profundo": theme("Mar profundo", "Azul de água funda com um toque de turquesa.", ["#eef7f9", "#0d2b36", "#0b7285", "#ffffff"], ["#0b1c26", "#dcebf0", "#35b6c4", "#12293a"], { air: "bolhas", side: "mar", crowd: "ondas", card: "ondinhas" }),
  floresta: theme("Floresta", "Verdes de mata e um fundo de papel claro.", ["#f5f7f0", "#1f2a1d", "#3c7a3a", "#ffffff"], ["#141c15", "#e2eadd", "#74c06d", "#1d281e"], { air: "folhas", logo: "broto", garland: "ramos", side: "montanhas", card: "folhagem" }),
  amanhecer: theme("Amanhecer", "Tons quentes de céu cedo, com destaque coral.", ["#fff7f2", "#38211b", "#c4472f", "#ffffff"], ["#211715", "#f5e6df", "#f08a6c", "#2e211e"], { air: "petalas", side: "jardim", crowd: "flores" }),
  cafe: theme("Café", "Marrons de café e creme, tranquilo para ler muito texto.", ["#faf5ed", "#33261b", "#8a5a2b", "#fffdf9"], ["#1d1814", "#efe4d6", "#d3a065", "#29221c"]),
  lavanda: theme("Lavanda", "Lilás claro de dia e roxo profundo à noite.", ["#f8f5fd", "#29203c", "#7446bd", "#ffffff"], ["#19151f", "#ebe4f7", "#b592ee", "#25202f"], { air: "petalas", logo: "laco", garland: "lanternas", side: "jardim" }),
  grafite: theme("Grafite", "Só cinzas, para nada disputar a sua atenção.", ["#f4f4f5", "#1c1c1f", "#3f3f46", "#ffffff"], ["#161618", "#ececee", "#c9c9cf", "#212124"]),
  fada: theme("Fada", "Rosa de conto, com castelo, varinha e pó de fada no ar.", ["#fff2f8", "#40182f", "#c22d7c", "#ffffff"], ["#241420", "#fbe3f0", "#ff85c0", "#33202e"], { air: "brilhos", logo: "varinha", garland: "lanternas", side: "castelo", card: "brilho", crowd: "flores" }),
  bicharada: theme("Bicharada", "Uma aventura no campo, com bichinhos que só existem aqui.", ["#f2f9f4", "#1d2f33", "#1c7d74", "#ffffff"], ["#14211f", "#e0f0ea", "#4fd0b8", "#1d2f2c"], { air: "folhas", logo: "broto", garland: "bandeirinhas", side: "jardim", card: "folhagem", crowd: "bichinhos" }),
  hacker: theme("Hacker", "Terminal verde sobre preto, com código caindo ao fundo.", ["#f1f7f2", "#10261a", "#0b7a3b", "#ffffff"], ["#050a07", "#c4f2d0", "#22e36b", "#0c1510"], { air: "codigo", side: "terminal", card: "brilho", crowd: "robos" }),
  "alto-contraste": theme("Alto contraste", "Letras bem fortes sobre fundos puros, para quem precisa enxergar melhor.", ["#ffffff", "#000000", "#0037b3", "#ffffff"], ["#000000", "#ffffff", "#ffd60a", "#0d0d0d"]),
} as const satisfies Record<string, ColourTheme>;

/** One that came from the Loja and was not changed here follows the Loja, so an old copy gets what the new version brings. */
const fresh = (t: SavedTheme): SavedTheme => { const id = /^loja:tema-(.+)$/.exec(t.from ?? "")?.[1]; return id && Object.hasOwn(THEMES, id) ? { ...t, body: THEMES[id as keyof typeof THEMES] } : t; };
/** The ones of the person, kept as text with the other settings. */
export function themesOf(settings: Readonly<Record<string, string | undefined>>): readonly SavedTheme[] { try { return (JSON.parse(settings.themes || "[]") as SavedTheme[]).map(fresh); } catch { return []; } }
export const themeInUse = (settings: Readonly<Record<string, string | undefined>>): SavedTheme | undefined => settings.colours ? themesOf(settings).find(t => t.id === settings.colours) : undefined;
