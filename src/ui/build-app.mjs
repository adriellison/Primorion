import { copyFile, mkdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const at = file => fileURLToPath(new URL(file, import.meta.url));
await mkdir(at("./dist/app/"), { recursive: true });
await build({
  absWorkingDir: at("."), entryPoints: { app: "app/main.tsx" }, outdir: "dist/app", bundle: true, platform: "browser",
  target: "es2022", format: "esm", jsx: "automatic", minify: true, loader: { ".woff2": "dataurl" }, define: { "process.env.NODE_ENV": '"production"', UI_VERSION: JSON.stringify(JSON.parse(await readFile(at("../../package.json"), "utf8")).version) }, logLevel: "info",
});
await copyFile(at("./app/index.html"), at("./dist/app/index.html"));
