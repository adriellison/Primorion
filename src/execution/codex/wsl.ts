/**
 * Codex of the Linux inside Windows (AH-203).
 *
 * On Windows 10 the sandbox of Codex for Windows only starts when it may read
 * the whole disk, so the Harness uses the one of Linux. Nothing here grants
 * anything: the limits are in codex-cli.ts and checks.ts proves them.
 *
 * Ending `wsl.exe` does not end what runs in Linux. Codex therefore lives in
 * its own process namespace, which the Linux kernel ends as a whole when: its
 * starter ends, the Harness stops giving signs of life, or `finish` runs.
 *
 * Everything travels through standard input: `wsl.exe` changes quotes and
 * backslashes of its arguments.
 */
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { reducedEnvironment, supervise, type SupervisedCommand, type SupervisedResult } from "../supervisor/supervisor.ts";

/** Replaced in tests only. */
export const wslProgram = { file: path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "wsl.exe"), beatMs: 2_000, silenceSeconds: 40 };

export type WslProgram = Readonly<{ distro: string; file: string }>;
export const wslName = (p: WslProgram) => `wsl:${p.distro}:${p.file}`;
export function wslTarget(name: string): WslProgram | null {
  const match = /^wsl:([\w.-]+):(\/[^\0\r\n]+)$/.exec(name);
  return match ? { distro: match[1]!, file: match[2]! } : null;
}

/** Folders where Codex and Node.js are usually installed, without the programs of Windows that WSL adds. */
export const linuxPlaces = (windows = "/mnt/") => `PATH=$(printf %s "$PATH" | tr ':' '\\n' | grep -v '^${windows}' | tr '\\n' ':')
for d in /usr/local/bin "$HOME/.local/bin" "$HOME/bin" "$HOME/.npm-global/bin" "$HOME/.local/share/pnpm" "$HOME"/.nvm/versions/node/*/bin; do [ -d "$d" ] && PATH="$d:$PATH"; done
export PATH LC_ALL=C.UTF-8
unset WSL_INTEROP WSLENV
`;
const PLACES = linuxPlaces();
/** Says where Codex is in the default Linux and, with `account`, whether it is signed in. */
export const codexProbe = (account: boolean) => `${PLACES}f=$(command -v codex 2>/dev/null) && f=$(readlink -f "$f") || { echo "@codex|$WSL_DISTRO_NAME|"; exit 0; }
# Installed with npm: the program is in a package next to, or inside, the wrapper.
case "$f" in *.js) p=\${f%/bin/*}; for n in "$p"/node_modules/@openai/codex-linux-*/vendor/*/bin/codex "$p"/../codex-linux-*/vendor/*/bin/codex; do [ -x "$n" ] && f=$(readlink -f "$n") && break; done;; esac
echo "@codex|$WSL_DISTRO_NAME|$f"
${account ? '"$f" login status >/dev/null 2>&1 </dev/null && echo "@conta|sim"' : ""}
exit 0
`;
export type Probe = Readonly<{ distro: string; program: WslProgram | null; signedIn: boolean }>;
/** Null when no Linux answered. */
export function readProbe(text: string): Probe | null {
  const line = /^@codex\|([^|\r\n]*)\|([^\r\n]*)$/m.exec(text);
  if (!line) return null;
  const program = wslTarget(`wsl:${line[1]}:${line[2]}`);
  return { distro: line[1]!, program, signedIn: /^@conta\|sim\r?$/m.test(text) };
}

const linux = (distro: string | null, input: string, timeoutMs: number, more: Partial<SupervisedCommand> = {}) => supervise({
  file: wslProgram.file, args: [...(distro ? ["-d", distro] : []), "--exec", "/bin/sh", "-s"], cwd: tmpdir(), env: { ...reducedEnvironment(), WSL_UTF8: "1" }, input: `\n${input}`, timeoutMs, ...more,
});
export async function findCodexInWsl(): Promise<Probe | null> { return readProbe((await linux(null, codexProbe(false), 90_000)).stdout); }

