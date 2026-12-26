/**
 * What a theme made by a person wears besides its colours: one piece for each place, picked among the ones drawn by the Primorion.
 * A theme says which piece and how it is, never what is drawn, so a file from someone else brings no image and no code.
 * Pure code, shared with the interface.
 */
export type Slot = "air" | "logo" | "garland" | "side" | "card" | "crowd";
/** `tint`: the person can give it a colour. */
type Offer = Readonly<{ name: string; moves: boolean; tint: boolean }>;
const piece = (name: string, moves = true, tint = true): Offer => ({ name, moves, tint });
export const WARDROBE: Readonly<Record<Slot, Readonly<{ name: string; about: string; pieces: Readonly<Record<string, Offer>> }>>> = {
  air: { name: "Partículas", about: "Atrás dos cartões, em todas as telas.", pieces: { estrelas: piece("Estrelas"), vagalumes: piece("Vaga-lumes"), bolhas: piece("Bolhas"), folhas: piece("Folhas"), petalas: piece("Pétalas"), chuva: piece("Chuva"), neve: piece("Neve"), brilhos: piece("Pó de fada"), codigo: piece("Código caindo"), faiscas: piece("Faíscas") } },
  logo: { name: "Em cima do símbolo", about: "Ao lado do nome Primorion.", pieces: { coroa: piece("Coroa", false), broto: piece("Broto", false), laco: piece("Laço", false), lua: piece("Lua", false), varinha: piece("Varinha", false), gorro: piece("Gorro", false, false), chapeu: piece("Chapéu de festa", false, false) } },
  garland: { name: "Alto do menu", about: "Um enfeite pendurado sobre os botões.", pieces: { bandeirinhas: piece("Bandeirinhas"), ramos: piece("Ramos"), lanternas: piece("Lanternas"), luzes: piece("Luzes coloridas", true, false), douradas: piece("Luzes douradas", true, false) } },
  side: { name: "Paisagem do menu", about: "No espaço livre, embaixo. Some quando não cabe.", pieces: { montanhas: piece("Montanhas"), mar: piece("Fundo do mar"), espaco: piece("Espaço"), jardim: piece("Jardim"), castelo: piece("Castelo"), terminal: piece("Terminal"), cidade: piece("Cidade com fogos", true, false), vila: piece("Vila na neve", true, false) } },
  card: { name: "Borda do pedido", about: "Em cima do cartão da tela Início.", pieces: { brilho: piece("Brilho", false), folhagem: piece("Folhagem", false), ondinhas: piece("Ondinhas", false), neve: piece("Neve", false, false), serpentina: piece("Serpentina", false, false) } },
  crowd: { name: "Rodapé do Início", about: "Embaixo, na tela Início.", pieces: { ondas: piece("Ondas"), flores: piece("Campo de flores"), robos: piece("Robôs"), bichinhos: piece("Bichinhos"), bonecos: piece("Bonecos de neve", true, false), festa: piece("Turma da festa", true, false) } },
};
export const SLOTS = Object.keys(WARDROBE) as readonly Slot[];
/** `colour` empty: the one of the theme. `much` and `pace` only matter for the particles. */
export type Worn = Readonly<{ piece: string; still: boolean; colour: string; much: 1 | 2 | 3; pace: 1 | 2 | 3 }>;
export type Wear = Readonly<Partial<Record<Slot, Worn>>>;
export const wornNew = (piece: string): Worn => ({ piece, still: false, colour: "", much: 2, pace: 2 });

/** What came in a file or from the screen. An unknown place or piece is dropped: the theme still works without it. */
export function parseWear(input: unknown): Wear {
  if (!input || typeof input !== "object") return {};
  const level = (v: unknown): 1 | 2 | 3 => v === 1 || v === 3 ? v : 2;
  return Object.fromEntries(SLOTS.flatMap(slot => {
    const v = (input as Record<string, any>)[slot], offer = typeof v?.piece === "string" && Object.hasOwn(WARDROBE[slot].pieces, v.piece) ? WARDROBE[slot].pieces[v.piece] : undefined;
    if (!offer) return [];
    return [[slot, { piece: v.piece, still: offer.moves && v.still === true, colour: offer.tint && typeof v.colour === "string" && /^#[0-9a-f]{6}$/i.test(v.colour) ? v.colour.toLowerCase() : "", much: level(v.much), pace: level(v.pace) }]];
  }));
}
/** In words, for whoever reads before installing. */
export const wearNames = (wear: Wear | undefined): readonly string[] => SLOTS.flatMap(s => { const w = wear?.[s]; return w ? [`${WARDROBE[s].name}: ${WARDROBE[s].pieces[w.piece]!.name}`] : []; });
