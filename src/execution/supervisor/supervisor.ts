/**
 * Process supervisor (AH-201). Runs one program and guarantees that no
 * descendant outlives it: a Job Object on Windows, a process group elsewhere
 * (the latter only serves tests and does not catch processes that leave it).
 *
 * This controls lifetime. It is NOT a sandbox for files, network or secrets.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { closeSync, existsSync, fstatSync, mkdtempSync, openSync, readFileSync, readSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export type SupervisedCommand = Readonly<{
  file: string;
  /** Structured arguments, never interpreted by a shell. */
  args: readonly string[];
  /** Already quoted Windows command line, only for `cmd.exe /c`. */
  rawWindowsArguments?: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
  input?: string;
  timeoutMs: number;
  signal?: AbortSignal;
  /** Output kept per stream. Longer output keeps its end. */
  maxBytes?: number;
}>;
export type SupervisedResult = Readonly<{
  status: "exited" | "timeout" | "cancelled" | "error";
  exitCode: number | null;
  stdout: string;
  stderr: string;
  /** Proven end of the program and of everything it started. */
  treeEnded: boolean;
  /** Descendants still alive when the program ended, then killed. */
  leftovers: number;
  elapsedMs: number;
}>;

const runner = fileURLToPath(new URL("./job-runner.ps1", import.meta.url));

/** Windows argument quoting understood by CommandLineToArgvW and the C runtime. */
export function quoteWindowsArgument(arg: string): string {
  if (arg.includes("\0")) throw new Error("Invalid argument");
  if (arg && !/[\s"]/.test(arg)) return arg;
  return `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1")}"`;
}

/** Operator-written command line, run by the platform shell like in a terminal. */
export function shellCommand(command: string): Pick<SupervisedCommand, "file" | "args" | "rawWindowsArguments"> {
  return process.platform === "win32"
    ? { file: process.env.ComSpec ?? "C:\\Windows\\System32\\cmd.exe", args: [], rawWindowsArguments: `/d /s /c "${command}"` }
    : { file: "/bin/sh", args: ["-c", command] };
}

/**
 * What programs need to run, by name. Anything else on this computer, such as a
 * DATABASE_URL, stays out, whatever it is called. Compared without case, as Windows does.
 */
const ALLOWED = new RegExp(`^(?:${[
  "PATH", "PATHEXT", "HOME", "USER", "USERNAME", "LOGNAME", "USERPROFILE", "USERDOMAIN", "COMPUTERNAME", "HOMEDRIVE", "HOMEPATH", "SHELL", "TERM", "COLORTERM", "TZ", "LANG", "LANGUAGE", "LC_\\w+",
  "TEMP", "TMP", "TMPDIR", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "OS", "APPDATA", "LOCALAPPDATA", "PROGRAMDATA", "ALLUSERSPROFILE", "PUBLIC", "PROGRAMFILES(?:\\(X86\\))?", "PROGRAMW6432",
  "COMMONPROGRAMFILES(?:\\(X86\\))?", "COMMONPROGRAMW6432", "NUMBER_OF_PROCESSORS", "PROCESSOR_\\w+", "PSMODULEPATH", "SESSIONNAME", "XDG_\\w+", "DISPLAY", "WAYLAND_DISPLAY", "DBUS_SESSION_BUS_ADDRESS",
  "HTTPS?_PROXY", "ALL_PROXY", "NO_PROXY", "NODE_EXTRA_CA_CERTS", "SSL_CERT_(?:FILE|DIR)", "REQUESTS_CA_BUNDLE",
  "JAVA_HOME", "JDK_HOME", "ANDROID_HOME", "ANDROID_SDK_ROOT", "DOTNET_ROOT(?:_X64)?", "DOTNET_CLI_HOME", "NUGET_PACKAGES", "GOROOT", "GOPATH", "GOCACHE", "CARGO_HOME", "RUSTUP_HOME", "PNPM_HOME", "NVM_\\w+", "VOLTA_HOME", "PYENV_ROOT", "UV_CACHE_DIR", "PLAYWRIGHT_BROWSERS_PATH",
].join("|")})$`, "i");
export function reducedEnvironment(keep: RegExp = /$^/): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => ALLOWED.test(name) || keep.test(name)));
}

