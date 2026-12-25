import assert from "node:assert/strict";
import { test } from "node:test";
import { edited, fold, paint, sideBySide, whole, place } from "./code.ts";
import { readPatch } from "./patch.ts";

const text = Array.from({ length: 30 }, (_, i) => `linha ${i + 1}`);
const now = [...text.slice(0, 9), "linha dez", ...text.slice(10, 19), ...text.slice(20)];
const patch = `diff --git a/a.cs b/a.cs
--- a/a.cs
+++ b/a.cs
@@ -9,3 +9,3 @@
 linha 9
-linha 10
+linha dez
 linha 11
@@ -20 +19,0 @@
-linha 20
`;
test("the whole file is rebuilt around the changes, with both numberings", () => {
  const lines = whole(readPatch(["M\ta.cs"], patch)[0]!.lines, `${now.join("\n")}\n`);
  assert.deepEqual(lines.filter(l => l.after !== null).map(l => l.text), now);
  assert.deepEqual(lines.filter(l => l.before !== null).map(l => l.text), text);
  assert.deepEqual(lines.filter(l => l.before !== null).map(l => l.before), text.map((_, i) => i + 1));
  const rows = sideBySide(lines);
  assert.equal(rows.length, 30);
  assert.deepEqual([rows[9]!.left!.text, rows[9]!.right!.text, rows[19]!.right], ["linha 10", "linha dez", null]);
  const folds = fold(rows, r => r.left?.kind === "same");
  assert.equal(folds.flatMap(f => f.rows).length, 30);
  assert.deepEqual(folds.filter(f => f.hidden).map(f => [f.from, f.rows.length]), [[0, 5], [24, 6]]);
});
test("an edited line faces its new version when a line was added above it", () => {
  const line = (kind: "add" | "del", text: string) => ({ kind, before: null, after: null, text });
  assert.deepEqual(sideBySide([line("del", "const total = 1;"), line("add", "abrir();"), line("add", "const total = 2;")]).map(r => [r.left?.text, r.right?.text]), [[undefined, "abrir();"], ["const total = 1;", "const total = 2;"]]);
  assert.deepEqual(sideBySide([line("del", "a"), line("del", "b"), line("add", "z")]).map(r => [r.left?.text, r.right?.text]), [["a", "z"], ["b", undefined]]);
});
test("text that does not match the patch is not mixed in", () => {
  const lines = readPatch(["M\ta.cs"], patch)[0]!.lines;
  assert.equal(whole(lines, "outra coisa"), lines);
});
test("colours keep the text and find the edited part", () => {
  const line = 'public string Nome = "a // b"; // fim';
  const tokens = paint("x/A.cs", line);
  assert.equal(tokens.map(t => t.text).join(""), line);
  assert.deepEqual(tokens.filter(t => t.kind).map(t => t.kind), ["keyword", "keyword", "name", "string", "comment"]);
  assert.deepEqual(paint("LICENSE", "if"), [{ kind: "", text: "if" }]);
  assert.deepEqual(edited("const a = 1;", "const a = 20;"), [[10, 11], [10, 12]]);
  assert.equal(edited("abc", "xyz"), null);
});

test("a comment follows its line when the code around it moves, and is not lost when the line goes away", () => {
  assert.equal(place("b", 2, "a\r\nb"), 2);
  assert.equal(place("}", 5, "}\nx\n}\ny\nz"), 3, "the closest one");
  assert.equal(place("b", 2, "a\nc"), null);
  assert.equal(place("", 2, "a\nc\n"), null);
});
