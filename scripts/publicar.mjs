/**
 * `npm run publicar`: by the owner. Signs the installer of the current version, puts it alone in the tag
 * `instalador/vX.Y.Z` and, after a yes, sends the branch, the version and the installer to GitHub.
 * Nothing is sent before the question. Option: --so-preparar stops there.
 */
import { spawnSync } from "node:child_process";
import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { REPOSITORY, signedText } from "../src/integrations/updates/updates.ts";
import { privateKeyFile, publicKeyFile } from "./criar-chave.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const stop = message => { console.error(`\n${message}\n`); process.exit(1); };
const git = (args, input) => { const r = spawnSync("git", args, { cwd: root, input, maxBuffer: 1e9, stdio: ["pipe", "pipe", "pipe"] }); if (r.status !== 0) stop(`O Git recusou: git ${args[0]}\n${r.stderr}`); return r.stdout.toString("utf8").trim(); };
const version = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).version, name = `Primorion_${version}_x64-setup.exe`;
const file = path.join(root, ".runtime", "instalador", name);
if (!existsSync(file)) stop(`Não encontrei o instalador da ${version} em .runtime\\instalador\\${name}.`);
if (!existsSync(privateKeyFile)) stop(`A chave privada não está em ${privateKeyFile}. Traga a cópia que você guardou.`);
if (git(["status", "--porcelain", "--untracked-files=no", "--", "src", "scripts", "programa", "docs", "package.json"])) stop("Há mudanças no programa que ainda não têm commit. O instalador precisa ser do mesmo código que vai para o GitHub.");

const installer = readFileSync(file), text = signedText(version, installer);
const signature = sign(null, text, createPrivateKey(readFileSync(privateKeyFile)));
if (!verify(null, text, createPublicKey(readFileSync(publicKeyFile)), signature)) stop("A chave privada deste computador não é a do programa. Nada foi publicado.");
const all = readFileSync(path.join(root, "docs/CHANGELOG.md"), "utf8"), from = all.indexOf(`## ${version} `);
if (from < 0) stop(`A ${version} não está no CHANGELOG.`);
// A version given only for tests has its own section too. Whoever updates reads everything since the last published one.
const published = new Set(git(["tag", "--list", "instalador/v*"]).split("\n").map(t => t.trim().slice("instalador/v".length)).filter(v => v && v !== version));
const [mine, ...before] = all.slice(from).split(/\n(?=## )/), last = before.findIndex(part => published.has(part.split(" ")[1]));
const notes = [mine, ...before.slice(0, Math.max(last, 0))].map(part => part.trim()).join("\n\n");

const blob = content => git(["hash-object", "-w", "--stdin"], content);
const tree = git(["mktree"], [["assinatura.txt", blob(signature.toString("base64"))], ["instalador.exe", blob(installer)], ["novidades.md", blob(notes)]].map(([n, id]) => `100644 blob ${id}\t${n}`).join("\n") + "\n");
const commit = git(["commit-tree", tree, "-m", `Instalador ${version}`]);
for (const [tag, target] of [[`v${version}`, "HEAD"], [`instalador/v${version}`, commit]]) {
  const known = spawnSync("git", ["rev-parse", "-q", "--verify", `refs/tags/${tag}`], { cwd: root }).status === 0;
  if (known && tag.startsWith("v")) continue;
  git(["tag", ...(known ? ["-f"] : []), tag, target]);
}
const branch = git(["symbolic-ref", "--short", "HEAD"]);
console.log(`\nVersão ${version}, assinada e pronta (${Math.round(installer.length / 1e6)} MB).\n\n${notes}\n\nVai para o GitHub: a branch ${branch}, a versão v${version} e o instalador.`);
if (process.argv.includes("--so-preparar")) process.exit(0);
const ask = createInterface({ input: process.stdin, output: process.stdout }), answer = await ask.question("\nEnviar agora? (s/n) ");
ask.close();
if (answer.trim().toLowerCase() !== "s") { console.log("\nNada foi enviado. Rode de novo quando quiser.\n"); process.exit(0); }
if (spawnSync("git", ["push", "origin", branch, `refs/tags/v${version}`, `refs/tags/instalador/v${version}`], { cwd: root, stdio: "inherit" }).status !== 0) stop("O envio não terminou. Rode de novo quando resolver.");
// While the work happens in another repository, the public one receives only the installer, which has no history behind it.
if (!git(["remote", "get-url", "origin"]).toLowerCase().includes("/primorion") && spawnSync("git", ["push", REPOSITORY, `refs/tags/instalador/v${version}`], { cwd: root, stdio: "inherit" }).status !== 0) stop(`A versão foi para o seu repositório, mas o instalador não chegou em ${REPOSITORY}. Crie esse repositório no GitHub e rode de novo.`);
console.log(`\nA ${version} está publicada. Quem tem o Primorion instalado já pode atualizar.\n`);
