import assert from "node:assert/strict";
import test from "node:test";
import { choosePiece, noticeOf, sceneOf, scenesOf, seasonOf, SEASONS, showOf } from "./seasons.ts";

test("o Natal vai de 1º a 30 de dezembro, e o Ano-novo de 31 de dezembro a 6 de janeiro, atravessando o ano", () => {
  const on = (y: number, m: number, d: number) => seasonOf(new Date(y, m - 1, d, 23, 59))?.id ?? null;
  assert.deepEqual([on(2026, 11, 30), on(2026, 12, 1), on(2026, 12, 25), on(2026, 12, 30), on(2026, 12, 31), on(2027, 1, 1), on(2027, 1, 6), on(2027, 1, 7), on(2027, 6, 24)], [null, "natal", "natal", "natal", "ano-novo", "ano-novo", "ano-novo", null, null]);
});

test("cada peça do tema tem a sua escolha: uma não muda a outra, parar tudo não traz de volta o que foi escondido, e nome estranho é recusado", () => {
  let pieces = choosePiece({}, "natal", "neve", "off")!;
  pieces = choosePiece({ pieces }, "natal", "luzes", "still")!;
  assert.deepEqual(["neve", "luzes", "bonecos"].map(p => showOf({ pieces }, "natal", p)), ["off", "still", "on"]);
  pieces = choosePiece({ pieces }, "natal", "", "still")!;
  assert.deepEqual(["neve", "luzes", "bonecos", "gorro"].map(p => showOf({ pieces }, "natal", p)), ["off", "still", "still", "on"]);
  pieces = choosePiece({ pieces }, "natal", "", "on")!;
  assert.equal(pieces, "natal.neve=off");
  assert.deepEqual([choosePiece({}, "outro", "neve", "off"), choosePiece({}, "natal", "x=y", "off")], [null, null]);
  assert.equal(new Set(SEASONS.flatMap(s => s.pieces.map(p => `${s.id}.${p.id}`))).size, SEASONS.reduce((n, s) => n + s.pieces.length, 0));
});

const xmas = new Date(2026, 11, 25), turn = new Date(2027, 0, 1);
test("a cena de abrir e a de desligar seguem a escolha de cada uma, o tema e o movimento", () => {
  assert.deepEqual([sceneOf({ motion: "system" }, "abertura", xmas), sceneOf({}, "abertura", xmas), sceneOf({ motion: "off" }, "abertura", xmas), sceneOf({ season: "off" }, "abertura", xmas)], ["auto", "on", "still", "off"]);
  const saved = { pieces: "natal.abertura=off" };
  assert.deepEqual([sceneOf(saved, "abertura", xmas), sceneOf(saved, "despedida", xmas), sceneOf(saved, "abertura", turn), sceneOf(saved, "abertura", new Date(2027, 5, 1))], ["off", "on", "on", "off"]);
  assert.deepEqual([scenesOf(saved), scenesOf({ season: "off" })], ["off-on-on-on", "off-off-off-off"]);
});

test("aviso do tema: quem usa ouve uma vez por ano; quem desligou ouve sempre que abre, só enquanto dura", () => {
  const day = new Date(2026, 11, 25), first = noticeOf({ season: "on" }, day, "")!;
  assert.deepEqual([first.off, first.key, noticeOf({ season: "on" }, day, first.key), noticeOf({ season: "on" }, new Date(2027, 11, 2), first.key)?.key], [false, "natal-2026", null, "natal-2027"]);
  assert.deepEqual([noticeOf({ season: "off" }, day, first.key)?.off, noticeOf({ season: "off" }, new Date(2026, 5, 1), "")], [true, null]);
});

test("aviso do Ano-novo: é o mesmo dos dois lados da virada", () => {
  const key = noticeOf({}, new Date(2026, 11, 31), "natal-2026")!.key;
  assert.deepEqual([key, noticeOf({}, new Date(2027, 0, 3), key)], ["ano-novo-2026", null]);
});
