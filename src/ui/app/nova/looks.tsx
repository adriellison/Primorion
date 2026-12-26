/** Which drawing each theme of the time of the year wears, by the place where it goes. The pieces are the ones of src/catalog/seasons.ts. */
import type { ReactElement } from "react";
import { Hat, Lights, Man, SideScene, Snow, Snowmen, type Drawn } from "./season.tsx";
import { Friend, GoldLights, Party, PartyHat, Sparks, Town } from "./newyear.tsx";

export type Slot = "air" | "logo" | "garland" | "side" | "card" | "crowd";
type Draw = (props: Drawn) => ReactElement;
type Look = Readonly<Record<Slot, readonly [piece: string, Draw]> & { /** Who gives the notice of the theme. */ guest: () => ReactElement }>;
/** The edge of the card is only colour: it is drawn by the style. */
const Edge: Draw = () => <></>;
export const LOOKS: Readonly<Record<string, Look>> = {
  natal: { air: ["neve", Snow], logo: ["gorro", Hat], garland: ["luzes", Lights], side: ["paisagem", SideScene], card: ["cartao", Edge], crowd: ["bonecos", Snowmen], guest: () => <Man kind="cartola" /> },
  "ano-novo": { air: ["faiscas", Sparks], logo: ["chapeu", PartyHat], garland: ["douradas", GoldLights], side: ["cidade", Town], card: ["serpentina", Edge], crowd: ["turma", Party], guest: () => <Friend kind="estrela" /> },
};
