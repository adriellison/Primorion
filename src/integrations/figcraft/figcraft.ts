/**
 * Screens drawn in FigCraft without a window (AH-309).
 *
 * The AI never opens FigCraft: it describes the screens in one file and the
 * Primorion turns that into the only command it runs, `node.create`. FigCraft
 * itself is told to read and write in the design folder and nowhere else.
 */
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { reducedEnvironment, supervise } from "../../execution/supervisor/supervisor.ts";
import { redactSecrets } from "../../telemetry/secrets.ts";

export const DESIGN_FOLDER = "design";
export const SOURCE = "telas.json", NATIVE = "telas.figcraft", IMAGES = "telas", NOTES = "especificacao.md";
const isFile = (file: string) => { try { return statSync(file).isFile(); } catch { return false; } };

export function locateFigcraft(): string | null {
  const windows = process.platform === "win32", name = windows ? "figcraft-cli.exe" : "figcraft-cli";
  const installed = windows ? [process.env.ProgramFiles, process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Programs")]
    .flatMap(base => base ? [path.join(base, "ArtCraft", "FigCraft"), path.join(base, "FigCraft")] : []) : [];
  const folders = [...installed, ...(process.env.PATH ?? process.env.Path ?? "").split(path.delimiter).filter(p => path.isAbsolute(p))];
  return folders.map(f => path.join(f, name)).find(isFile) ?? null;
}

type Item = Record<string, unknown>;
const TYPES = new Set(["frame", "rectangle", "ellipse", "polygon", "star", "line", "arrow", "vector", "text"]);
const KEYS = new Set(["type", "name", "x", "y", "width", "height", "text", "characters", "path", "points", "closed", "props", "children"]);
/** Would make FigCraft open or point at something outside the file. */
const OUTSIDE = new Set(["path", "file", "src", "url", "href", "docsUrl", "interactions", "pluginData", "exports"]);
const LIMITS = { bytes: 2_000_000, screens: 30, nodes: 5_000, depth: 30, side: 10_000 };
const wrong = (message: string): never => { throw new Error(message); };
const isItem = (value: unknown): value is Item => !!value && typeof value === "object" && !Array.isArray(value);
const fileName = (name: string) => name.normalize("NFC").replace(/[^\p{L}\p{N} _-]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60);

function insideOnly(value: unknown, where: string): void {
  if (Array.isArray(value)) return value.forEach(v => insideOnly(v, where));
  if (!isItem(value)) return;
  for (const [key, inner] of Object.entries(value)) {
    if (OUTSIDE.has(key)) wrong(`${where}: “${key}” não é aceito dentro de props.`);
    insideOnly(inner, where);
  }
}
/** The screens of the file, checked, side by side, each with the name of its picture. Errors go back to who wrote it. */
export function readScreens(text: string): Item[] {
  if (Buffer.byteLength(text) > LIMITS.bytes) wrong(`O arquivo passa de ${LIMITS.bytes / 1_000_000} MB.`);
  let value: unknown;
  try { value = JSON.parse(text.replace(/^\uFEFF/, "")); } catch (error) { return wrong(`Não é um JSON válido: ${(error as Error).message}`); }
  if (!Array.isArray(value) || !value.length || value.length > LIMITS.screens) return wrong(`O arquivo deve ser uma lista com 1 a ${LIMITS.screens} telas.`);
  let nodes = 0;
  const walk = (item: unknown, where: string, depth: number): void => {
    if (!isItem(item)) return wrong(`${where}: cada elemento é um objeto.`);
    if (++nodes > LIMITS.nodes) wrong(`São mais de ${LIMITS.nodes} elementos.`);
    if (depth > LIMITS.depth) wrong(`${where}: há mais de ${LIMITS.depth} níveis de elementos.`);
    if (!TYPES.has(item.type as string)) wrong(`${where}: tipo “${String(item.type)}” não é aceito. Use ${[...TYPES].join(", ")}.`);
    const odd = Object.keys(item).find(k => !KEYS.has(k));
    if (odd) wrong(`${where}: “${odd}” não é um campo do elemento. Aparência e layout vão em props.`);
    if (item.path !== undefined && (item.type !== "vector" || typeof item.path !== "string" || !/^[\sMmLlHhVvCcSsQqTtAaZz0-9.,+\-eE]*$/.test(item.path))) wrong(`${where}: path é só o desenho de um vector.`);
    if (item.props !== undefined && !isItem(item.props)) wrong(`${where}: props é um objeto.`);
    insideOnly(item.props, where);
    if (item.children !== undefined) {
      if (item.type !== "frame" || !Array.isArray(item.children)) return wrong(`${where}: só um frame tem children, e ele é uma lista.`);
      item.children.forEach((child, i) => walk(child, `${where} > ${isItem(child) && typeof child.name === "string" ? child.name : i + 1}`, depth + 1));
    }
  };
  let left = 0;
  return value.map((screen, i) => {
    const name = isItem(screen) && typeof screen.name === "string" ? fileName(screen.name) : "";
    walk(screen, name || `Tela ${i + 1}`, 1);
    const { width, height } = screen;
    if (screen.type !== "frame" || !name) wrong(`Tela ${i + 1}: cada tela é um frame com name.`);
    for (const side of [width, height]) if (typeof side !== "number" || !(side >= 16 && side <= LIMITS.side)) wrong(`${name}: width e height são números entre 16 e ${LIMITS.side}.`);
    const placed = { ...screen, name: `${String(i + 1).padStart(2, "0")} ${name}`, x: left, y: 0, select: false };
    left += width + 100;
    return placed;
  });
}

export type Drawing = Readonly<{ state: "drawn"; images: readonly string[] }>
  /** `refused`: the file has to change. `failed`: nothing the AI writes would help. */
  | Readonly<{ state: "refused" | "failed" | "stopped"; detail: string }>;

const reference = new Map<string, string>();
/** How this installed version describes elements, for the prompt. Empty when it does not say. */
export async function figcraftReference(program: string, cwd: string, signal: AbortSignal): Promise<string> {
  if (!reference.has(program)) {
    const { stdout, status } = await supervise({ file: program, args: ["commands"], cwd, env: reducedEnvironment(), timeoutMs: 60_000, signal, maxBytes: 4_000_000 });
    if (status !== "exited") return "";
    reference.set(program, ["node.create", "node.set"].map(id => new RegExp(`^${id.replace(".", "\\.")}\\*? .*\\n((?:[ \\t].*\\n?)+)`, "m").exec(stdout.replaceAll("\r\n", "\n"))?.[1]?.trim() ?? "").filter(Boolean).join("\n\n").slice(0, 12_000));
  }
  return reference.get(program)!;
}

/** Draws `telas.json` of the folder and leaves the FigCraft file and one picture per screen beside it. */
export async function drawScreens(program: string, folder: string, signal: AbortSignal, timeoutMs = 180_000): Promise<Drawing> {
  const at = (name: string) => path.join(folder, name);
  if (lstatSync(folder, { throwIfNoEntry: false })?.isDirectory() !== true || !lstatSync(at(SOURCE), { throwIfNoEntry: false })?.isFile()) return { state: "refused", detail: `Falta o arquivo ${DESIGN_FOLDER}/${SOURCE}.` };
  let screens: Item[];
  try { screens = readScreens(readFileSync(at(SOURCE), "utf8")); } catch (error) { return { state: "refused", detail: (error as Error).message }; }
  const steps = at(".roteiro.json"), root = realpathSync.native(folder);
  const confined = ["--automation-read-root", root, "--automation-write-root", root];
  const run = (args: string[]) => supervise({ file: program, args, cwd: root, env: reducedEnvironment(), timeoutMs, signal, maxBytes: 1_000_000 });
  const said = (r: Readonly<{ stdout: string; stderr: string }>) => redactSecrets(`${r.stdout}\n${r.stderr}`.replaceAll(root, DESIGN_FOLDER).trim()).slice(-3000);
  const over = (r: Awaited<ReturnType<typeof run>>): Drawing | null => {
    if (!r.treeEnded) return { state: "failed", detail: "O FigCraft não terminou por completo." };
    if (r.status === "cancelled") return { state: "stopped", detail: "Interrompido por você." };
    if (r.status !== "exited") return { state: "failed", detail: r.status === "timeout" ? "O FigCraft demorou demais." : "O FigCraft não pôde ser iniciado." };
    if (r.exitCode === 2 || /unexpected argument|unrecognized subcommand/i.test(r.stderr)) return { state: "failed", detail: `Esta versão do FigCraft não aceita os comandos do Primorion. Atualize o FigCraft. ${said(r).slice(-300)}` };
    return null;
  };
  try {
    for (const old of [NATIVE, IMAGES]) rmSync(at(old), { recursive: true, force: true });
    writeFileSync(steps, JSON.stringify(screens.map(params => ({ command: "node.create", params }))));
    const drawn = await run(["run", steps, "--out", path.join(root, NATIVE), ...confined]);
    const broken = over(drawn);
    if (broken) return broken;
    if (drawn.exitCode !== 0 || !existsSync(at(NATIVE))) return { state: "refused", detail: said(drawn) || "O FigCraft recusou o desenho sem dizer o motivo." };
    // Exporting only accepts the limits in the versions that say so.
    const help = await run(["export", "--help"]);
    if (over(help)) return over(help)!;
    mkdirSync(at(IMAGES));
    const exported = await run(["export", path.join(root, NATIVE), "-o", path.join(root, IMAGES), "--format", "png", ...(help.stdout.includes("--automation-write-root") ? confined : [])]);
    const stuck = over(exported);
    if (stuck) return stuck;
    const images = readdirSync(at(IMAGES)).filter(f => f.toLowerCase().endsWith(".png")).sort();
    if (exported.exitCode !== 0 || images.length < screens.length) return { state: "failed", detail: `O FigCraft não gerou a imagem de todas as telas. ${said(exported).slice(-500)}` };
    return { state: "drawn", images };
  } finally { rmSync(steps, { force: true }); }
}
