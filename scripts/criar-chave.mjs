/**
 * `npm run criar:chave`: once, by the owner. The private key signs each update and stays outside the repository;
 * the public one goes inside the program, which refuses any update that it does not confirm.
 */
import { generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const privateKeyFile = path.join(homedir(), ".agent-harness-chave", "atualizacoes.pem");
export const publicKeyFile = fileURLToPath(new URL("../programa/chave-publica.pem", import.meta.url));
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (existsSync(privateKeyFile)) { console.log(`\nA chave já existe em ${privateKeyFile}. Nada mudou.\n`); process.exit(0); }
  if (existsSync(publicKeyFile)) { console.error("\nO programa já tem uma chave pública, mas a chave privada dela não está neste computador.\nTraga a cópia guardada para " + privateKeyFile + ".\nUma chave nova deixaria de atualizar quem já instalou.\n"); process.exit(1); }
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  mkdirSync(path.dirname(privateKeyFile), { recursive: true, mode: 0o700 });
  writeFileSync(privateKeyFile, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600, flag: "wx" });
  writeFileSync(publicKeyFile, publicKey.export({ type: "spki", format: "pem" }), { flag: "wx" });
  console.log(`\nChave criada em:\n  ${privateKeyFile}\n\nGuarde uma cópia em um lugar seguro, como um pendrive ou um gerenciador de senhas.\nNão envie para ninguém, nem para uma IA. Sem ela, não dá para publicar atualizações.\n`);
}
