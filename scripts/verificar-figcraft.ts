/** Draws a sample screen with the FigCraft of this computer, without any AI. The result stays in .runtime/figcraft-teste to be looked at. */
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { reducedEnvironment, supervise } from "../src/execution/supervisor/supervisor.ts";
import { drawScreens, figcraftReference, locateFigcraft, SOURCE } from "../src/integrations/figcraft/figcraft.ts";

console.log("\nTeste do FigCraft\n");
const program = locateFigcraft(), signal = new AbortController().signal;
const fail = (message: string): never => { console.log(`  FALHA ${message}\n`); process.exit(1); };
const ok = (message: string) => console.log(`  OK    ${message}`);
if (!program) fail("Não encontrei o FigCraft neste computador.");
ok(`Encontrado: ${program}`);
const root = path.join(fileURLToPath(new URL("../", import.meta.url)), ".runtime", "figcraft-teste"), folder = path.join(root, "design");
rmSync(root, { recursive: true, force: true });
mkdirSync(folder, { recursive: true });
if (!await figcraftReference(program!, root, signal)) fail("Ele não informou os comandos que aceita.");
ok("Lista de comandos lida");
const text = (value: string, props: object) => ({ type: "text", text: value, props: { fontFamily: "Inter", fill: "#1d2a32", ...props } });
const field = (label: string, value: string) => ({ type: "frame", name: label, props: { layout: "vertical", gap: 6, sizingH: "fill", sizingV: "hug" }, children: [
  text(label, { fontSize: 14, fontWeight: 600 }),
  { type: "frame", name: "Campo", props: { layout: "horizontal", padding: [12, 14, 12, 14], sizingH: "fill", sizingV: "hug", fill: "#ffffff", stroke: "#c5d0d6", strokeWeight: 1, cornerRadius: 8 }, children: [text(value, { fontSize: 16, fill: "#5d6f79" })] }] });
writeFileSync(path.join(folder, SOURCE), JSON.stringify([{ type: "frame", name: "Entrar", width: 1200, height: 800, props: { fill: "#eef3f5", layout: "vertical", mainAlign: "center", crossAlign: "center" }, children: [
  { type: "frame", name: "Cartão", width: 400, props: { layout: "vertical", gap: 20, padding: 32, sizingV: "hug", fill: "#ffffff", cornerRadius: 16 }, children: [
    text("Entrar na sua conta", { fontSize: 28, fontWeight: 700 }), field("E-mail", "nome@empresa.com.br"), field("Senha", "••••••••"),
    { type: "frame", name: "Botão", props: { layout: "horizontal", mainAlign: "center", padding: 14, sizingH: "fill", sizingV: "hug", fill: "#14658a", cornerRadius: 8 }, children: [text("Entrar", { fontSize: 16, fontWeight: 600, fill: "#ffffff" })] }] }] }], null, 1));
const drawing = await drawScreens(program!, folder, signal);
if (drawing.state !== "drawn") fail(`${drawing.state}: ${(drawing as { detail: string }).detail}`);
else ok(`Tela desenhada: ${path.join(folder, "telas", drawing.images[0]!)}`);
// The limits that the Primorion asks for have to be the ones FigCraft enforces.
const outside = path.join(root, "fora.figcraft"), steps = path.join(folder, "roteiro.json");
writeFileSync(steps, "[]");
await supervise({ file: program!, args: ["run", steps, "--in", path.join(folder, "telas.figcraft"), "--out", outside, "--automation-read-root", folder, "--automation-write-root", folder], cwd: folder, env: reducedEnvironment(), timeoutMs: 60_000 });
rmSync(steps, { force: true });
if (existsSync(outside)) fail("Ele gravou fora da pasta permitida.");
ok("Não grava fora da pasta permitida");
console.log("\nTudo certo. A etapa de design pode ser usada.\n");
