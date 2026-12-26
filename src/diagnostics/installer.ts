/**
 * Installs one tool in a window the person can see. The commands are the fixed ones of `environment.ts`: neither an AI nor
 * the page chooses what runs. Passwords and sign-ins are typed in that window, and the Primorion never reads them.
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { reducedEnvironment } from "../execution/supervisor/supervisor.ts";

export type Step = Readonly<{ where: string; command: string; note?: string }>;
export const POWERSHELL = "PowerShell", ADMIN = "PowerShell como administrador", TERMINAL = "Terminal", UBUNTU = "Terminal do Ubuntu";
/** Opens the window with this script and answers when the window is closed. */
export type Terminal = (script: string) => Promise<void>;

/** PowerShell also takes the curly ones as quotes. */
const quoted = (text: string) => `'${text.replace(/['‘’‚‛]/g, "$&$&")}'`;
const encoded = (script: string) => Buffer.from(script, "utf16le").toString("base64");
const base64 = (text: string) => Buffer.from(text, "utf8").toString("base64");

/** One command in the Linux of WSL. It travels in base64, so no quote of it touches Windows. */
const linux = (command: string, distro: string) => {
  const file = `/tmp/primorion-${randomBytes(6).toString("hex")}.sh`;
  const body = `rm -f "$0"\nset -o pipefail\nexport PATH="$HOME/.local/bin:$HOME/.opencode/bin:$PATH"\n${command}\n`;
  return `wsl.exe ${/^[\w.-]+$/.test(distro) ? `-d ${distro} ` : ""}-e bash -c ${quoted(`echo ${base64(body)}|base64 -d>${file}; bash ${file}`)}`;
};
/** Windows asks for the permission itself, and only for this command. */
const admin = (command: string) => {
  const inner = `$ErrorActionPreference='Stop'; $codigo=0; try { & { ${command} }; if ($LASTEXITCODE) { $codigo=$LASTEXITCODE } } catch { Write-Host $_ -ForegroundColor Red; $codigo=1 }; Read-Host 'Pressione Enter para fechar esta janela'; exit $codigo`;
  return `$janela = Start-Process powershell.exe -Verb RunAs -Wait -PassThru -ArgumentList '-NoLogo','-NoProfile','-ExecutionPolicy','Bypass','-EncodedCommand','${encoded(inner)}'; $global:LASTEXITCODE = $janela.ExitCode`;
};

/** The whole window. After each step it writes in `status` where it is, and at the end `fim 1` or `fim 0`. */
export function windowScript(title: string, steps: readonly Step[], distro: string, status: string): string {
  const parts = steps.map((s, i) => {
    const run = s.where === UBUNTU ? linux(s.command, distro) : s.where === ADMIN ? admin(s.command) : s.command;
    return `Passo ${i + 1} ${quoted(s.command)} ${quoted(s.note ?? "")}
$certo = $false
try { Caminho; $global:LASTEXITCODE = 0; & { $ErrorActionPreference = 'Stop'; ${run} }; $certo = ($LASTEXITCODE -eq 0) } catch { Write-Host $_ -ForegroundColor Red }
if (-not $certo) { Parou ${i + 1} }`;
  });
  return `$situacao = ${quoted(status)}
try { $Host.UI.RawUI.WindowTitle = ${quoted(title)} } catch { }
function Escrever($texto) { [IO.File]::WriteAllText($situacao, $texto) }
function Caminho { $env:Path = (@([Environment]::GetEnvironmentVariable('Path','Machine'), [Environment]::GetEnvironmentVariable('Path','User'), (Join-Path $HOME '.local\\bin'), $env:Path) | Where-Object { $_ }) -join ';' }
function Passo($n, $comando, $nota) {
  Escrever "$n"
  Write-Host ''
  Write-Host "Passo $n de ${steps.length}" -ForegroundColor Cyan
  if ($nota) { Write-Host $nota }
  Write-Host $comando -ForegroundColor DarkGray
  Write-Host ''
}
function Parou($n) {
  Escrever 'fim 0'
  Write-Host ''
  Write-Host "O passo $n não terminou. Leia a mensagem acima, volte ao Primorion e tente de novo." -ForegroundColor Yellow
  Read-Host 'Pressione Enter para fechar esta janela' | Out-Null
  exit 1
}
Write-Host ${quoted(title)} -ForegroundColor Blue
Write-Host 'Se aparecer uma pergunta ou pedido de senha, responda aqui. O Primorion não vê o que você digita.'
${parts.join("\n")}
Escrever 'fim 1'
Write-Host ''
Write-Host 'Pronto. Esta janela fecha sozinha.' -ForegroundColor Green
Start-Sleep -Seconds 4
exit 0
`;
}

/** `start` gives the window its own keyboard and screen, and `/wait` tells when it was closed. */
export const windowsTerminal: Terminal = script => new Promise((done, refuse) => {
  const folder = mkdtempSync(path.join(tmpdir(), "primorion-janela-")), file = path.join(folder, "passos.ps1");
  // With the mark, the PowerShell of Windows reads the accents right.
  writeFileSync(file, `\ufeff${script}`);
  const system = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32"), powershell = path.join(system, "WindowsPowerShell", "v1.0", "powershell.exe");
  const child = spawn(path.join(system, "cmd.exe"), ["/d", "/s", "/c", `"start "Primorion" /wait "${powershell}" -NoLogo -NoProfile -ExecutionPolicy Bypass -File "${file}""`], { env: reducedEnvironment(), windowsHide: true, windowsVerbatimArguments: true, stdio: "ignore" });
  const clean = () => rmSync(folder, { recursive: true, force: true });
  child.once("error", error => { clean(); refuse(error); });
  child.once("close", () => { clean(); done(); });
});

/** Runs the steps and tells each change of step. Answers whether the last one ended well; false also when the window was closed before. */
export async function runSteps(terminal: Terminal, title: string, steps: readonly Step[], distro: string, onStep: (step: number) => void): Promise<boolean> {
  const folder = mkdtempSync(path.join(tmpdir(), "primorion-situacao-")), status = path.join(folder, "situacao.txt");
  const read = () => { try { return readFileSync(status, "utf8").trim(); } catch { return ""; } };
  let timer: NodeJS.Timeout | undefined;
  try {
    // A window that failed waits for Enter: the answer comes from the file, without waiting for it to be closed.
    const ended = new Promise<boolean>(done => { timer = setInterval(() => { const now = read(), end = /^fim ([01])$/.exec(now); if (end) done(end[1] === "1"); else if (/^\d+$/.test(now)) onStep(Number(now)); }, 400); });
    return await Promise.race([ended, terminal(windowScript(title, steps, distro, status)).then(() => read() === "fim 1")]);
  } finally { clearInterval(timer); setTimeout(() => rmSync(folder, { recursive: true, force: true }), 500).unref(); }
}
