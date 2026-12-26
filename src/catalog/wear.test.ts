import assert from "node:assert/strict";
import test from "node:test";
import { parseTheme } from "./registry.ts";
import { THEMES, themesOf } from "./themes.ts";
import { parseWear, SLOTS, WARDROBE, wearNames } from "./wear.ts";

test("enfeites do tema: só entram os que o Primorion desenha, com cor válida, e o que é estranho é deixado de lado", () => {
  const wear = parseWear({ air: { piece: "chuva", colour: "#ABCDEF", much: 3, pace: 9, still: true, script: "x" }, logo: { piece: "constructor" }, card: { piece: "brilho", still: true, colour: "url(x)" }, crowd: { piece: "bonecos", colour: "#112233" }, outro: { piece: "neve" }, side: "mar" });
  assert.deepEqual(wear, { air: { piece: "chuva", colour: "#abcdef", much: 3, pace: 2, still: true }, card: { piece: "brilho", still: false, colour: "", much: 2, pace: 2 }, crowd: { piece: "bonecos", still: false, colour: "", much: 2, pace: 2 } });
  assert.deepEqual([parseWear(null), parseWear("x"), parseWear([])], [{}, {}, {}]);
  assert.deepEqual(wearNames(wear), ["Partículas: Chuva", "Borda do pedido: Brilho", "Rodapé do Início: Bonecos de neve"]);
});
test("temas da Loja passam pela mesma leitura sem perder nada, e um tema antigo continua sem enfeites", () => {
  for (const t of Object.values(THEMES)) assert.deepEqual(parseTheme(t), t);
  const { wear: _, ...old } = { wear: undefined, ...THEMES.grafite }; assert.equal("wear" in parseTheme(old), false);
  assert.ok(SLOTS.every(s => Object.keys(WARDROBE[s].pieces).length >= 5));
});
test("um tema da Loja instalado antes ganha o que a versão nova traz, e um mudado aqui fica como está", () => {
  const { wear: _, ...old } = THEMES["noite-calma"], themes = (from: string) => ({ themes: JSON.stringify([{ id: "a", from, body: old }]) });
  assert.deepEqual(themesOf(themes("loja:tema-noite-calma"))[0]!.body, THEMES["noite-calma"]);
  assert.deepEqual([themesOf(themes(""))[0]!.body, themesOf(themes("loja:tema-constructor"))[0]!.body], [old, old]);
});
