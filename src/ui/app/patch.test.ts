import assert from "node:assert/strict";
import { test } from "node:test";
import { readPatch } from "./patch.ts";

test("patch: status, numbering, odd names and a cut patch", () => {
  const patch = `diff --git a/a.md b/a.md
index 1..2 100644
--- a/a.md
+++ b/a.md
@@ -2,3 +2,3 @@ titulo
 igual
--- antes
+++ depois
 fim
\\ No newline at end of file
diff --git "a/\\303\\241.png" "b/\\303\\241.png"
new file mode 100644
Binary files /dev/null and b/x differ
`;
  const [a, b, c] = readPatch(["M\ta.md", 'A\t"\\303\\241.png"', "D\tz.md"], patch);
  assert.deepEqual([a!.status, a!.added, a!.removed], ["edited", 1, 1]);
  assert.deepEqual(a!.lines.map(l => [l.kind, l.before, l.after, l.text]), [["hunk", null, null, "titulo"], ["same", 2, 2, "igual"], ["del", 3, null, "-- antes"], ["add", null, 3, "++ depois"], ["same", 4, 4, "fim"]]);
  assert.deepEqual([b!.path, b!.status, b!.binary], ["á.png", "new", true]);
  assert.deepEqual([c!.status, c!.lines.length], ["deleted", 0]);
});
