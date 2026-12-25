/** How to prove that code works, guessed from the files of a folder. The operator confirms before anything is saved. */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

export type TestPreset = Readonly<{ language: string; commands: readonly string[] }>;
export const TEST_PRESETS: readonly TestPreset[] = [
  { language: "C# (.NET)", commands: ["dotnet build", "dotnet test"] },
  { language: "JavaScript", commands: ["npm install", "npm test"] },
  { language: "Python", commands: ["python -m unittest"] },
  { language: "Go", commands: ["go vet ./...", "go test ./..."] },
  { language: "Rust", commands: ["cargo test"] },
];
const preset = (language: string) => TEST_PRESETS.find(p => p.language === language)!;

export function detectTests(folder: string): readonly TestPreset[] {
  let names: string[];
  try { names = readdirSync(folder); } catch { return []; }
  const has = (test: RegExp) => names.some(n => test.test(n));
  const found: TestPreset[] = [];
  if (has(/\.(sln|slnx|csproj|fsproj)$/i)) found.push(preset("C# (.NET)"));
  if (names.includes("package.json")) {
    let script = "";
    try { script = String(JSON.parse(readFileSync(path.join(folder, "package.json"), "utf8")).scripts?.test ?? ""); } catch { /* unreadable: offered without a test script */ }
    const install = names.includes("package-lock.json") ? "npm ci" : names.includes("pnpm-lock.yaml") ? "pnpm install --frozen-lockfile" : "npm install";
    if (script && !/no test specified/.test(script)) found.push({ language: "JavaScript", commands: [install, install.startsWith("pnpm") ? "pnpm test" : "npm test"] });
  }
  if (has(/^(pyproject\.toml|requirements\.txt|setup\.py)$/) || has(/\.py$/)) {
    const pytest = ["pyproject.toml", "requirements.txt", "requirements-dev.txt"].some(f => { try { return /\bpytest\b/.test(readFileSync(path.join(folder, f), "utf8")); } catch { return false; } });
    found.push(pytest ? { language: "Python", commands: ["python -m pytest"] } : preset("Python"));
  }
  if (names.includes("go.mod")) found.push(preset("Go"));
  if (names.includes("Cargo.toml")) found.push(preset("Rust"));
  return found;
}
