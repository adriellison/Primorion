/**
 * What is installed on this computer and whether it is good enough. Versions
 * come from fixed `--version` calls. Installing is a click of the person, in a window they can see: `installer.ts`.
 */
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { cpus, homedir, tmpdir, totalmem } from "node:os";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import type { Availability } from "../core/runs/real-executor.ts";
import { claudeEnvironment } from "../execution/claude-code/claude-cli.ts";
import { codexEnvironment } from "../execution/codex/codex-cli.ts";
import { geminiProbe, readGeminiProbe } from "../execution/gemini/gemini-cli.ts";
import { opencodeProbe, readOpencodeProbe } from "../execution/opencode/opencode-cli.ts";
import { codexProbe, linuxPlaces, readProbe, wslTarget } from "../execution/codex/wsl.ts";
import { reducedEnvironment } from "../execution/supervisor/supervisor.ts";
import { locateFigcraft } from "../integrations/figcraft/figcraft.ts";
import { redactSecrets } from "../telemetry/secrets.ts";
import { ADMIN, POWERSHELL, runSteps, TERMINAL, UBUNTU, windowsTerminal, type Step, type Terminal } from "./installer.ts";
export type { Step };

/** Without `essential` nothing starts; one `agent` is enough; the rest depends on the work. */
export type ToolGroup = "essential" | "agent" | "local" | "recommended" | "helpful" | "project";
type Tool = Readonly<{
  command: string; name: string; group: ToolGroup; purpose: string; site: string;
  args?: readonly string[]; minimum?: string; why?: string; update?: string; pack?: string; windowsOnly?: true;
  /** Only works after the computer restarts. */
  restart?: true;
  /** The commands ask for a folder of the person: they are only shown. */
  byHand?: true;
  /** Commands of the official page, in order. Without them, only the page is offered. */
  install?: Readonly<{ windows?: readonly Step[]; linux?: readonly Step[] }>;
}>;
/** On Windows, Codex works in the Linux of WSL. Its own page installs it this way. */
const CODEX_WSL: readonly Step[] = [
  { where: UBUNTU, command: "sudo apt update && sudo apt install -y bubblewrap curl", note: "O bubblewrap é o que prende o Codex à pasta de trabalho. Pede a sua senha do Ubuntu." },
  { where: UBUNTU, command: "curl -fsSL https://chatgpt.com/codex/install.sh | sh", note: "É outro programa, separado do Codex do Windows. Depois, feche e abra o terminal do Ubuntu." },
  { where: UBUNTU, command: "codex login", note: "Abre o navegador para você entrar na conta. Se ele não abrir, use codex login --device-auth." },
];
/** From the official installation page. Bubblewrap is ours: it is what holds it to the working folder. */
const GEMINI: readonly Step[] = [
  { where: UBUNTU, command: "sudo apt update && sudo apt install -y bubblewrap curl", note: "O bubblewrap é o que prende o Gemini à pasta de trabalho. Pede a sua senha do Ubuntu." },
  { where: UBUNTU, command: "curl -fsSL https://antigravity.google/cli/install.sh | bash", note: "É o Antigravity CLI, do Google. O antigo Gemini CLI não aceita mais contas pessoais. Depois, feche e abra o terminal do Ubuntu." },
  { where: UBUNTU, command: "agy login", note: "Entra na sua conta do Google." },
];
/** From the official installation page, plus the bubblewrap that holds it to the working folder. No account: it uses the free models. */
const OPENCODE: readonly Step[] = [
  { where: UBUNTU, command: "sudo apt update && sudo apt install -y bubblewrap curl", note: "O bubblewrap é o que prende o opencode à pasta de trabalho. Pede a sua senha do Ubuntu." },
  { where: UBUNTU, command: "curl -fsSL https://opencode.ai/install | bash", note: "Não precisa de conta: o Primorion usa os modelos gratuitos." },
];
const DOCKER: readonly Step[] = [
  { where: UBUNTU, command: "curl -fsSL https://get.docker.com -o get-docker.sh", note: "Baixa o instalador rápido oficial. O Docker o indica para desenvolvimento e testes, não para servidores." },
  { where: UBUNTU, command: "sudo sh get-docker.sh", note: "Pede a sua senha do Ubuntu." },
];
/** The engine exists but refuses this user. `linux` is the distribution that was asked. */
const dockerAccess = (linux: string): readonly Step[] => [
  { where: UBUNTU, command: "sudo usermod -aG docker $USER", note: "Deixa o seu usuário usar o Docker sem senha. Dentro do Linux, isso equivale a dar a ele poder de administrador." },
  ...(/^[\w.-]+$/.test(linux) ? [{ where: POWERSHELL, command: `wsl --terminate ${linux}`, note: `Fecha o ${linux} para a mudança valer. Feche antes o que estiver rodando nele.` }] : []),
];
const TOOLS: readonly Tool[] = [
  { command: "node", name: "Node.js", group: "essential", purpose: "É o que faz o Primorion rodar.", site: "https://nodejs.org/en/download", minimum: "22.18.0", why: "O Primorion não abre em versões anteriores.", install: { windows: [{ where: POWERSHELL, command: "winget install OpenJS.NodeJS.LTS", note: "Atalho pelo instalador do Windows. Na página oficial há também o instalador para baixar." }] } },
  { command: "git", name: "Git", group: "essential", purpose: "Guarda cada versão do trabalho e mostra o que mudou.", site: "https://git-scm.com/downloads", minimum: "2.45.1", why: "Versões anteriores têm uma falha grave ao clonar repositórios (CVE-2024-32002).", install: { windows: [{ where: POWERSHELL, command: "winget install --id Git.Git -e --source winget" }], linux: [{ where: TERMINAL, command: "sudo apt update" }, { where: TERMINAL, command: "sudo apt install git" }] } },
  { command: "claude", name: "Claude Code", group: "agent", purpose: "IA da Anthropic. Planeja, escreve e revisa.", site: "https://code.claude.com/docs/en/setup", update: "claude update", pack: "@anthropic-ai/claude-code", install: { windows: [{ where: POWERSHELL, command: "irm https://claude.ai/install.ps1 | iex" }, { where: POWERSHELL, command: "claude auth login", note: "Abre o navegador para você entrar na conta." }], linux: [{ where: TERMINAL, command: "curl -fsSL https://claude.ai/install.sh | bash" }, { where: TERMINAL, command: "claude auth login", note: "Abre o navegador para você entrar na conta." }] } },
  { command: "codex", name: "Codex", group: "agent", purpose: "IA da OpenAI. Planeja, escreve e revisa.", site: "https://developers.openai.com/codex/cli", update: "npm install -g @openai/codex@latest", pack: "@openai/codex", install: { windows: CODEX_WSL, linux: [{ where: TERMINAL, command: "npm install -g @openai/codex" }, { where: TERMINAL, command: "codex login", note: "Abre o navegador para você entrar na conta." }] } },
  { command: "agy", name: "Gemini", group: "agent", purpose: "IA do Google, pelo Antigravity CLI. Planeja, escreve e revisa.", site: "https://antigravity.google/docs/cli/overview", update: "agy update", install: { windows: GEMINI, linux: GEMINI } },
  { command: "opencode", name: "opencode", group: "agent", purpose: "Agente com modelos gratuitos, sem conta. Planeja, escreve e revisa.", site: "https://opencode.ai/docs", update: "opencode upgrade", install: { windows: OPENCODE, linux: OPENCODE } },
  { command: "ollama", name: "Ollama", group: "local", purpose: "Roda modelos de IA no seu próprio computador, sem conta e sem enviar o código para fora.", site: "https://ollama.com/download", install: { linux: [{ where: TERMINAL, command: "curl -fsSL https://ollama.com/install.sh | sh" }] } },
  { command: "wsl", name: "WSL", group: "recommended", purpose: "Um Linux dentro do Windows. É onde o Docker roda.", site: "https://learn.microsoft.com/windows/wsl/install", update: "wsl --update", windowsOnly: true, restart: true, install: { windows: [{ where: ADMIN, command: "wsl --install", note: "Instala o WSL e o Ubuntu. Depois, reinicie o computador." }] } },
  { command: "docker", name: "Docker", group: "recommended", purpose: "Cria um computador Linux descartável. Vai rodar os testes sem tocar no seu.", site: "https://docs.docker.com/engine/install/ubuntu/", install: { windows: DOCKER, linux: DOCKER } },
  { command: "WindowsSandbox", name: "Windows Sandbox", group: "recommended", purpose: "Um Windows descartável. Vai testar scripts que mexem no próprio Windows.", site: "https://learn.microsoft.com/windows/security/application-security/application-isolation/windows-sandbox/", args: [], windowsOnly: true, restart: true, install: { windows: [{ where: ADMIN, command: 'Enable-WindowsOptionalFeature -FeatureName "Containers-DisposableClientVM" -All -Online', note: "Já vem no Windows; isto só ativa. Reinicie quando ele pedir. Precisa de Windows Pro ou Enterprise e virtualização ligada na BIOS." }] } },
  { command: "dbflux", name: "DBFlux", group: "helpful", purpose: "Abre bancos de dados para você ver tabelas e fazer consultas.", site: "https://dbflux.dev/" },
  { command: "figcraft-cli", name: "FigCraft", group: "helpful", purpose: "Desenha telas. É onde a etapa de design do fluxo cria as telas do seu projeto.", site: "https://github.com/storytold/figcraft" },
  { command: "playwright", name: "Playwright", group: "project", purpose: "Abre um navegador e testa as telas sozinho, como uma pessoa usaria.", site: "https://playwright.dev/docs/intro", args: [], byHand: true, install: { windows: [{ where: POWERSHELL, command: "npm init playwright@latest", note: "Rode dentro da pasta do seu projeto. Ele pergunta o que criar e baixa os navegadores de teste." }], linux: [{ where: TERMINAL, command: "npm init playwright@latest", note: "Rode dentro da pasta do seu projeto. Ele pergunta o que criar e baixa os navegadores de teste." }] } },
  { command: "npm", name: "npm", group: "project", purpose: "Projetos em JavaScript. Vem com o Node.js.", site: "https://nodejs.org/en/download", pack: "npm" },
  { command: "pnpm", name: "pnpm", group: "project", purpose: "Projetos em JavaScript que usam pnpm.", site: "https://pnpm.io/installation", pack: "pnpm", install: { windows: [{ where: POWERSHELL, command: "npm install -g pnpm@latest" }], linux: [{ where: TERMINAL, command: "npm install -g pnpm@latest" }] } },
  { command: "dotnet", name: ".NET", group: "project", purpose: "Projetos em C#.", site: "https://dotnet.microsoft.com/download", install: { windows: [{ where: POWERSHELL, command: "winget install Microsoft.DotNet.SDK.10" }] } },
  { command: "python", name: "Python", group: "project", purpose: "Projetos e scripts em Python.", site: "https://www.python.org/downloads/" },
  { command: "uv", name: "uv", group: "project", purpose: "Projetos em Python que usam uv.", site: "https://docs.astral.sh/uv/", install: { windows: [{ where: POWERSHELL, command: 'powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"' }], linux: [{ where: TERMINAL, command: "curl -LsSf https://astral.sh/uv/install.sh | sh" }] } },
  { command: "go", name: "Go", group: "project", purpose: "Projetos em Go.", site: "https://go.dev/dl/", args: ["version"] },
  { command: "cargo", name: "Rust", group: "project", purpose: "Projetos em Rust.", site: "https://rustup.rs", install: { linux: [{ where: TERMINAL, command: "curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh" }] } },
];

