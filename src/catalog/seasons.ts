/**
 * What a theme wears besides its colours, piece by piece. Every theme lists its pieces, and the person says for each one whether it
 * moves, stays still or is not there. The themes of the time of the year come with the Primorion and follow the day of the
 * computer: they go over whatever theme the person chose, and leave it as it was; a theme from the Loja will list its pieces in the same way. Pure code, shared with the interface.
 */
export const PLACES = { particulas: "Partículas", logo: "Logo", topo: "Topo da janela", menu: "Menu lateral", inicio: "Tela de início", rodape: "Rodapé", abertura: "Ao abrir", desligamento: "Ao desligar" } as const;
export type Piece = Readonly<{ id: string; place: keyof typeof PLACES; name: string; about: string; /** It has something that moves. */ moves: boolean }>;
export type Theme = Readonly<{ id: string; name: string; pieces: readonly Piece[] }>;
export type Season = Theme & Readonly<{ /** [month, day], both included. It may cross the turn of the year. */ from: readonly [number, number]; to: readonly [number, number]; when: string; /** The last day, in words. */ until: string }>;
export const SEASONS: readonly Season[] = [{
  id: "natal", name: "Natal", from: [12, 1], to: [12, 30], when: "de 1º a 30 de dezembro", until: "30 de dezembro",
  pieces: [
    { id: "neve", place: "particulas", name: "Neve", about: "Cai atrás dos cartões, em todas as telas.", moves: true },
    { id: "gorro", place: "logo", name: "Gorro", about: "Em cima do símbolo.", moves: false },
    { id: "luzes", place: "menu", name: "Luzes", about: "O fio que pisca no alto do menu.", moves: true },
    { id: "paisagem", place: "menu", name: "Paisagem", about: "No espaço livre do menu.", moves: true },
    { id: "cartao", place: "inicio", name: "Neve no cartão", about: "Na borda do campo de pedido.", moves: false },
    { id: "bonecos", place: "rodape", name: "Bonecos de neve", about: "Embaixo, na tela Início.", moves: true },
    { id: "abertura", place: "abertura", name: "Cena de abertura", about: "Enquanto o Primorion abre.", moves: true },
    { id: "despedida", place: "desligamento", name: "Cena de despedida", about: "Enquanto o Primorion desliga.", moves: true },
  ],
}, {
  id: "ano-novo", name: "Ano-novo", from: [12, 31], to: [1, 6], when: "de 31 de dezembro a 6 de janeiro", until: "6 de janeiro",
  pieces: [
    { id: "faiscas", place: "particulas", name: "Faíscas", about: "Sobem devagar atrás dos cartões, em todas as telas.", moves: true },
    { id: "chapeu", place: "logo", name: "Chapéu de festa", about: "Em cima do símbolo.", moves: false },
    { id: "douradas", place: "menu", name: "Luzes douradas", about: "O fio de estrelas no alto do menu.", moves: true },
    { id: "cidade", place: "menu", name: "Cidade", about: "Com fogos suaves, no espaço livre do menu.", moves: true },
    { id: "serpentina", place: "inicio", name: "Serpentina no cartão", about: "Na borda do campo de pedido.", moves: false },
    { id: "turma", place: "rodape", name: "Turma da festa", about: "Embaixo, na tela Início.", moves: true },
    { id: "abertura", place: "abertura", name: "Cena de abertura", about: "Enquanto o Primorion abre.", moves: true },
    { id: "despedida", place: "desligamento", name: "Cena de despedida", about: "Enquanto o Primorion desliga.", moves: true },
  ],
}];
/** Said in Aparência. None of them is drawn yet. */
export const COMING = ["Carnaval", "Páscoa", "Festa junina", "Halloween"] as const;

export function seasonOf(day: Date): Season | null {
  const at = (day.getMonth() + 1) * 100 + day.getDate();
  return SEASONS.find(({ from, to }) => { const a = from[0] * 100 + from[1], b = to[0] * 100 + to[1]; return a <= b ? at >= a && at <= b : at >= a || at <= b; }) ?? null;
}
/**
 * What to tell when the program opens. Everybody hears once that the theme arrived. Whoever keeps the themes off hears at every opening, while it
 * lasts, that it can still be turned on. `seen` is the key of the last arrival told.
 */
export function noticeOf(saved: Saved, day: Date, seen: string): Readonly<{ season: Season; off: boolean; key: string }> | null {
  const season = seasonOf(day);
  if (!season) return null;
  const off = saved.season === "off", year = day.getFullYear() - (day.getMonth() + 1 < season.from[0] ? 1 : 0), key = `${season.id}-${year}`;
  return off || seen !== key ? { season, off, key } : null;
}
export const SHOWS = ["on", "still", "off"] as const;
export type Show = (typeof SHOWS)[number];
type Saved = Readonly<Record<string, string | undefined>>;
/** Kept as `natal.neve=still,natal.gorro=off`. What is not written is on, so a new piece of a theme shows up by itself. */
const written = (saved: Saved) => new Map((saved.pieces ?? "").split(",").filter(Boolean).map(p => p.split("=") as [string, Show]));
export const showOf = (saved: Saved, theme: string, piece: string): Show => written(saved).get(`${theme}.${piece}`) ?? "on";
/** `piece` empty: every piece of the theme that is not hidden. */
export function choosePiece(saved: Saved, theme: string, piece: string, show: Show): string | null {
  const found = SEASONS.find(s => s.id === theme), all = written(saved);
  if (!found || (piece && !found.pieces.some(p => p.id === piece))) return null;
  for (const p of found.pieces) if (piece ? p.id === piece : p.moves && all.get(`${theme}.${p.id}`) !== "off") { if (show === "on") all.delete(`${theme}.${p.id}`); else all.set(`${theme}.${p.id}`, show); }
  return [...all].map(([k, v]) => `${k}=${v}`).join(",");
}
/** Outside the interface: `auto` does what Windows asks. */
export const motionOf = (saved: Saved): "auto" | "on" | "still" => saved.motion === "off" ? "still" : saved.motion === "system" ? "auto" : "on";
/** For the pages that appear before or after the interface. `auto` does what Windows asks. */
function sceneIn(saved: Saved, season: Season, piece: "abertura" | "despedida"): "auto" | Show {
  const show = saved.season === "off" ? "off" : showOf(saved, season.id, piece);
  return show !== "on" ? show : motionOf(saved);
}
/** The scene of the theme of that day. */
export function sceneOf(saved: Saved, piece: "abertura" | "despedida", day: Date): "auto" | Show {
  const season = seasonOf(day);
  return season ? sceneIn(saved, season, piece) : "off";
}
/** Kept by the desktop program, which opens before anybody can ask: opening and closing of every season, in the order of SEASONS. The page picks by the day. */
export const scenesOf = (saved: Saved): string => SEASONS.flatMap(s => [sceneIn(saved, s, "abertura"), sceneIn(saved, s, "despedida")]).join("-");
