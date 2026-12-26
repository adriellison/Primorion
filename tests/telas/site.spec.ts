/** Not a check: takes the photos of the site from the real program, with invented projects. Runs only with HARNESS_SITE. */
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "@playwright/test";
import { folder, start } from "./servidor.ts";

test("fotos do site", async ({ browser }) => {
  test.skip(!process.env.HARNESS_SITE, "só para montar o site");
  const server = await start(0, "site"), page = await browser.newPage({ viewport: { width: 1360, height: 850 }, deviceScaleFactor: 2, colorScheme: "light" });
  await page.goto(server.url);
  const send = (path: string, body: unknown) => page.evaluate(async ([path, body]) => {
    const r = await fetch(`/api/${path}`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${document.querySelector<HTMLMetaElement>('meta[name="harness-token"]')!.content}` }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(await r.text()); return r.json();
  }, [path, body] as const) as Promise<{ id: string; run: { id: string } }>;
  await send("settings", { season: "off" });
  const team = ["planejamento", "engenharia", "qualidade", "revisao"], ids: string[] = [];
  for (const [i, [name, description]] of ([["Loja Aurora", "Loja de roupas"], ["Central de notas", "Anotações da equipe"], ["Agenda da clínica", "Marcação de consultas"], ["Blog da Vila", "Notícias do bairro"]] as const).entries()) {
    mkdirSync(folder(`site-${i}`), { recursive: true }); writeFileSync(`${folder(`site-${i}`)}/README.md`, `# ${name}\n\n${description}.\n`);
    ids.push((await send("projects", { name, description, rootPath: folder(`site-${i}`), workflowId: "implementacao", team, allowAgents: false, checks: [], mainKind: "completo", parts: [] })).id);
  }
  const run = async (project: number, title: string, steps: number) => { const made = await send("runs", { projectId: ids[project], title, objective: title, criteria: "Funciona", scenario: "success", mode: "simulation", pace: steps ? "etapa" : "decisao", requireApproval: true }); const id = made.run?.id ?? made.id; for (let i = 0; i < Math.max(1, steps); i++) await send(`runs/${id}/advance`, {}); return id; };
  await run(3, "Página de contato", 0);
  await run(1, "Busca por etiqueta", 0); await run(2, "Criar agendamento", 2); const last = await run(0, "Tela de cadastro de produtos", 0);
  const photo = async (route: string, name: string, before?: () => Promise<void>) => { await page.goto(`${server.url}/#/${route}`); await page.reload(); await page.locator("main h1").first().waitFor(); await before?.(); await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.HARNESS_SITE}/${name}.png` }); };
  await photo("", "inicio"); await photo("projetos", "projetos"); await photo(`execucoes/${last}`, "execucao"); await photo("loja", "loja"); await photo("workflows", "fluxos"); await photo("painel", "painel");
  await photo("agentes", "agentes"); await photo("skills", "skills"); await photo("loja/temas", "temas"); await photo("loja/criar-tema", "criar-tema"); await photo("loja/seguranca", "item");
  for (const [id, look] of [["hacker", "dark"], ["fada", "light"], ["mar-profundo", "dark"], ["bicharada", "light"]] as const) { const made = await send(`store/tema-${id}/install`, {}); await send("settings", { colours: made.id, theme: look }); await photo("", `tema-${id}`, () => page.waitForTimeout(1800)); }
  await send("settings", { colours: "", theme: "light" });
  await page.setViewportSize({ width: 900, height: 850 });
  const piece = async (route: string, name: string, find: string) => { await page.goto(`${server.url}/#/${route}`); await page.reload(); const at = page.locator(find).first(); await at.waitFor(); if (name === "p1") await page.locator(".ask textarea").fill("Criar a tela de cadastro"); await page.waitForTimeout(300); await at.screenshot({ path: `${process.env.HARNESS_SITE}/${name}.png` }); };
  await piece("", "p1", ".hero"); await piece(`execucoes/${last}`, "p2", "ol.steps"); await piece(`execucoes/${last}`, "p3", ".decision");
  await page.close(); await server.close();
});
