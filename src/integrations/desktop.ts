/** Opens a project folder in the operator's own programs. Fixed programs only; the folder is always one already registered. */
import { execFile, spawn } from "node:child_process";
import { statSync } from "node:fs";
import path from "node:path";
import { reducedEnvironment } from "../execution/supervisor/supervisor.ts";

export type OpenIn = "editor" | "terminal" | "folder";
type Launch = Readonly<{ file: string; args: readonly string[] }>;
type Lookup = Readonly<{ platform: NodeJS.Platform; env: NodeJS.ProcessEnv; isFile: (file: string) => boolean }>;
const real: Lookup = { platform: process.platform, env: process.env, isFile: file => { try { return statSync(file).isFile(); } catch { return false; } } };

/** What to start, or null when no known program was found. Nothing goes through a shell. */
export function launchFor(target: OpenIn, folder: string, { platform, env, isFile }: Lookup = real, file = folder): Launch | null {
  const windows = platform === "win32", join = windows ? path.win32.join : path.posix.join;
  const folders = (env.PATH ?? env.Path ?? "").split(windows ? ";" : ":").filter(windows ? path.win32.isAbsolute : path.posix.isAbsolute);
  // A program inside the project being opened could be one that an agent wrote.
  const mine = (dir: string) => { const way = (windows ? path.win32 : path.posix).relative(folder, dir); return !way.startsWith("..") && !(windows ? path.win32 : path.posix).isAbsolute(way); };
  const locate = (...names: string[]) => { for (const name of names) for (const dir of folders) if (!mine(dir) && isFile(join(dir, name))) return join(dir, name); return null; };
  if (windows) {
    const system = join(env.SystemRoot ?? "C:\\Windows", "System32");
    if (target === "folder") return { file: join(env.SystemRoot ?? "C:\\Windows", "explorer.exe"), args: [folder] };
    if (target === "terminal") {
      const modern = locate("wt.exe");
      // conhost gives PowerShell a window of its own; the folder comes from the working directory.
      return modern ? { file: modern, args: ["-d", folder] } : { file: join(system, "conhost.exe"), args: [join(system, "WindowsPowerShell", "v1.0", "powershell.exe"), "-NoLogo"] };
    }
    // `code` on the PATH is a script beside the program, and scripts would need a shell.
    const script = locate("code.cmd");
    const known = [...(script ? [join(path.win32.dirname(script), "..", "Code.exe")] : []), ...[env.LOCALAPPDATA && join(env.LOCALAPPDATA, "Programs"), env.ProgramFiles].filter(Boolean).map(base => join(base!, "Microsoft VS Code", "Code.exe"))];
    const code = known.find(isFile);
    return code ? { file: code, args: [file] } : null;
  }
  if (target === "folder") { const file = locate(platform === "darwin" ? "open" : "xdg-open"); return !file ? null : { file, args: [folder] }; }
  if (target === "terminal") { const file = platform === "darwin" ? locate("open") : locate("x-terminal-emulator", "gnome-terminal", "konsole", "xterm"); return !file ? null : { file, args: platform === "darwin" ? ["-a", "Terminal", folder] : [] }; }
  const code = locate("code");
  return !code ? null : { file: code, args: [file] };
}
/** `file` is what the editor opens in place of the folder: a workspace. */
export function openIn(target: OpenIn, folder: string, file?: string): Promise<boolean> {
  const launch = launchFor(target, folder, real, file);
  if (!launch) return Promise.resolve(false);
  return new Promise(done => {
    const child = spawn(launch.file, [...launch.args], { cwd: folder, detached: true, stdio: "ignore", env: reducedEnvironment(), windowsHide: false });
    child.once("error", () => done(false));
    child.once("spawn", () => { child.unref(); done(true); });
  });
}

/** The operator's own folder window. A path when one was chosen, null when it was closed, undefined when it cannot open. */
export function chooseFolder(start: string, platform = process.platform): Promise<string | null | undefined> {
  if (platform !== "win32") return Promise.resolve(undefined);
  const powershell = path.win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  // The start folder travels as data in the environment, never as part of the script.
  const script = `[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false }
$window = New-Object System.Windows.Forms.FolderBrowserDialog -Property @{ Description = 'Escolha a pasta do projeto'; ShowNewFolderButton = $true; SelectedPath = [string]$env:HARNESS_PASTA }
if ($window.ShowDialog($owner) -eq 'OK') { [Console]::Out.Write($window.SelectedPath) }`;
  return new Promise(done => {
    execFile(powershell, ["-NoProfile", "-NonInteractive", "-STA", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], { env: { ...reducedEnvironment(), HARNESS_PASTA: start }, windowsHide: true, timeout: 10 * 60_000, encoding: "utf8" },
      (error, stdout) => done(error ? undefined : stdout.trim() || null));
  });
}