const base64 = (text: string) => Buffer.from(text, "utf8").toString("base64");
const word = (text: string) => `"$(printf %s ${base64(text)} | base64 -d)"`;
const place = (folder: string) => `"$(wslpath -u ${word(folder)})"`;
/** The same folder or file, as Linux names it. */
export async function linuxPath(program: WslProgram, name: string): Promise<string> {
  const found = (await linux(program.distro, `printf '@%s\\n' ${place(name)}`, 60_000)).stdout;
  const match = /^@(\/[^\r\n]*)$/m.exec(found);
  if (!match) throw new Error("O Linux do WSL não encontrou a pasta de trabalho.");
  return match[1]!;
}

/** `paths` are the arguments that name files of Windows. */
export type LinuxCommand = SupervisedCommand & Readonly<{ paths?: readonly string[] }>;

/** Kept apart so that it can be read: what runs in Linux, from the first line to the last. */
function script(program: WslProgram, command: LinuxCommand, token: string, beat: string): string {
  return `main() {
${PLACES}export HARNESS_RUN=${token}
beat=${place(beat)}
[ -r "$beat" ] || { echo "O Linux do WSL não acessa os discos do Windows." >&2; return 97; }
cd ${place(command.cwd)} || return 97
command -v unshare >/dev/null && command -v setpriv >/dev/null || { echo "Faltam unshare e setpriv (pacote util-linux) no Linux do WSL." >&2; return 97; }
input=$(mktemp) || return 97
base64 -d > "$input" <<'FIM'
${base64(command.input ?? "")}
FIM
exec 3<"$input"; rm -f "$input"
set -- ${word(program.file)}
${command.args.map(a => `set -- "$@" ${command.paths?.includes(a) ? place(a) : word(a)}`).join("\n")}
setpriv --pdeathsig KILL unshare --user --map-current-user --pid --fork --kill-child --mount-proc -- /bin/sh -c '"$@"; exit $?' sh "$@" <&3 &
pid=$!
exec 3<&-
( trap '' HUP PIPE TERM; last=; still=0
  while kill -0 $pid 2>/dev/null; do
    sleep 1; now=$(cat "$beat" 2>/dev/null)
    if [ -n "$now" ] && [ "$now" != "$last" ]; then last=$now; still=0; else still=$((still+1)); fi
    [ $still -ge ${wslProgram.silenceSeconds} ] && kill -9 $pid
  done ) </dev/null >/dev/null 2>&1 &
wait $pid
}
main; code=$?
printf '\\n@fim|${token}\\n' >&2
exit $code
`;
}

/** Ends what a run left in Linux and says whether nothing remains. Needed when `wsl.exe` ended first. */
async function finish(program: WslProgram, token: string): Promise<boolean> {
  const result = await linux(program.distro, `clean=0; i=0
while [ $i -lt 80 ]; do
  found=
  for p in /proc/[0-9]*; do tr '\\0' '\\n' <"$p/environ" 2>/dev/null | grep -qx "HARNESS_RUN=${token}" && { kill -9 "\${p#/proc/}" 2>/dev/null; found=1; }; done 2>/dev/null
  if [ -z "$found" ]; then clean=$((clean+1)); else clean=0; fi
  [ $clean -ge 3 ] && { echo "@limpo|${token}"; exit 0; }
  sleep 0.25; i=$((i+1))
done
exit 1
`, 60_000);
  return result.stdout.includes(`@limpo|${token}`);
}

/** Same promise as `supervise`: nothing it started outlives it, or `treeEnded` says so. */
export async function superviseInWsl(program: WslProgram, command: LinuxCommand): Promise<SupervisedResult> {
  const token = randomUUID(), folder = mkdtempSync(path.join(tmpdir(), "harness-wsl-")), beat = path.join(folder, "vivo");
  let count = 0;
  const live = () => { try { writeFileSync(beat, String(++count)); } catch { /* the next one */ } };
  live();
  const timer = setInterval(live, wslProgram.beatMs);
  try {
    if (command.signal?.aborted) return await supervise(command);
    const result = await linux(program.distro, script(program, command, token, beat), command.timeoutMs, { signal: command.signal, ...(command.maxBytes ? { maxBytes: command.maxBytes } : {}) });
    const mark = `\n@fim|${token}\n`, ended = result.stderr.replaceAll("\r\n", "\n").includes(mark);
    return { ...result, stderr: result.stderr.replaceAll("\r\n", "\n").replace(mark, ""), treeEnded: result.treeEnded && (ended || await finish(program, token)) };
  } finally {
    clearInterval(timer);
    try { rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* temp folder */ }
  }
}
