/**
 * What a program sees of the disk when it runs in Linux under the Harness: the
 * system programs, read-only, the working folder and nothing else of the person.
 * Each AI adds only what it needs. Gemini has its own copy of this, from before
 * this file; it moves here the next time its proofs have to be redone anyway.
 */
import { superviseCodex as superviseLinux } from "./codex/codex-cli.ts";
import { wslName, wslTarget, type LinuxCommand } from "./codex/wsl.ts";
import { reducedEnvironment, type SupervisedResult } from "./supervisor/supervisor.ts";

export type View = Readonly<{
  /** Folders of a project where this program looks for commands of its own. An empty one covers them, also when there is none yet. */
  covered: readonly string[];
  /** Files with the same purpose. They look empty. */
  blanked: readonly string[];
  environment: Readonly<Record<string, string>>;
}>;
export type Boxed = Readonly<{ executable: string; cwd: string; writes: boolean; args: readonly string[]; timeoutMs: number; input?: string; signal?: AbortSignal; maxBytes?: number }>;

const quote = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;
const names = (list: readonly string[]) => list.map(n => `-name ${quote(n)}`).join(" -o ");
/** `$1` is the mode, `$2` is the program, and the rest is what runs inside. The working folder is where it starts. */
export const viewScript = ({ covered, blanked, environment }: View, proof: boolean): string => `mode=$1; program=$2; shift 2
command -v bwrap >/dev/null || { echo "bwrap not found" >&2; exit 96; }
work=$(pwd -P); bind=--ro-bind
[ "$mode" = write ] && bind=--bind
case "$HOME/" in "$work"/*) echo "work folder holds the home folder" >&2; exit 96;; esac
${proof ? ":" : 'set -- /opt/harness/program "$@"'}
set -- ${Object.entries(environment).map(([k, v]) => `--setenv ${k} ${quote(v)}`).join(" ")} -- "$@"
new=
for d in ${covered.map(quote).join(" ")}; do
  if [ -L "$work/$d" ]; then echo "work folder has a link in place of $d" >&2; exit 96; fi
  [ -e "$work/$d" ] || { mkdir "$work/$d" && new="$new $d"; }
  [ -d "$work/$d" ] && set -- --tmpfs "$work/$d" "$@"
done
list=$(mktemp) || exit 96
find "$work" -mindepth 2 -maxdepth 5 -type d \\( -name .git -o -name node_modules \\) -prune -o -type d \\( ${names(covered)} \\) -print > "$list" 2>/dev/null
while IFS= read -r d; do set -- --tmpfs "$d" "$@"; done < "$list"
${blanked.length ? `find "$work" -maxdepth 5 -type d \\( -name .git -o -name node_modules \\) -prune -o -type f \\( ${names(blanked)} \\) -print > "$list" 2>/dev/null
while IFS= read -r f; do set -- --ro-bind /dev/null "$f" "$@"; done < "$list"` : ""}
rm -f "$list"
bwrap --die-with-parent --new-session --unshare-ipc --unshare-uts --unshare-pid --clearenv \\
  --setenv HOME /home/harness --setenv PATH /usr/bin:/bin --setenv LANG C.UTF-8 --setenv TERM dumb \\
  --ro-bind /usr /usr --ro-bind-try /bin /bin --ro-bind-try /sbin /sbin --ro-bind-try /lib /lib --ro-bind-try /lib64 /lib64 \\
  --dir /etc --ro-bind-try /etc/resolv.conf /etc/resolv.conf --ro-bind-try /etc/hosts /etc/hosts --ro-bind-try /etc/nsswitch.conf /etc/nsswitch.conf \\
  --ro-bind-try /etc/ssl /etc/ssl --ro-bind-try /etc/ca-certificates /etc/ca-certificates --ro-bind-try /etc/passwd /etc/passwd --ro-bind-try /etc/group /etc/group \\
  --proc /proc --dev /dev --tmpfs /tmp --tmpfs /run --dir /home/harness \\
  --ro-bind "$program" /opt/harness/program $bind "$work" "$work" --chdir "$work" "$@"
code=$?
for d in $new; do rmdir "$work/$d" 2>/dev/null; done
exit $code
`;
/** `proof`: the arguments are a plain command, to test the limits without asking a model that could politely refuse. */
export function inView(view: View, { executable, cwd, writes, args, ...more }: Boxed, proof = false): LinuxCommand {
  const target = wslTarget(executable);
  return {
    ...more, cwd, env: reducedEnvironment(), file: target ? wslName({ ...target, file: "/bin/sh" }) : "/bin/sh",
    args: ["-c", viewScript(view, proof), "sh", writes ? "write" : "read", target?.file ?? executable, ...args],
  };
}
export const superviseView = (view: View, boxed: Boxed, proof = false): Promise<SupervisedResult> => superviseLinux(inView(view, boxed, proof));