export function compareVersions(a: string, b: string): number {
  const [x, y] = [a, b].map(v => (v.match(/\d+/g) ?? []).map(Number));
  for (let i = 0; i < Math.max(x!.length, y!.length); i++) if ((x![i] ?? 0) !== (y![i] ?? 0)) return (x![i] ?? 0) - (y![i] ?? 0);
  return 0;
}
const isFolder = (folder: string) => { try { return statSync(folder).isDirectory(); } catch { return false; } };
const isFile = (file: string) => { try { return statSync(file).isFile(); } catch { return false; } };
function locate(command: string): string | null {
  const folders = (process.env.PATH ?? process.env.Path ?? "").split(path.delimiter).filter(p => path.isAbsolute(p));
  const extensions = process.platform === "win32" ? [".exe", ".cmd", ".bat", ".ps1"] : [""];
  for (const folder of folders) for (const extension of extensions) if (isFile(path.join(folder, command + extension))) return path.join(folder, command + extension);
  return null;
}
type Output = Readonly<{ ok: boolean; text: string }>;
/** “Parar os agentes” ended the work, or does not let it begin. */
export class Interrupted extends Error { constructor() { super("Tudo está parado. Clique em “Voltar a trabalhar” no topo da tela."); } }
/** Ends a program and what it started. `group`: it was started as the head of its own process group. */
function end(child: ChildProcess, group: boolean): void {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === "win32") {
    // By the tree first: once the parent is gone, Windows no longer knows who its children were.
    execFile(path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe"), ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, timeout: 10_000 }, () => child.kill("SIGKILL"));
  } else if (group) try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); }
  else child.kill();
}
/** Answers only when the program is really over, also when it was interrupted. */
const run = (file: string, args: readonly string[], env: NodeJS.ProcessEnv, timeout: number, signal: AbortSignal, input = "") => new Promise<Output>((done, refuse) => {
  if (signal.aborted) return refuse(new Interrupted());
  const parts: string[] = ["", ""];
  let problem = "", child: ChildProcess;
  // Never through a shell, so a wrapper such as `.cmd` is refused instead of interpreted.
  try { child = spawn(file, [...args], { cwd: tmpdir(), env, windowsHide: true, detached: process.platform !== "win32", stdio: "pipe" }); }
  catch (error) { return done({ ok: false, text: (error as Error).message }); }
  const stop = (why: string) => { problem ||= why; end(child, true); };
  const timer = setTimeout(() => stop("O programa demorou demais para responder."), timeout), abort = () => stop("Interrompido.");
  signal.addEventListener("abort", abort, { once: true });
  [child.stdout!, child.stderr!].forEach((stream, i) => { stream.setEncoding("utf8"); stream.on("data", (chunk: string) => { parts[i] += chunk; if (parts[i]!.length > 1_000_000) stop("O programa respondeu texto demais."); }); });
  const over = (ok: boolean) => {
    clearTimeout(timer); signal.removeEventListener("abort", abort);
    if (signal.aborted) refuse(new Interrupted()); else done({ ok, text: parts.join("\n").replaceAll("\0", "").trim() || problem });
  };
  child.once("error", error => { problem ||= error.message; if (!child.pid) over(false); });
  child.once("close", code => over(code === 0 && !problem));
  // A program that waits for input gets its end at once instead of holding the test.
  child.stdin!.on("error", () => {}).end(input);
});
const ENV = () => ({ ...reducedEnvironment(/^$/), WSL_UTF8: "1", DOTNET_NOLOGO: "1", DOTNET_CLI_TELEMETRY_OPTOUT: "1" });

