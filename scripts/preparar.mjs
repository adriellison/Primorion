/** `npm run preparar`: everything a fresh copy of the repository needs before `npm start`. Safe to repeat after each update. */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { connect } from "node:net";
import { fileURLToPath } from "node:url";

const at = file => fileURLToPath(new URL(`../${file}`, import.meta.url));
const stop = message => { console.error(`\n${message}\n`); process.exit(1); };
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 18)) stop(`O Primorion precisa do Node.js 22.18 ou mais novo. Aqui está o ${process.versions.node}.\nBaixe em https://nodejs.org/en/download`);
if (spawnSync("git", ["--version"]).status !== 0) stop("Não encontrei o Git. Baixe em https://git-scm.com/downloads e rode este comando de novo.");
const open = await new Promise(done => { const s = connect(4320, "127.0.0.1"); s.once("connect", () => { s.destroy(); done(true); }); s.once("error", () => done(false)); });
if (open) stop("O Primorion está aberto. Feche com Ctrl+C no terminal dele e rode este comando de novo.");
// npm tells its own path to the scripts it runs, so no shell is needed on Windows.
const npm = process.env.npm_execpath;
if (!npm || !existsSync(npm)) stop("Rode com: npm run preparar");
const run = (title, args, cwd) => {
  console.log(`\n${title}…`);
  if (spawnSync(process.execPath, args, { cwd, stdio: "inherit" }).status !== 0) stop(`Não consegui terminar esta parte: ${title.toLowerCase()}. O motivo está logo acima.`);
};
const quiet = ["ci", "--ignore-scripts", "--no-audit", "--no-fund"];
run("Baixando as dependências do Primorion", [npm, ...quiet], at("."));
run("Baixando as dependências da tela", [npm, ...quiet], at("src/ui"));
run("Montando a tela", ["build-app.mjs"], at("src/ui"));
console.log("\nTudo pronto. Agora rode: npm start\n");