function tail(file: string, max: number): string {
  if (!existsSync(file)) return "";
  const fd = openSync(file, "r");
  try {
    const size = fstatSync(fd).size;
    const bytes = Buffer.alloc(Math.min(size, max));
    let read = 0;
    while (read < bytes.length) {
      const n = readSync(fd, bytes, read, bytes.length - read, size - bytes.length + read);
      if (n === 0) break;
      read += n;
    }
    return bytes.subarray(0, read).toString("utf8");
  } finally { closeSync(fd); }
}
const alive = (pid: number): boolean => {
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM"; }
};
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const json = (file: string): Record<string, number> | null => {
  try { return JSON.parse(readFileSync(file, "utf8")); } catch { return null; }
};

export async function supervise(command: SupervisedCommand): Promise<SupervisedResult> {
  const startedAt = performance.now();
  const max = command.maxBytes ?? 1024 * 1024;
  const work = mkdtempSync(path.join(tmpdir(), "agent-harness-"));
  const at = (name: string) => path.join(work, name);
  const windows = process.platform === "win32";
  let stopped: "timeout" | "cancelled" | null = null;
  try {
    if (command.signal?.aborted) {
      return { status: "cancelled", exitCode: null, stdout: "", stderr: "", treeEnded: true, leftovers: 0, elapsedMs: 0 };
    }
    writeFileSync(at("stdin"), command.input ?? "");
    let child: ChildProcess;
    const files: number[] = [];
    if (windows) {
      writeFileSync(at("spec.json"), JSON.stringify({
        owner: process.pid, file: command.file, directory: command.cwd, work,
        arguments: command.rawWindowsArguments ?? command.args.map(quoteWindowsArgument).join(" "),
      }));
      files.push(openSync(at("runner.log"), "w"));
      const powershell = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
      // The execution policy applies to this process only; a policy set by an administrator still wins.
      child = spawn(powershell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "RemoteSigned", "-File", runner, "-Spec", at("spec.json")],
        { cwd: work, env: command.env, stdio: ["ignore", files[0]!, files[0]!], windowsHide: true });
    } else {
      files.push(openSync(at("stdin"), "r"), openSync(at("stdout"), "w"), openSync(at("stderr"), "w"));
      child = spawn(command.file, command.args, { cwd: command.cwd, env: command.env, stdio: [files[0]!, files[1]!, files[2]!], detached: true });
    }
    const ended = new Promise<Readonly<{ code: number | null; error: string | null }>>(resolve => {
      child.once("error", error => resolve({ code: null, error: error.message }));
      child.once("exit", code => resolve({ code, error: null }));
    });
    for (const fd of files) closeSync(fd);

    const stop = (why: "timeout" | "cancelled") => {
      stopped ??= why;
      if (windows) child.kill("SIGKILL"); // Closes the job, which ends the whole tree.
      else if (child.pid) try { process.kill(-child.pid, "SIGKILL"); } catch { /* already gone */ }
    };
    const timer = setTimeout(() => stop("timeout"), command.timeoutMs);
    const onAbort = () => stop("cancelled");
    command.signal?.addEventListener("abort", onAbort, { once: true });
    const exit = await ended;
    clearTimeout(timer);
    command.signal?.removeEventListener("abort", onAbort);

    const elapsedMs = Math.round(performance.now() - startedAt);
    const output = { stdout: tail(at("stdout"), max), stderr: tail(at("stderr"), max), elapsedMs };
    if (exit.error) return { status: "error", exitCode: null, ...output, stderr: exit.error, treeEnded: child.pid === undefined, leftovers: 0 };
    let leftovers = 0;
    let exitCode = exit.code;
    let pid = child.pid ?? null;
    if (windows) {
      const finished = json(at("finished.json"));
      pid = json(at("started.json"))?.pid ?? null;
      if (!finished && !stopped) {
        return { status: "error", exitCode: null, ...output, stderr: `Supervisor failed: ${tail(at("runner.log"), 4000)}`, treeEnded: pid === null || !alive(pid), leftovers: 0 };
      }
      leftovers = finished?.leftovers ?? 0;
      exitCode = finished?.exitCode ?? null;
    } else {
      try { process.kill(-child.pid!, 0); leftovers = 1; process.kill(-child.pid!, "SIGKILL"); } catch { /* group is empty */ }
      pid = -child.pid!;
    }
    let treeEnded = pid === null || !alive(pid);
    for (let i = 0; i < 50 && !treeEnded; i++) { await wait(100); treeEnded = !alive(pid!); }
    return { status: stopped ?? "exited", exitCode: stopped ? null : exitCode, ...output, treeEnded, leftovers };
  } finally {
    // The folder holds the prompt and the output; antivirus may keep it open for an instant.
    try { rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* temp folder */ }
  }
}
