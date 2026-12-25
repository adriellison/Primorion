/** Credentials never belong to the result: real values live in `.env`, which only the operator fills. */
import { secretsIn } from "../../telemetry/secrets.ts";
import { isSecretFile, isTemplate } from "../../telemetry/secret-files.ts";
import type { ChangedFile } from "./document-check.ts";

export const CREDENTIAL_CHECK = "harness:credenciais";
/** A larger file is refused instead of accepted without a look. */
export const MAX_CHECKED = 20_000_000;
const SECRET_NAME = /^(\s*(?:export\s+)?([A-Z0-9_]*(?:PASSWORD|PASSWD|SECRET|TOKEN|ACCESS_KEY|PRIVATE_KEY|API_KEY)[A-Z0-9_]*)\s*=[ \t]*)(["']?)([^\s"'#]+)\3/gim;
const PLACEHOLDER = /^(?:<.*>|\$\{.*\}|x{3,}|\*{3,}|\.{3}|.*(?:your|seu|sua|change|troque|preencha|example|exemplo|placeholder).*)$/i;
const filled = (value: string) => value.length >= 6 && !PLACEHOLDER.test(value);

/** Credentials that the new version of a file has and the old one did not. */
export function newSecrets(before: Buffer | null, after: Buffer): number {
  const had = secretsIn(before?.toString("utf8") ?? "");
  return secretsIn(after.toString("utf8")).filter(s => { const at = had.indexOf(s); if (at >= 0) had.splice(at, 1); return at < 0; }).length;
}
/** The template with every secret value emptied. Null when there was nothing to empty. */
export function emptyTemplate(text: string): string | null {
  const clean = text.replace(SECRET_NAME, (all, start: string, _name, _quote, value: string) => filled(value) ? start : all);
  return clean === text ? null : clean;
}
/** `ignored` says whether the project's own .gitignore files keep a path out of the repository. */
export async function checkCredentials(changed: readonly ChangedFile[], ignored: (file: string) => Promise<boolean>): Promise<string[]> {
  const problems: string[] = [];
  for (const { path: file, before, after } of changed) {
    // Null means removed: `changes` stops the check when a file is there and cannot be read.
    if (after === null) continue;
    // One that the project already keeps, such as the public settings of a front end, may change.
    if (isSecretFile(file) && !before) { problems.push(`${file}: não pode fazer parte do resultado. Deixe só os nomes das variáveis em .env.example.`); continue; }
    if (after.length > MAX_CHECKED) { problems.push(`${file}: grande demais para conferir se tem credencial.`); continue; }
    if (newSecrets(before, after)) problems.push(`${file}: parece conter uma credencial de verdade.`);
    if (isTemplate(file)) {
      for (const [, , key, , value] of after.toString("utf8").matchAll(SECRET_NAME)) if (filled(value!)) problems.push(`${file}: ${key} deve ficar vazia. O valor é preenchido pela pessoa, no .env.`);
      const real = file.replace(/[^/]+$/, ".env");
      if (!await ignored(real)) problems.push(`${file}: acrescente .env ao .gitignore, para a credencial nunca ir para o repositório.`);
    }
  }
  return problems;
}