export const VERIFIABLE = ["claude", "codex", "gemini", "opencode"] as const;
export type Verifiable = (typeof VERIFIABLE)[number];
export type Testable = Verifiable | "docker";
/** The program of each one, as the lists below name it. */
const COMMAND_OF: Readonly<Record<Verifiable, string>> = { claude: "claude", codex: "codex", gemini: "agy", opencode: "opencode" };
/** On Windows, these work in the Linux of WSL. */
const IN_LINUX: readonly string[] = ["codex", "agy", "opencode"];
const keyOf = (command: string) => VERIFIABLE.find(v => COMMAND_OF[v] === command);
type Tested = Readonly<{ ok: boolean; detail: string; at: number }>;
type Verification = Readonly<{ tool: Verifiable; running: boolean; ok: boolean | null; lines: readonly string[]; at: number }>;
export const INSTALL_KINDS = ["install", "update", "login", "fix"] as const;
export type InstallKind = (typeof INSTALL_KINDS)[number];
/** What the window is doing. `checking`: it ended, and the Primorion is looking whether the tool is really there. */
type Installation = Readonly<{ tool: string; name: string; kind: InstallKind; state: "running" | "checking" | "done" | "failed"; step: number; steps: readonly Step[]; restart: boolean; detail: string; at: number }>;
type Release = Readonly<{ version: string; security: boolean }>;
type Real = Availability & Readonly<{ claude: Availability; codex: Availability; gemini: Availability; opencode: Availability }>;
type Hardware = Readonly<{ memoryGb: number; processor: string; cores: number; card: Readonly<{ name: string; memoryGb: number }> | null }>;
/** Models that write code, by download size. From the Ollama library as reported in the second half of 2026. */
const MODELS = [["qwen2.5-coder:3b", 1.9], ["qwen3.5:9b", 6.6], ["qwen2.5-coder:14b", 9], ["gpt-oss:20b", 14], ["qwen3-coder:30b", 19]] as const;
/** The largest model that fits with room to work: on the graphics card it answers fast; in the common memory, slowly. */
export function suggestModel(hardware: Pick<Hardware, "memoryGb" | "card">) {
  const fits = (room: number) => MODELS.findLast(([, size]) => size * 1.14 <= room);
  const fast = hardware.card ? fits(hardware.card.memoryGb) : undefined;
  // Six gigabytes stay for the system and the open programs.
  const model = fast ?? fits(hardware.memoryGb - 6);
  return model ? { model: model[0], sizeGb: model[1], fast: !!fast } : null;
}
/**
 * Asked inside the WSL, through standard input so that no Windows quoting touches it. The programs of Windows that show up
 * there are taken out first: they would hide the one of Linux with the same name.
 */
