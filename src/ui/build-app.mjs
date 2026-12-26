import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const at = file => fileURLToPath(new URL(file, import.meta.url));
await mkdir(at("./dist/app/"), { recursive: true });
await build({
  absWorkingDir: at("."), entryPoints: { app: "app/main.tsx" }, outdir: "dist/app", bundle: true, platform: "browser",
  target: "es2022", format: "esm", jsx: "automatic", minify: true, loader: { ".woff2": "dataurl" }, define: { "process.env.NODE_ENV": '"production"', UI_TITLE: JSON.stringify(/^## \S+ \([^)]*\): (.+)$/.exec((await readFile(at("../../docs/CHANGELOG.md"), "utf8")).match(/^## .*$/m)[0].trim())?.[1] ?? ""), UI_VERSION: JSON.stringify(JSON.parse(await readFile(at("../../package.json"), "utf8")).version) }, logLevel: "info",
});
// The scenes of the opening are drawn once, in season.tsx and newyear.tsx. The page that opens before the interface and the ones of the program get them as text, with the dates.
const { outputFiles } = await build({ absWorkingDir: at("."), stdin: { contents: `import { renderToStaticMarkup } from "react-dom/server"; import { Scene } from "./app/nova/season.tsx"; import { NewYearScene } from "./app/nova/newyear.tsx"; import { SEASONS } from "../catalog/seasons.ts"; const day = ([m, d]) => m * 100 + d; export default { datas: SEASONS.map(s => [s.id, day(s.from), day(s.to)]), cenas: renderToStaticMarkup(<><Scene /><NewYearScene /></>) };`, loader: "tsx", resolveDir: at(".") }, bundle: true, platform: "node", format: "cjs", jsx: "automatic", write: false, define: { "process.env.NODE_ENV": '"production"' }, logLevel: "error" });
const made = { exports: {} };
new Function("module", "exports", "require", outputFiles[0].text)(made, made.exports, createRequire(import.meta.url));
const scenes = made.exports.default, pages = "../../programa/paginas/";
await writeFile(at(`${pages}epocas.js`), `// Made by src/ui/build-app.mjs. Do not edit.\nwindow.epocas = ${JSON.stringify(scenes)};\n`);
const page = await readFile(at("./app/index.html"), "utf8");
await writeFile(at("./dist/app/index.html"), page.replace("<!--ENFEITE-->", () => scenes.cenas).replace("/*ENFEITE*/", await readFile(at(`${pages}epocas.css`), "utf8").then(css => () => css)));
