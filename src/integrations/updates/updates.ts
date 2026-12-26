/**
 * New versions of the Primorion itself. Git is the way: it asks and downloads from the public
 * repository without a sign-in, and the Primorion neither receives nor keeps a password. Each installer is alone in its own tag, `instalador/vX.Y.Z`, with a signature that only the
 * owner can make. Nothing unsigned, changed or older than the installed version is ever opened.
 */
import { createHash, verify } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { git, gitBytes } from "../git/workspace.ts";

export const REPOSITORY = "https://github.com/Primorion-Org/Primorion.git";
const EVERY_MS = 60 * 60 * 1000;
/**
 * `avisar` looks by itself, brings corrections and asks about versions with something new; `baixar` brings those too;
 * `manual` does nothing unasked. A correction, or a version left for later, goes in when the person shuts the Primorion down.
 */
export type UpdateChoice = "avisar" | "baixar" | "manual";
export type Update = Readonly<{
  state: "unknown" | "checking" | "current" | "none" | "newer" | "downloading" | "ready" | "failed";
  installed: string; latest: string | null; notes: string; reason: string; checkedAt: number | null;
  /** Only corrections: the first two numbers are the ones already installed. */
  small: boolean;
  /** Bytes that already arrived, while downloading. */
  received?: number;
  /** The person chose to restart later. */
  later: boolean;
}>;
export type Source = Readonly<{ tags: () => Promise<string>; /** The files of one installer tag. */ fetch: (version: string, folder: string) => Promise<Readonly<{ installer: Buffer; signature: string; notes: string }>> }>;

const parts = (version: string) => version.split(".").map(Number);
export const isNewer = (a: string, b: string): boolean => {
  const [x, y] = [parts(a), parts(b)], at = x.findIndex((n, i) => n !== y[i]);
  return at >= 0 && x[at]! > y[at]!;
};
/** 0.28.0 to 0.28.1 only corrects; 0.28 to 0.29 brings something new. */
export const isSmall = (latest: string, installed: string): boolean => isNewer(latest, installed) && latest.split(".").slice(0, 2).join() === installed.split(".").slice(0, 2).join();
/** What the owner signs: the version and the exact bytes, so that a signature never serves another file or number. */
export const signedText = (version: string, installer: Buffer) => Buffer.from(`agent-harness\n${version}\n${createHash("sha256").update(installer).digest("hex")}\n`);

const quiet = { GCM_INTERACTIVE: "never" }, slow = ["-c", "http.lowSpeedLimit=1000", "-c", "http.lowSpeedTime=30"];
export const gitSource = (repository = REPOSITORY): Source => ({
  tags: () => git(tmpdir(), [...slow, "ls-remote", "--tags", "--refs", repository, "instalador/v*"], quiet),
  fetch: async (version, folder) => {
    await git(folder, ["init", "--quiet", "--bare", "."]);
    await git(folder, [...slow, "-c", "fetch.unpackLimit=1", "fetch", "--quiet", "--depth", "1", "--no-tags", repository, `refs/tags/instalador/v${version}:refs/heads/novo`], quiet);
    const file = (name: string) => gitBytes(folder, ["cat-file", "blob", `novo:${name}`], {}, 200 * 1024 * 1024);
    return { installer: await file("instalador.exe"), signature: (await file("assinatura.txt")).toString("utf8").trim(), notes: (await file("novidades.md")).toString("utf8") };
  },
});

const why = (error: unknown) => {
  const text = error instanceof Error ? error.message : "";
  return /ENOENT/.test(text) ? "Não encontrei o Git neste computador."
    : /could not read Username|Authentication failed|not found|403|terminal prompts disabled/i.test(text) ? "O GitHub não deixou este computador ver o repositório. Entre na sua conta pelo Git e tente de novo."
    : "Não consegui falar com o GitHub. Confira a internet e tente de novo.";
};

