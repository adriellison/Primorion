/**
 * Where the Primorion keeps what belongs to the operator: outside the program, so that
 * updating or removing the program never touches it. One place for the installed
 * program and for a checkout; the lock beside the database lets only one be open.
 */
import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const DATABASE = "agent-harness.sqlite";
const PROOFS = ["verificacao.json", "verificacao-codex.json"] as const;

const base = () => path.join(process.env.LOCALAPPDATA ?? process.env.XDG_DATA_HOME ?? path.join(homedir(), ".local", "share"), "AgentHarness");
export const dataFolder = (): string => process.env.AGENT_HARNESS_DATA ? path.resolve(process.env.AGENT_HARNESS_DATA) : path.join(base(), "dados");
export const operationalDatabasePath = (): string => path.join(dataFolder(), DATABASE);
/** Until 0.21 everything was in `data/`, inside the folder of the program. */
export const formerDataFolder = (): string => path.join(fileURLToPath(new URL("../../", import.meta.url)), "data");

/** A database that nobody used yet, such as the one made by opening the installed program before the old folder was found. */
function unused(file: string): boolean {
  const owner = new DatabaseSync(`${file}.owner`);
  try {
    try { owner.exec("PRAGMA busy_timeout=0; BEGIN EXCLUSIVE"); } catch { return false; }
    const db = new DatabaseSync(file);
    try { return ["projects", "runs"].every(table => !db.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get()); } catch { return false; } finally { db.close(); }
  } finally { owner.close(); }
}

/** Copies, never moves, what an earlier version kept inside its own folder. Does nothing when the new place already has projects or runs. */
export function bringFormerData(from = formerDataFolder(), to = dataFolder()): boolean {
  const source = path.join(from, DATABASE), target = path.join(to, DATABASE);
  if (path.resolve(from) === path.resolve(to) || !existsSync(source) || (existsSync(target) && !unused(target))) return false;
  mkdirSync(to, { recursive: true });
  const owner = new DatabaseSync(`${source}.owner`);
  try {
    try { owner.exec("PRAGMA busy_timeout=0; BEGIN EXCLUSIVE"); } catch { throw new Error("Uma versão anterior do Primorion está aberta. Feche-a e abra de novo, para os seus dados serem copiados."); }
    const partial = `${target}.copiando`;
    rmSync(partial, { force: true });
    const db = new DatabaseSync(source);
    try { db.prepare("VACUUM INTO ?").run(partial); } finally { db.close(); }
    const copy = new DatabaseSync(partial, { readOnly: true });
    try {
      if (Object.values(copy.prepare("PRAGMA quick_check").get() ?? {})[0] !== "ok") throw new Error("A cópia dos seus dados saiu com defeito. O original continua intacto.");
    } finally { copy.close(); }
    for (const name of PROOFS) if (existsSync(path.join(from, name)) && !existsSync(path.join(to, name))) copyFileSync(path.join(from, name), path.join(to, name));
    // Last: a database in place means that the copy is complete. A journal left by the unused one must not reach it.
    for (const end of ["", "-wal", "-shm"]) rmSync(`${target}${end}`, { force: true });
    renameSync(partial, target);
    return true;
  } finally { owner.close(); }
}