export const linuxProbe = (windows?: string) => `${linuxPlaces(windows)}for d in "$HOME/.opencode/bin" /snap/bin "$HOME/.cargo/bin" "$HOME/.dotnet" /usr/local/go/bin; do [ -d "$d" ] && PATH="$PATH:$d"; done
. /etc/os-release 2>/dev/null; echo "@system|$PRETTY_NAME"
for c in node git claude codex agy opencode ollama docker npm pnpm dotnet python3 uv go cargo; do
  f=$(command -v "$c" 2>/dev/null) || continue
  a=--version; [ "$c" = go ] && a=version
  echo "@$c|$f|$(timeout 10 "$c" "$a" 2>/dev/null </dev/null | head -n 1)"
done
`;
const versionIn = (text: string) => /\d+\.\d+(?:\.\d+)?(?:\.windows\.\d+|\.\d+)*/.exec(text)?.[0] ?? null;
/** One Linux of WSL. `system` is its own name and version, known only after it was opened. */
type Distro = Readonly<{ name: string; standard: boolean; running: boolean; wsl: string; system: string | null }>;
type System = "Windows" | "Linux" | "macOS";
type Seen = Readonly<{ file: string; version: string | null }>;
type Options = Readonly<{ platform?: NodeJS.Platform; clock: () => number; programs: () => Readonly<Record<Verifiable, string | null>>; scripts?: Readonly<Record<Verifiable, string>>; fetch?: typeof fetch; /** “Parar os agentes” is on: no program starts and nothing is asked on the internet. */ paused?: () => boolean; /** Null: this computer cannot open the window, so the commands are only shown. */ terminal?: Terminal | null }>;
const script = (name: string) => fileURLToPath(new URL(`../../scripts/${name}`, import.meta.url));

export class Environment {
  private readonly options: Options;
  /** Everything in progress listens to this one. A stop replaces it only after all of it ended. */
  private work = new AbortController();
  private readonly jobs = new Set<Promise<unknown>>();
  private closed = false;
  private readonly found = new Map<string, Seen>();
  /** The Linux inside Windows. It is only read when it is already open or the operator asks: opening it takes memory. */
  private readonly inside = new Map<string, Seen>();
  private wsl: Readonly<{ state: "none" | "closed" | "read" | "failed"; name: string; at: number | null }> = { state: "none", name: "", at: null };
  private distros: readonly Distro[] = [];
  /** The distribution that the known programs came from. */
  private source = "";
  private readonly windows: boolean;
  private readonly tests = new Map<Testable, Tested>();
  /** Newest version known for a tool, given the installed one. Null when the site does not follow that line. */
  private readonly releases = new Map<string, (version: string, system: System) => Release | null>();
  private checking: Promise<void> | null = null;
  private child: ChildProcess | null = null;
  private verification: Verification | null = null;
  private hardware: Hardware | null = null;
  private installation: Installation | null = null;
  private readonly terminal: Terminal | null;
  private winget = false;
  private refused = false;
  private checkedAt: number | null = null;
  private releasesAt: number | null = null;
  constructor(options: Options) { this.options = options; this.windows = (options.platform ?? process.platform) === "win32"; this.terminal = options.terminal !== undefined ? options.terminal : this.windows ? windowsTerminal : null; }

  /** The only door for anything that starts a program or goes to the internet. */
  private start<T>(job: () => Promise<T>): Promise<T> {
    if (this.closed || this.work.signal.aborted || this.options.paused?.()) return Promise.reject(new Interrupted());
    const work = job();
    this.jobs.add(work);
    const forget = () => { this.jobs.delete(work); };
    work.then(forget, forget);
    return work;
  }
  /** Ends every check, test, search and verification in progress, and answers when they are over. What was not proved stays unproved. */
  async stop(): Promise<void> {
    this.work.abort();
    const child = this.child;
    if (child) {
      const ended = new Promise<void>(done => child.once("close", () => done()));
      end(child, false);
      await ended;
    }
    await Promise.allSettled(this.jobs);
    if (!this.closed) this.work = new AbortController();
  }

