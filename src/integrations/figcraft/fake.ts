/** Stand-in for figcraft-cli 0.21, for tests only. It follows the help text of the real one. */
import { chmodSync, writeFileSync } from "node:fs";
import path from "node:path";

/** A 1 x 1 picture. */
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
export function fakeFigcraft(dir: string, defect: "" | "velho" | "sem-imagem" | "preso" = ""): string {
  const file = path.join(dir, `figcraft-cli${defect && `-${defect}`}`);
  writeFileSync(file, `#!${process.execPath}
const fs = require("fs"), path = require("path"); const args = process.argv.slice(2), defect = ${JSON.stringify(defect)};
const value = name => args[args.indexOf(name) + 1];
if (args[0] === "commands") { console.log("node.create*  Create layer\\n    {type: rectangle|text, props? {node.set keys}}\\nnode.set*  Set properties\\n    name, fontSize, fill\\nnode.get  Get layer\\n    {id}"); process.exit(0); }
if (args.includes("--help")) { console.log("--format --automation-read-root --automation-write-root"); process.exit(0); }
const steps = args[0] === "run" ? JSON.parse(fs.readFileSync(args[1], "utf8")) : null;
fs.appendFileSync(${JSON.stringify(path.join(dir, "figcraft.jsonl"))}, JSON.stringify({ args, steps }) + "\\n");
if (defect === "velho") { console.error("error: unexpected argument '--automation-read-root' found"); process.exit(2); }
if (defect === "preso") setInterval(() => {}, 1000);
else if (args[0] === "run") {
  if (JSON.stringify(steps).includes("fontSizze")) { console.log(JSON.stringify({ ok: false, error: "unknown property fontSizze in " + value("--out") })); process.exit(1); }
  fs.writeFileSync(value("--out"), JSON.stringify(steps.map(s => s.params.name)));
} else if (args[0] === "export" && defect !== "sem-imagem") for (const name of JSON.parse(fs.readFileSync(args[1], "utf8"))) fs.writeFileSync(path.join(value("-o"), name + ".png"), Buffer.from(${JSON.stringify(PNG)}, "base64"));
`);
  chmodSync(file, 0o755);
  return file;
}