export class Updates {
  private readonly o: Readonly<{ installed: string; folder: string; key: string | null; clock: () => number; choice: () => UpdateChoice; paused: () => boolean; source: Source; /** Told of each change, for the icon near the clock. */ changed?: (now: Update) => void }>;
  private now: Update;
  private timer: NodeJS.Timeout | null = null;
  private working: Promise<void> | null = null;
  constructor(options: Updates["o"]) {
    this.o = options;
    this.now = { state: "unknown", installed: options.installed, latest: null, notes: "", reason: "", checkedAt: null, small: false, later: false };
    // What was downloaded for a version that is already installed has no more use.
    rmSync(options.folder, { recursive: true, force: true });
  }
  status(): Update { return this.now.state === "downloading" ? { ...this.now, received: this.received() } : this.now; }
  /** Git keeps what arrived in a growing file. GitHub does not tell the total, so only this is shown. */
  private received(): number {
    const packs = path.join(this.o.folder, "baixando", "objects", "pack");
    try { return readdirSync(packs).reduce((sum, name) => sum + statSync(path.join(packs, name)).size, 0); } catch { return 0; }
  }
  private set(patch: Partial<Update>): void { this.now = { ...this.now, ...patch }; this.o.changed?.(this.now); }
  private file(): string { return path.join(this.o.folder, `Primorion_${this.now.latest}_x64-setup.exe`); }

  /** Looks when it opens and from time to time, only if the person chose so. */
  start(): void {
    const look = () => { if (this.o.choice() !== "manual" && !this.o.paused()) void this.check(); };
    look();
    this.timer = setInterval(look, EVERY_MS);
    this.timer.unref();
  }
  async stop(): Promise<void> { if (this.timer) clearInterval(this.timer); await this.working; }

  private once(work: () => Promise<void>): Promise<void> {
    return this.working ??= work().finally(() => { this.working = null; });
  }
  check(): Promise<void> {
    if (["downloading", "ready"].includes(this.now.state)) return this.working ?? Promise.resolve();
    return this.once(async () => {
      this.set({ state: "checking", reason: "" });
      try {
        // Only final versions: a test one, such as v1.0.0-teste, is never announced.
        const versions = [...(await this.o.source.tags()).matchAll(/refs\/tags\/instalador\/v(\d{1,6}\.\d{1,6}\.\d{1,6})$/gm)].map(m => m[1]!);
        const latest = versions.length ? versions.reduce((a, b) => isNewer(b, a) ? b : a) : null;
        this.set({ latest, small: !!latest && isSmall(latest, this.o.installed), later: false, checkedAt: this.o.clock(), state: !latest ? "none" : isNewer(latest, this.o.installed) ? "newer" : "current" });
      } catch (error) { this.set({ state: "failed", reason: why(error), checkedAt: this.o.clock() }); }
      if (this.now.state === "newer" && (this.o.choice() === "baixar" || (this.now.small && this.o.choice() === "avisar")) && !this.o.paused()) await this.bring();
    });
  }
  download(): Promise<void> {
    if (this.now.state === "ready") return Promise.resolve();
    return this.once(() => this.bring());
  }
  private async bring(): Promise<void> {
    const { latest } = this.now;
    if (!latest || !isNewer(latest, this.o.installed)) return;
    this.set({ state: "downloading", reason: "" });
    const work = path.join(this.o.folder, "baixando");
    try {
      rmSync(work, { recursive: true, force: true });
      mkdirSync(work, { recursive: true });
      const got = await this.o.source.fetch(latest, work);
      if (!this.trusted(latest, got.installer, got.signature)) {
        this.set({ state: "failed", reason: "A versão nova não tem a assinatura do Primorion. Ela foi descartada, e a sua continua funcionando." });
        return;
      }
      writeFileSync(`${this.file()}.parte`, got.installer);
      writeFileSync(`${this.file()}.assinatura`, got.signature);
      renameSync(`${this.file()}.parte`, this.file());
      this.set({ state: "ready", notes: got.notes.slice(0, 20_000) });
    } catch (error) { this.set({ state: "failed", reason: why(error) }); }
    finally { rmSync(work, { recursive: true, force: true }); }
  }
  private trusted(version: string, installer: Buffer, signature: string): boolean {
    try { return !!this.o.key && verify(null, signedText(version, installer), this.o.key, Buffer.from(signature, "base64")); } catch { return false; }
  }
  /** “Depois”: it goes in at the next shutdown. */
  postpone(): void { if (this.now.state === "ready") this.set({ later: true }); }
  /** What to install while the person is closing the Primorion anyway. */
  leaving(): string | null { return this.now.small || this.now.later ? this.readyFile() : null; }
  /** The file to open, checked again at the last moment: it stayed on the disk since the download. */
  readyFile(): string | null {
    const file = this.file();
    if (this.now.state !== "ready" || !existsSync(file)) return null;
    if (this.trusted(this.now.latest!, readFileSync(file), readFileSync(`${file}.assinatura`, "utf8"))) return file;
    rmSync(file, { force: true });
    this.set({ state: "failed", reason: "O arquivo baixado mudou depois de conferido. Ele foi descartado. Baixe de novo." });
    return null;
  }
}