  /** Looks again for every tool, one at a time so a slow computer is not flooded. */
  check(openLinux = false): Promise<void> {
    return this.checking ??= this.start(() => this.look().then(() => this.lookInside(openLinux))).finally(() => { this.checking = null; });
  }
  private async look(): Promise<void> {
    const programs = this.options.programs();
    this.winget = locate("winget") !== null;
    for (const tool of TOOLS) {
      if (this.work.signal.aborted) throw new Interrupted();
      const system = tool.command === "WindowsSandbox" ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsSandbox.exe") : "";
      if (tool.command === "playwright") {
        // It lives in each project; what the computer keeps is its browsers.
        const browsers = path.join(process.platform === "win32" ? process.env.LOCALAPPDATA ?? homedir() : path.join(homedir(), ".cache"), "ms-playwright");
        const file = locate("playwright") ?? (isFolder(browsers) ? browsers : null);
        if (file) this.found.set(tool.command, { file, version: null }); else this.found.delete(tool.command);
        continue;
      }
      const file = tool.command === "node" ? process.execPath : system ? (isFile(system) ? system : null) : (tool.command === "claude" || (tool.command === "codex" && !this.windows) ? programs[tool.command] : null) ?? (tool.command === "figcraft-cli" ? locateFigcraft() : locate(tool.command));
      if (!file) { this.found.delete(tool.command); continue; }
      const version = tool.command === "node" ? process.versions.node : await this.version(tool, file);
      // Windows ships a fake Python that only opens the store.
      if (version === null && /[\\/]WindowsApps[\\/]/i.test(file) && tool.command === "python") this.found.delete(tool.command); else this.found.set(tool.command, { file, version });
    }
    const processor = cpus(), smi = locate("nvidia-smi");
    const card = smi ? /^(.+),\s*(\d+)\s*$/m.exec((await run(smi, ["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"], ENV(), 15_000, this.work.signal)).text) : null;
    this.hardware = { memoryGb: Math.round(totalmem() / 2 ** 30), processor: processor[0]?.model.trim() ?? "", cores: processor.length, card: card ? { name: card[1]!.trim(), memoryGb: Math.round(Number(card[2]) / 1024) } : null };
    this.checkedAt = this.options.clock();
  }
  private async version(tool: Tool, file: string): Promise<string | null> {
    if (tool.args?.length === 0) return null;
    // A wrapper installed by npm: the version is in the package beside it.
    if (/\.(cmd|bat|ps1)$/i.test(file)) {
      if (tool.pack) try { return String(JSON.parse(readFileSync(path.join(path.dirname(file), "node_modules", ...tool.pack.split("/"), "package.json"), "utf8")).version); } catch { /* unknown */ }
      return null;
    }
    const output = await run(file, tool.args ?? ["--version"], ENV(), 15_000, this.work.signal);
    return output.ok ? versionIn(output.text) : null;
  }
  private standard(): string { return this.distros.find(d => d.standard)?.name ?? ""; }
  private async lookInside(open: boolean): Promise<void> {
    const wsl = this.windows ? locate("wsl") : null;
    const names = async (args: string[]) => { const o = await run(wsl!, ["--list", "--quiet", ...args], ENV(), 20_000, this.work.signal); return o.ok ? o.text.split(/\r?\n/).map(l => l.trim()).filter(Boolean) : []; };
    const names_ = wsl ? await names([]) : [];
    if (!wsl || !names_.length) { this.inside.clear(); this.source = ""; this.distros = []; this.wsl = { state: "none", name: "", at: null }; return; }
    const table = await run(wsl, ["--list", "--verbose"], ENV(), 20_000, this.work.signal);
    const rows = table.text.split(/\r?\n/).flatMap(l => { const m = /^\s*(\*?)\s*(\S+)\s+.*?(\d)\s*$/.exec(l); return m ? [{ name: m[2]!, standard: m[1] === "*", wsl: m[3]! }] : []; });
    // The asterisk marks the default. Without it, nothing is opened by guess.
    const name = rows.find(r => r.standard)?.name ?? (names_.length === 1 ? names_[0]! : "");
    if (!name) { this.inside.clear(); this.source = ""; this.distros = []; this.wsl = { state: "failed", name: "WSL", at: null }; return; }
    const running = await names(["--running"]);
    const found: Distro[] = [];
    // Docker Desktop keeps its own, which nobody works in.
    for (const row of rows.filter(r => !r.name.startsWith("docker-desktop"))) {
      const live = running.includes(row.name), known = this.distros.find(d => d.name === row.name)?.system ?? null;
      const asked = open || live ? await run(wsl, ["-d", row.name, "-e", "cat", "/etc/os-release"], ENV(), 60_000, this.work.signal) : null;
      found.push({ ...row, running: live || !!asked?.ok, system: (asked?.ok && /^PRETTY_NAME="?([^"\n]+)/m.exec(asked.text)?.[1]) || known });
    }
    this.distros = found;
    if (!open && !running.includes(name)) { // What was read before is still shown, with the time it was read, unless the default is another one now.
      if (this.source !== name) { this.inside.clear(); this.wsl = { state: "closed", name, at: null }; } else this.wsl = { ...this.wsl, state: "closed" };
      return;
    }
    const output = await run(wsl, ["-d", name, "-e", "sh", "-s"], ENV(), 90_000, this.work.signal, linuxProbe());
    const lines = output.text.split(/\r?\n/).filter(l => l.startsWith("@")).map(l => l.slice(1).split("|"));
    if (!lines.length) { this.inside.clear(); this.source = ""; this.wsl = { state: "failed", name, at: null }; return; }
    this.inside.clear();
    for (const [command, file, text = ""] of lines) if (command !== "system" && file) this.inside.set(command === "python3" ? "python" : command!, { file, version: versionIn(text) });
    this.wsl = { state: "read", name: lines.find(l => l[0] === "system")?.[1] || name, at: this.options.clock() };
    this.source = name;
  }

  /** Free of quota: asks the tool itself whether the account is connected, or whether the engine answers. */
  test(tool: Testable): Promise<Tested> {
    return this.start(async () => {
      const tested = { ...await this.answer(tool), at: this.options.clock() };
      this.tests.set(tool, tested);
      return tested;
    });
  }
  private async answer(tool: Testable): Promise<Readonly<{ ok: boolean; detail: string }>> {
    const { signal } = this.work;
    if (tool === "docker") {
      const docker = locate("docker"), wsl = this.windows ? locate("wsl") : null;
      const ask = ["version", "--format", "{{.Server.Version}}"];
      if (!docker && !wsl) return { ok: false, detail: "Não encontrei o Docker nem o WSL neste computador." };
      const output = docker ? await run(docker, ask, ENV(), 60_000, signal) : await run(wsl!, [...(this.standard() ? ["-d", this.standard()] : []), "-e", "docker", ...ask], ENV(), 60_000, signal);
      const where = docker ? "neste computador" : "dentro do WSL";
      this.refused = !output.ok && /permission denied/i.test(output.text);
      if (output.ok) return { ok: true, detail: `Versão ${/[\d.]+/.exec(output.text)?.[0] ?? "desconhecida"}, funcionando ${where}.` };
      if (this.refused) return { ok: false, detail: `O Docker existe ${where}, mas pede senha de administrador. Falta liberar o seu usuário.` };
      if (/not found|no such file|ENOENT/i.test(output.text)) return { ok: false, detail: `Não encontrei o Docker ${where}.` };
      return { ok: false, detail: `O Docker existe ${where}, mas não respondeu. Ele pode estar desligado.` };
    }
    if (tool === "codex" && this.windows) {
      const wsl = locate("wsl"), where = this.standard() || "Ubuntu";
      const probe = wsl ? readProbe((await run(wsl, ["-e", "sh", "-s"], ENV(), 90_000, signal, codexProbe(true))).text) : null;
      if (!probe) return { ok: false, detail: "O Codex roda dentro do Ubuntu (WSL), que não respondeu." };
      await this.lookInside(true);
      if (!probe.program) return { ok: false, detail: `Não encontrei o Codex dentro do ${where}. O do Windows não serve: ele só funciona lendo o disco inteiro.` };
      return probe.signedIn ? { ok: true, detail: `Conta conectada no ${where}.` } : { ok: false, detail: `O Codex do ${where} está sem conta. No terminal do Ubuntu, rode codex login.` };
    }
    if (tool === "gemini") {
      const wsl = this.windows ? locate("wsl") : null, where = this.windows ? this.standard() || "Ubuntu" : "Linux";
      const probe = this.windows && !wsl ? null : readGeminiProbe((await run(wsl ?? "/bin/sh", wsl ? ["-e", "sh", "-s"] : ["-s"], ENV(), 90_000, signal, geminiProbe())).text);
      if (!probe) return { ok: false, detail: "O Gemini roda dentro do Ubuntu (WSL), que não respondeu." };
      if (this.windows) await this.lookInside(true);
      if (!probe.program) return { ok: false, detail: `Não encontrei o Antigravity CLI (agy) dentro do ${where}. O antigo Gemini CLI não serve.` };
      if (!probe.bubblewrap) return { ok: false, detail: `Falta o bubblewrap no ${where}. No terminal do Ubuntu, rode sudo apt install -y bubblewrap.` };
      return probe.signedIn ? { ok: true, detail: `Conta conectada no ${where}.` } : { ok: false, detail: `O Gemini do ${where} está sem conta. No terminal do Ubuntu, rode agy login.` };
    }
    if (tool === "opencode") {
      const wsl = this.windows ? locate("wsl") : null, where = this.windows ? this.standard() || "Ubuntu" : "Linux";
      const probe = this.windows && !wsl ? null : readOpencodeProbe((await run(wsl ?? "/bin/sh", wsl ? ["-e", "sh", "-s"] : ["-s"], ENV(), 90_000, signal, opencodeProbe())).text);
      if (!probe) return { ok: false, detail: "O opencode roda dentro do Ubuntu (WSL), que não respondeu." };
      if (this.windows) await this.lookInside(true);
      if (!probe.program) return { ok: false, detail: `Não encontrei o opencode dentro do ${where}.` };
      return probe.bubblewrap ? { ok: true, detail: `Instalado no ${where}. Não precisa de conta.` } : { ok: false, detail: `Falta o bubblewrap no ${where}. No terminal do Ubuntu, rode sudo apt install -y bubblewrap.` };
    }
    const file = this.options.programs()[tool];
    const name = tool === "claude" ? "Claude Code" : "Codex";
    if (!file) return { ok: false, detail: `Não encontrei o ${name} neste computador.` };
    if (tool === "codex") return (await run(file, ["login", "status"], codexEnvironment(), 60_000, signal)).ok ? { ok: true, detail: "Conta conectada." } : { ok: false, detail: "Sem conta conectada. No terminal, rode codex login." };
    const output = await run(file, ["auth", "status", "--json"], claudeEnvironment(), 60_000, signal);
    let connected = false;
    try { connected = JSON.parse(output.text.slice(output.text.indexOf("{"), output.text.lastIndexOf("}") + 1)).loggedIn === true; } catch { /* not connected */ }
    return connected ? { ok: true, detail: "Conta conectada." } : { ok: false, detail: "Sem conta conectada. No terminal, rode claude e entre na sua conta." };
  }

  /** Runs the same verification script as the terminal. It ends by using a little of the account quota. */
  verify(tool: Verifiable): Verification {
    if (this.closed || this.work.signal.aborted || this.options.paused?.()) throw new Interrupted();
    if (this.verification?.running) return this.verification;
    const lines: string[] = [];
    let rest = "";
    const child = spawn(process.execPath, [(this.options.scripts ?? { claude: script("verificar.ts"), codex: script("verificar-codex.ts"), gemini: script("verificar-gemini.ts"), opencode: script("verificar-opencode.ts") })[tool]], { cwd: fileURLToPath(new URL("../../", import.meta.url)), windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    this.child = child;
    const at = this.options.clock();
    const publish = (running: boolean, ok: boolean | null) => { this.verification = { tool, running, ok, lines: lines.slice(-40), at }; };
    const read = (chunk: string) => {
      const parts = (rest + chunk).split("\n");
      rest = parts.pop()!;
      // `\r` rewrites the line on a terminal; only the last text counts.
      lines.push(...parts.map(l => redactSecrets(l.trimEnd().split("\r").pop()!.trim()).slice(0, 400)).filter(l => l && !/ExperimentalWarning|--trace-warnings/.test(l)));
      publish(true, null);
    };
    for (const stream of [child.stdout, child.stderr]) { stream.setEncoding("utf8"); stream.on("data", read); }
    child.once("error", error => { lines.push(error.message); this.child = null; publish(false, false); });
    const { signal } = this.work;
    child.once("close", code => { if (rest.trim()) read("\n"); if (signal.aborted && !this.closed) lines.push("Interrompida por “Parar os agentes”."); this.child = null; publish(false, code === 0); });
    publish(true, null);
    return this.verification!;
  }

  /** The steps of one click. Empty: this tool has none here, and the page only shows its site. */
  private plan(tool: Tool, kind: InstallKind): readonly Step[] {
    if (tool.byHand) return [];
    const steps = this.steps(tool), there = this.windows && IN_LINUX.includes(tool.command);
    if (kind === "login") return steps.filter(s => / login$/.test(s.command));
    if (kind === "fix") return tool.command === "docker" && this.refused ? dockerAccess(this.windows ? this.standard() : "") : [];
    if (kind === "install") return steps;
    const command = this.updateOf(tool);
    return command ? [{ where: there ? UBUNTU : this.windows ? POWERSHELL : TERMINAL, command }] : [];
  }
  private updateOf(tool: Tool): string | null {
    return this.windows && IN_LINUX.includes(tool.command) ? tool.command === "opencode" ? tool.update! : `${tool.command} update` : tool.update ?? null;
  }
  /** Opens the window and follows it. What decides at the end is finding the tool, not what the window said. */
  install(command: string, kind: InstallKind): void {
    const tool = TOOLS.find(t => t.command === command);
    if (!tool) throw new Error("O Primorion não conhece esta ferramenta.");
    if (this.closed || this.options.paused?.()) throw new Interrupted();
    if (!this.terminal) throw new Error("Neste computador o Primorion não abre o terminal. Copie os comandos e rode você mesmo.");
    if (this.installation && ["running", "checking"].includes(this.installation.state)) throw new Error(`Espere terminar: ${this.installation.name}.`);
    const steps = this.plan(tool, kind), inLinux = steps.some(s => s.where === UBUNTU);
    if (!steps.length) throw new Error(`O ${tool.name} não tem como ser instalado por aqui. Use o site oficial.`);
    if (inLinux && this.wsl.state === "none") throw new Error(`O ${tool.name} roda no Linux do Windows (WSL). Instale o WSL primeiro.`);
    const title = { install: "Instalar", update: "Atualizar", login: "Entrar na conta:", fix: "Resolver:" }[kind];
    const put = (patch: Partial<Installation>) => { this.installation = { ...this.installation!, ...patch }; };
    this.installation = { tool: command, name: tool.name, kind, state: "running", step: 1, steps, restart: !!tool.restart, detail: "", at: this.options.clock() };
    void runSteps(this.terminal, `${title} ${tool.name} | Primorion`, steps, this.standard(), step => put({ step })).then(async ended => {
      if (this.closed) return;
      put({ state: "checking", step: steps.length });
      await this.freshPath();
      if (this.checking) await this.checking.catch(() => {});
      await this.check(inLinux);
      const there = this.found.has(command) || this.inside.has(command), key = keyOf(command) ?? (command === "docker" ? "docker" as const : null);
      const test = key && there ? await this.test(key) : null;
      if (!there) return put({ state: "failed", detail: ended ? `Os comandos terminaram, mas não encontrei o ${tool.name}. Se ele pedir, reinicie o computador e clique em “Verificar de novo”.` : `A instalação do ${tool.name} não terminou. Leia a mensagem na janela que abriu e tente de novo.` });
      if (!ended && (kind !== "install" || test?.ok === false)) return put({ state: "failed", detail: test?.ok === false ? test.detail : "A janela foi fechada ou parou antes do fim." });
      put({ state: "done", detail: tool.restart && kind === "install" ? "Reinicie o computador para terminar." : test?.detail ?? "" });
    }).catch(error => put({ state: "failed", detail: error instanceof Interrupted ? "A instalação terminou, mas não conferi: está tudo parado." : "Não consegui abrir a janela do terminal. Copie os comandos e rode você mesmo." }));
  }
  /** A program that was just installed is only in the PATH of who opens afterwards. This is the one Windows has now. */
  private async freshPath(): Promise<void> {
    if (process.platform !== "win32") return;
    const powershell = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const output = await run(powershell, ["-NoProfile", "-NonInteractive", "-Command", "[Console]::OutputEncoding=[Text.Encoding]::UTF8; [Environment]::GetEnvironmentVariable('Path','Machine'); [Environment]::GetEnvironmentVariable('Path','User')"], ENV(), 20_000, this.work.signal);
    if (!output.ok) return;
    const key = Object.keys(process.env).find(k => k.toUpperCase() === "PATH") ?? "Path", now = (process.env[key] ?? "").split(";");
    const added = [...output.text.split(/[;\r\n]+/), path.join(homedir(), ".local", "bin")].map(p => p.trim()).filter(p => path.isAbsolute(p) && !now.some(n => n.toLowerCase() === p.toLowerCase()));
    if (added.length) process.env[key] = [...now, ...new Set(added)].join(";");
  }

  /** Asks the official sites for the newest versions. Only when the operator clicks: it is the only call to the internet here. */
  lookForUpdates(): Promise<void> { return this.start(() => this.search()); }
  private async search(): Promise<void> {
    const { signal } = this.work;
    const get = async (url: string) => {
      const response = await (this.options.fetch ?? fetch)(url, { headers: { Accept: "application/json", "User-Agent": "agent-harness" }, signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]) });
      if (!response.ok) throw new Error(String(response.status));
      return await response.json() as any;
    };
    const newer = (candidate: string, version: string, security = false): Release | null => compareVersions(candidate, version) > 0 ? { version: candidate, security } : null;
    const add = (command: string, url: string, rule: (body: any) => (version: string, system: System) => Release | null) => get(url).then(body => { if (!signal.aborted) this.releases.set(command, rule(body)); });
    const major = (version: string) => version.split(".")[0]!, line = (version: string) => version.split(".").slice(0, 2).join(".");
    const jobs = [
      // Node.js and .NET keep several lines alive: only the installed one is compared.
      add("node", "https://nodejs.org/dist/index.json", (all: { version: string; security: boolean }[]) => version => {
        const later = all.filter(r => major(r.version.slice(1)) === major(version) && compareVersions(r.version, version) > 0).sort((x, y) => compareVersions(y.version, x.version));
        return later[0] ? { version: later[0].version.slice(1), security: later.some(r => r.security) } : null;
      }),
      add("dotnet", "https://builds.dotnet.microsoft.com/dotnet/release-metadata/releases-index.json", body => version => {
        const found = body["releases-index"].find((r: any) => r["channel-version"] === line(version));
        return found ? newer(String(found["latest-sdk"]), version, found.security === true) : null;
      }),
      add("go", "https://go.dev/dl/?mode=json", (all: { version: string }[]) => version => newer(all[0]!.version.slice(2), version)),
      add("uv", "https://api.github.com/repos/astral-sh/uv/releases/latest", body => version => newer(String(body.tag_name), version)),
      ...(this.windows ? [
        add("git", "https://api.github.com/repos/git-for-windows/git/releases/latest", body => (version, system) => system === "Windows" ? newer(String(body.tag_name).replace(/^v/, ""), version) : null),
        add("wsl", "https://api.github.com/repos/microsoft/WSL/releases/latest", body => version => newer(String(body.tag_name), version)),
      ] : []),
      ...TOOLS.filter(t => t.pack && t.command !== "npm" && (this.found.has(t.command) || this.inside.has(t.command))).map(t => add(t.command, `https://registry.npmjs.org/${t.pack}/latest`, body => version => newer(String(body.version), version))),
    ];
    const results = await Promise.allSettled(jobs);
    if (signal.aborted) throw new Interrupted();
    if (results.every(r => r.status === "rejected")) throw new Error("Não consegui consultar as versões novas. Confira a internet e tente de novo.");
    this.releasesAt = this.options.clock();
  }

  /** The official commands for this computer. `winget` ones are left out where it does not exist. */
  private steps(tool: Tool): readonly Step[] {
    const steps = this.windows ? tool.install?.windows : tool.install?.linux;
    return steps?.filter(s => this.winget || !s.command.startsWith("winget ")) ?? [];
  }
  tools(real: Real) {
    return TOOLS.filter(t => !t.windowsOnly || this.windows).map(tool => {
      const seen = this.found.get(tool.command);
      const key = keyOf(tool.command), provider = key ? real[key] : null;
      const release = this.releases.get(tool.command);
      const here: System = this.windows ? "Windows" : process.platform === "darwin" ? "macOS" : "Linux";
      const follows = (system: System) => !!release && !(tool.command === "git" && system !== "Windows");
      const place = (system: System, found: Seen) => ({ system, file: found.file, version: found.version, latest: release && found.version ? release(found.version, system) : null, compared: follows(system) && !!found.version });
      const verified = /\d+\.\d+\.\d+/.exec(provider?.claudeVersion ?? "")?.[0] ?? null;
      // Some work in the Linux of WSL. While it is closed, the verified one is what is known.
      const there = IN_LINUX.includes(tool.command) && this.windows, proved = there && provider!.ready ? wslTarget(this.options.programs()[key!] ?? "") : null;
      const linux = this.inside.get(tool.command) ?? (proved ? { file: proved.file, version: verified } : undefined);
      const found = [...(seen ? [place(here, seen)] : []), ...(linux ? [place("Linux", linux)] : [])], places = there ? found.reverse() : found;
      const main = there ? linux : seen;
      return {
        command: tool.command, key: key ?? null, name: tool.name, group: tool.group, purpose: tool.purpose, site: tool.site, updateCommand: this.updateOf(tool), install: this.steps(tool),
        /** What one click can do here. `needsLinux`: the Linux of Windows comes first. */
        can: this.terminal ? INSTALL_KINDS.filter(kind => this.plan(tool, kind).length) : [], needsLinux: this.windows && !!this.checkedAt && this.wsl.state === "none" && this.steps(tool).some(s => s.where === UBUNTU), restart: !!tool.restart,
        /** What to run when the test found the problem and there is a known way out. */
        fix: tool.command === "docker" && this.refused ? dockerAccess(this.windows ? this.standard() : "") : [],
        minimum: tool.minimum ?? null, why: tool.why ?? "", version: main?.version ?? null,
        state: !this.checkedAt && !main ? "checking" as const : !main ? "missing" as const : tool.minimum && main.version && compareVersions(main.version, tool.minimum) < 0 ? "old" as const : "ok" as const,
        /** Every system of this computer where it was found. The first one is where the Primorion runs. */
        places, home: there ? "Linux" as const : here, latest: main ? places[0]!.latest : null,
        test: this.tests.get(key ?? (tool.command as Testable)) ?? null,
        /** For the agents: whether real runs may use it, and why not. */
        released: provider ? { ready: provider.ready, reason: provider.reason, at: provider.checkedAt, version: verified, changed: provider.ready && !!main?.version && !!verified && main.version !== verified } : null,
      };
    });
  }
  /** What stops the work, for the notice in the menu. Optional tools never count. */
  problems(real: Real): string[] {
    const tools = this.tools(real), agents = tools.filter(t => t.group === "agent");
    return [
      ...tools.filter(t => t.group === "essential").flatMap(t => t.state === "missing" ? [`${t.name} não foi encontrado.`] : t.state === "old" ? [`${t.name} está em uma versão antiga.`] : []),
      ...(agents.some(t => t.state === "checking") ? [] : !real.ready ? ["Nenhuma IA ativada ainda."] : agents.filter(t => t.released?.ready && t.test?.ok === false).map(t => `O ${t.name} está sem conta conectada.`)),
    ];
  }
  report(db: DatabaseSync, databasePath: string, real: Real) {
    const integrity = String(db.prepare("PRAGMA quick_check").get()!.quick_check);
    return {
      hardware: this.hardware, suggestion: this.hardware && suggestModel(this.hardware), checkedAt: this.checkedAt, checking: this.checking !== null, releasesAt: this.releasesAt, platform: `${process.platform} ${process.arch}`,
      wsl: this.wsl, distros: this.distros, tools: this.tools(real), problems: this.problems(real), verification: this.verification, installation: this.installation, installs: this.terminal !== null, real,
      database: { path: databasePath, integrity, sqlite: String(db.prepare("SELECT sqlite_version() AS v").get()!.v), schema: Number(db.prepare("PRAGMA user_version").get()!.user_version) },
    };
  }
  async close(): Promise<void> {
    this.closed = true;
    await this.stop();
  }
}
