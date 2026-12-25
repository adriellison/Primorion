/** Supervisor proofs, shared by the tests and by `scripts/verificar.ts` on the operator's computer. */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { reducedEnvironment, shellCommand, supervise } from "./supervisor.ts";

export type Case = Readonly<{ name: string; run: () => Promise<string> }>;
const fixture = fileURLToPath(new URL("../../../scripts/processos-de-teste.mjs", import.meta.url));
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
function expect(ok: boolean, message: string): asserts ok { if (!ok) throw new Error(message); }

async function inFolder(run: (folder: string) => Promise<string>): Promise<string> {
  const folder = mkdtempSync(path.join(tmpdir(), "harness verificação "));
  try { return await run(folder); } finally { try { rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* temp folder */ } }
}
const command = (folder: string, mode: string, extra: readonly string[] = []) =>
  ({ file: process.execPath, args: [fixture, mode, folder, ...extra], cwd: folder, env: reducedEnvironment(), timeoutMs: 60_000 });
const size = (folder: string, name: string) => { try { return statSync(path.join(folder, `${name}.beat`)).size; } catch { return 0; } };
async function running(folder: string, names: readonly string[]): Promise<void> {
  for (let i = 0; i < 400; i++) { if (names.every(n => size(folder, n) > 1)) return; await wait(50); }
  throw new Error("Os processos de teste não começaram a tempo.");
}
/** Looks at what the processes do, not at what the supervisor says. */
async function dead(folder: string, names: readonly string[]): Promise<void> {
  await wait(300);
  const before = names.map(n => size(folder, n));
  await wait(700);
  names.forEach((name, i) => {
    expect(size(folder, name) === before[i], `O processo “${name}” continuou vivo.`);
    const pid = Number(readFileSync(path.join(folder, `${name}.pid`), "utf8"));
    let alive = true;
    try { process.kill(pid, 0); } catch (error) { alive = (error as NodeJS.ErrnoException).code === "EPERM"; }
    expect(!alive, `O processo “${name}” (${pid}) ainda existe.`);
  });
}

export const supervisorCases: readonly Case[] = [
  { name: "Argumentos, acentos e saída chegam intactos", run: () => inFolder(async folder => {
    const args = ["com espaço", 'aspas "duplas"', "barra\\", 'c:\\pasta\\"x"\\', "%PATH%", "a&b|c>d<e^f", "$(x)`y`", "ação ✓", ""];
    const input = "primeira linha\nação ✓ 日本\n";
    const result = await supervise({ ...command(folder, "echo", args), input });
    expect(result.status === "exited" && result.exitCode === 0, `Não executou: ${result.stderr.slice(0, 600)}`);
    expect(result.stdout === JSON.stringify({ args, input }), "O programa recebeu argumentos ou texto diferentes.");
    expect(result.stderr === "canal de erro" && result.treeEnded, "A saída de erro se misturou ou se perdeu.");
    return `${args.length} argumentos conferidos`;
  }) },
  { name: "Saída volumosa não trava", run: () => inFolder(async folder => {
    const result = await supervise({ ...command(folder, "volume"), maxBytes: 8 * 1024 * 1024 });
    expect(result.exitCode === 0 && result.stdout.endsWith("FIM") && result.stdout.length === 48 * 65536 + 3 && result.stderr.length === 48 * 65536, "A saída veio incompleta.");
    return "6 MB";
  }) },
  { name: "Comando do projeto devolve o código de saída", run: () => inFolder(async folder => {
    const result = await supervise({ ...shellCommand(`"${process.execPath}" -e "console.log('a b'); process.exit(3)"`), cwd: folder, env: reducedEnvironment(), timeoutMs: 60_000 });
    expect(result.exitCode === 3 && result.stdout.trim() === "a b", `Código ${result.exitCode}: ${result.stderr.slice(0, 300)}`);
    return "código 3";
  }) },
  { name: "Interromper encerra pai, filho e neto", run: () => inFolder(async folder => {
    const abort = new AbortController();
    const work = supervise({ ...command(folder, "pai"), signal: abort.signal });
    try { await running(folder, ["pai", "filho", "neto"]); } finally { abort.abort(); }
    const result = await work;
    expect(result.status === "cancelled" && result.treeEnded, "O supervisor não confirmou o encerramento.");
    await dead(folder, ["pai", "filho", "neto"]);
    return "3 processos encerrados";
  }) },
  { name: "Tempo esgotado encerra a árvore", run: () => inFolder(async folder => {
    const result = await supervise({ ...command(folder, "pai"), timeoutMs: 6000 });
    expect(result.status === "timeout" && result.treeEnded, "O tempo limite não encerrou a execução.");
    await running(folder, ["pai", "filho", "neto"]); // The files prove that all three had started.
    await dead(folder, ["pai", "filho", "neto"]);
    return "3 processos encerrados";
  }) },
  { name: "Processo abandonado pelo pai também encerra", run: () => inFolder(async folder => {
    const result = await supervise(command(folder, "abandona"));
    expect(result.status === "exited" && result.leftovers > 0, "O teste não deixou processo abandonado.");
    await running(folder, ["filho"]);
    await dead(folder, ["filho"]);
    return "órfão encerrado";
  }) },
  ...(process.platform === "win32" ? [{ name: "Se o Primorion cair, os processos caem junto", run: () => inFolder(async folder => {
    const script = path.join(folder, "harness.mjs");
    writeFileSync(script, `import { supervise } from ${JSON.stringify(pathToFileURL(fileURLToPath(new URL("./supervisor.ts", import.meta.url))).href)};
await supervise(${JSON.stringify({ file: process.execPath, args: [fixture, "pai", folder], cwd: folder, timeoutMs: 60_000 }).slice(0, -1)}, env: process.env });`);
    const harness = spawn(process.execPath, [script], { stdio: "ignore", windowsHide: true });
    try { await running(folder, ["pai", "filho", "neto"]); } finally { harness.kill("SIGKILL"); }
    await wait(1500);
    await dead(folder, ["pai", "filho", "neto"]);
    expect(existsSync(script), "A pasta de teste sumiu.");
    return "3 processos encerrados";
  }) }] : []),
];
