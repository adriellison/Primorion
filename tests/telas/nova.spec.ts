/** The new interface, behind the choice in Configurações. */
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { folder, start } from "./servidor.ts";

test.describe.configure({ mode: "serial" });
let server: Awaited<ReturnType<typeof start>>, page: Page;
const problems: string[] = [], photo = async (name: string) => { if (process.env.HARNESS_FOTOS) await page.screenshot({ path: `${process.env.HARNESS_FOTOS}/nova-${name}.png` }); };
const send = (path: string, body: unknown) => page.evaluate(async ([path, body]) => {
  const r = await fetch(`/api/${path}`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${document.querySelector<HTMLMetaElement>('meta[name="harness-token"]')!.content}` }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(await r.text()); return r.json();
}, [path, body] as const);
const open = async (route: string) => { await page.goto(`${server.url}/#/${route}`); await page.reload(); await page.locator("main h1").first().waitFor(); };
test.beforeAll(async ({ browser }) => {
  server = await start(0, "nova"); page = await browser.newPage(); await page.setViewportSize({ width: 1366, height: 768 });
  page.on("pageerror", e => problems.push(e.message)); page.on("console", m => { if (m.type() === "error") problems.push(m.text()); });
});
test.afterEach(() => { expect(problems.splice(0)).toEqual([]); });
test.afterAll(async () => { await page.close(); await server.close(); });

test("primeira abertura: aparece uma vez, nada é obrigatório, e o lembrete some quando a pessoa quer", async () => {
  await page.goto(server.url);
  await expect(page.getByRole("heading", { name: "Bem-vindo ao Primorion" })).toBeVisible();
  await photo("comecar");
  await page.getByRole("button", { name: "Começar" }).click();
  await page.locator(".picks label", { hasText: "Escuro" }).click(); await expect(page.getByRole("radio", { name: "Escuro" })).toBeChecked();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.locator(".picks label", { hasText: "Claro" }).click(); await expect(page.getByRole("radio", { name: "Claro" })).toBeChecked();
  await page.getByRole("button", { name: "Continuar" }).click();
  await expect(page.getByRole("button", { name: "Continuar" })).toBeDisabled();
  await page.getByLabel("Pasta").fill(folder("alfa"));
  await page.getByRole("button", { name: "Continuar" }).click();
  await expect(page.getByRole("heading", { name: "Vamos ligar a primeira IA" })).toBeVisible();
  // Each account leads to one AI, and the choice is there after a restart of the computer.
  for (const [account, ai] of [["ChatGPT", "Codex"], ["Claude, pago", "Claude Code"], ["Google", "Gemini"], ["Nenhuma, ou não sei", "opencode"]]) { await page.locator(".picks label", { hasText: account! }).click(); await expect(page.getByRole("region", { name: `Recomendada: ${ai}` })).toBeVisible({ timeout: 20_000 }); }
  await photo("recomendada");
  await page.goto("about:blank"); await page.goto(server.url);
  await expect(page.getByRole("region", { name: "Recomendada: opencode" })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Voltar" }).click();
  await expect(page.getByLabel("Pasta")).toHaveValue(folder("alfa"));
  await page.getByRole("button", { name: "Configurar depois" }).click();
  await expect(page.getByRole("heading", { name: "Vamos começar?" })).toBeVisible();
  await page.getByRole("button", { name: "Continuar a configuração" }).click();
  await expect(page.getByRole("heading", { name: "Vamos ligar a primeira IA" })).toBeVisible();
  await page.getByRole("button", { name: "Pular este passo" }).click();
  await page.getByRole("button", { name: "Fechar o lembrete" }).click();
  await expect(page.getByText("Falta ativar uma IA")).toHaveCount(0);
  await page.goto("about:blank"); await page.goto(server.url);
  await expect(page.getByRole("heading", { name: "Vamos começar?" })).toBeVisible();
});

test("tema de época: ligado de fábrica, desliga inteiro ou só as animações, e só existe nas datas dele", async () => {
  const before = page.viewportSize()!; await page.setViewportSize({ width: before.width, height: 900 }); // The scene of the menu needs room.
  const real = await (await fetch(`${server.url}/api/state`, { headers: { Authorization: `Bearer ${server.token}` } })).json() as any, html = page.locator("html");
  const at = async (day: string) => { await page.unroute("**/api/state").catch(() => {}); await page.route("**/api/state", async route => { const r = await route.fetch(); await route.fulfill({ response: r, json: { ...await r.json(), now: new Date(`${day}T12:00:00`).getTime() } }); }); };
  expect([real.settings.season, real.settings.pieces]).toEqual(["on", ""]);
  await at("2026-12-25"); await open("");
  await expect(html).toHaveAttribute("data-season", "natal");
  await expect(page.locator(".snowmen .snowman")).toHaveCount(4);
  await photo("natal");
  await open("configuracoes/geral");
  await expect(page.getByRole("link", { name: "Animações" })).toHaveCount(0);
  await page.getByRole("link", { name: "Aparência" }).click(); await page.getByRole("link", { name: "Animações" }).click();
  const piece = (name: string, how: string) => page.getByRole("group", { name: `${name}: como aparece`, exact: true }).getByRole("button", { name: how });
  await piece("Neve", "Escondido").click();
  await piece("Luzes", "Parado").click();
  await expect(piece("Luzes", "Parado")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".snow")).toHaveCount(0);
  await expect(page.locator(".lights")).toHaveAttribute("data-piece-still", "");
  await expect(page.locator(".side-scene")).not.toHaveAttribute("data-piece-still", "");
  await photo("pecas");
  await page.getByRole("button", { name: "Deixar parado" }).click();
  await expect(page.locator(".side-scene")).toHaveAttribute("data-piece-still", "");
  await expect(page.locator(".snow")).toHaveCount(0);
  await page.getByRole("button", { name: "Animar", exact: true }).click(); await piece("Neve", "Animado").click();
  await expect(page.locator(".snow")).toHaveCount(1);
  await page.getByRole("link", { name: "Temas" }).click();
  await page.getByLabel("Tema de época", { exact: true }).click();
  await expect(html).not.toHaveAttribute("data-season", /./);
  await expect(page.locator(".snow, .lights, .side-scene")).toHaveCount(0);
  await send("settings", { season: "on" });
  await at("2026-08-10"); await open("");
  await expect(html).not.toHaveAttribute("data-season", /./);
  await page.unroute("**/api/state");
  await page.setViewportSize(before);
});

test("aviso do tema de época: ligado, uma vez; desligado, a cada abertura, e o botão ativa na hora", async ({ browser }) => {
  const visit = async (from?: Awaited<ReturnType<typeof browser.newContext>>) => {
    const context = from ?? await browser.newContext(), p = await context.newPage();
    await p.route("**/api/state", async route => { try { const r = await route.fetch(); await route.fulfill({ response: r, json: { ...await r.json(), now: new Date("2026-12-25T12:00:00").getTime() } }); } catch { /* closed */ } });
    await p.goto(`${server.url}/#/projetos`); await p.locator("main h1").waitFor(); await p.waitForTimeout(700); return p;
  }, pop = (p: Page) => p.locator(".season-pop");
  await send("settings", { season: "on" });
  let p = await visit(); const context = p.context();
  await expect(pop(p)).toContainText("O tema de Natal chegou"); if (process.env.HARNESS_FOTOS) await p.screenshot({ path: `${process.env.HARNESS_FOTOS}/nova-aviso-chegou.png` });
  await p.getByRole("button", { name: "Entendi" }).click(); await expect(pop(p)).toHaveCount(0); await p.close();
  p = await visit(context); await expect(pop(p)).toHaveCount(0); await p.close();
  await send("settings", { season: "off" });
  for (const open of [1, 2]) { p = await visit(context); await expect(pop(p), `abertura ${open}`).toContainText("Você ainda não viu o tema de Natal"); await p.getByRole("button", { name: "Agora não" }).click(); await p.reload(); await p.waitForTimeout(700); await expect(pop(p)).toHaveCount(0); if (open < 2) await p.close(); else break; }
  await p.close(); p = await visit(context); if (process.env.HARNESS_FOTOS) await p.screenshot({ path: `${process.env.HARNESS_FOTOS}/nova-aviso-perdeu.png` });
  await p.getByRole("button", { name: "Ativar", exact: true }).click();
  await expect(p.locator("html")).toHaveAttribute("data-season", "natal"); await expect(pop(p)).toHaveCount(0);
  await context.close();
});

test("Ano-novo: veste cada lugar com o desenho dele, no claro e no escuro, e a escolha de um componente não mexe no Natal", async ({ browser }) => {
  await send("settings", { season: "on", motion: "on" });
  const p = await (await browser.newContext({ viewport: { width: 1360, height: 860 } })).newPage(), broken: string[] = []; p.on("pageerror", e => broken.push(e.message));
  await p.route("**/api/state", async route => { try { const r = await route.fetch(); await route.fulfill({ response: r, json: { ...await r.json(), now: new Date("2027-01-02T12:00:00").getTime() } }); } catch { /* closed */ } });
  await p.goto(`${server.url}/#/`);
  await expect(p.locator("html")).toHaveAttribute("data-season", "ano-novo");
  await expect(p.locator(".party .friend")).toHaveCount(4); await expect(p.locator(".snowman, .santa-hat")).toHaveCount(0);
  await expect(p.locator(".season-pop")).toContainText("O tema de Ano-novo chegou");
  const shot = async (name: string) => { if (process.env.HARNESS_FOTOS) { await p.waitForTimeout(900); await p.screenshot({ path: `${process.env.HARNESS_FOTOS}/ano-novo-${name}.png` }); } };
  await shot("aviso"); await p.getByRole("button", { name: "Entendi" }).click(); await shot("claro");
  await p.evaluate(() => { document.documentElement.dataset.theme = "dark"; }); await shot("escuro");
  await p.setViewportSize({ width: 390, height: 844 }); await shot("celular");
  expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await p.setViewportSize({ width: 1360, height: 860 }); await p.goto(`${server.url}/#/configuracoes/animacoes`);
  const piece = (name: string, how: string) => p.getByRole("group", { name: `${name}: como aparece`, exact: true }).getByRole("button", { name: how });
  await piece("Cidade", "Escondido").click(); await expect(p.locator(".town")).toHaveCount(0); await shot("componentes");
  const saved = (await (await fetch(`${server.url}/api/state`, { headers: { Authorization: `Bearer ${server.token}` } })).json() as any).settings.pieces;
  expect(saved.split(",").filter((x: string) => x.startsWith("ano-novo"))).toEqual(["ano-novo.cidade=off"]);
  await piece("Cidade", "Animado").click(); await expect(p.locator(".town")).toHaveCount(1);
  expect(broken).toEqual([]); await p.context().close();
});

test("movimento: vem ligado mesmo com as animações do Windows desligadas, e cada escolha vale na hora e na abertura", async ({ browser }) => {
  const context = await browser.newContext({ reducedMotion: "reduce" }), calm = await context.newPage(), moving = () => calm.evaluate(() => document.getAnimations().filter(a => a.playState === "running").length);
  const falls = async () => { const look = () => calm.locator("canvas.snow").evaluate(c => (c as HTMLCanvasElement).toDataURL()); const before = await look(); await calm.waitForTimeout(300); return before !== await look(); };
  await send("settings", { season: "on", motion: "on" });
  await calm.route("**/api/state", async route => { const r = await route.fetch(); await route.fulfill({ response: r, json: { ...await r.json(), now: new Date("2026-12-25T12:00:00").getTime() } }); });
  await calm.goto(`${server.url}/#/`); await calm.locator(".snowmen").waitFor();
  expect(await moving()).toBeGreaterThan(10); expect(await falls()).toBe(true);
  await send("settings", { motion: "system" }); await calm.reload(); await calm.locator(".snowmen").waitFor(); await calm.waitForTimeout(500);
  expect([await moving(), await falls()]).toEqual([0, false]);
  await expect(calm.locator("html")).toHaveAttribute("data-still", "");
  await send("settings", { motion: "on" }); await context.close();
});

test("enfeites: cada um se mexe de verdade, em toda tela, e a paisagem fica logo acima do Diagnóstico", async ({ browser }) => {
  await send("settings", { season: "on", motion: "on" });
  for (const [date, parts] of [["2026-12-25", [".lights", ".side-scene", ".snowmen"]], ["2026-12-31", [".side-scene", ".snowmen, .party"]]] as const) {
    const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await p.route("**/api/state", async route => { try { const r = await route.fetch(); await route.fulfill({ response: r, json: { ...await r.json(), now: new Date(`${date}T12:00:00`).getTime() } }); } catch { /* closed */ } });
    // An animation can be “running” and the drawing stopped: only what is on the screen counts.
    const drawn = (part: string) => p.locator(part).first().evaluate(async e => { const look = () => [e, ...e.querySelectorAll("*")].map(x => { const c = getComputedStyle(x); return c.transform + c.opacity; }), before = look(); await new Promise(r => setTimeout(r, 700)); const after = look(); return after.filter((v, i) => v !== before[i]).length; });
    for (const route of ["", "projetos", "configuracoes"]) {
      await p.goto(`${server.url}/#/${route}`); await p.locator(".side-scene").waitFor();
      for (const part of parts) if (await p.locator(part).count()) expect(await drawn(part), `${part} em ${date}, ${route || "inicio"}`).toBeGreaterThan(2);
      const scene = (await p.locator(".side-scene").boundingBox())!, low = (await p.locator("aside .low a").first().boundingBox())!;
      expect(low.y - scene.y - scene.height).toBeLessThan(20);
    }
    if (process.env.HARNESS_FOTOS) await p.screenshot({ path: `${process.env.HARNESS_FOTOS}/nova-paisagem-${date}.png` });
    await p.setViewportSize({ width: 1280, height: 560 }); await expect(p.locator(".side-scene")).toHaveCount(0);
    await p.close();
  }
});

test("barra da janela: só no programa, com busca pelo teclado, e a página só pede, nunca comanda", async ({ browser }) => {
  await open(""); await expect(page.locator(".title-bar")).toHaveCount(0);
  const own = await browser.newPage(); await own.addInitScript(() => { (window as any).primorionJanela = { barra: true }; (window as any).asked = []; window.open = ((url: string) => { (window as any).asked.push(url); return null; }) as typeof window.open; });
  await own.goto(`${server.url}/#/projetos`);
  await own.getByRole("button", { name: "Minimizar" }).click(); await own.getByRole("button", { name: "Maximizar" }).click();
  await own.evaluate(() => dispatchEvent(new CustomEvent("primorion-janela", { detail: true })));
  await expect(own.getByRole("button", { name: "Restaurar" })).toBeVisible();
  await own.getByRole("button", { name: "Fechar a janela" }).click();
  expect(await own.evaluate(() => (window as any).asked)).toEqual(["minimizar", "maximizar", "esconder"].map(w => `http://acao.harness/${w}`));
  await own.keyboard.press("Control+k"); await own.keyboard.type("apar"); await own.keyboard.press("Enter");
  await expect(own).toHaveURL(/configuracoes\/aparencia$/);
  await own.getByRole("button", { name: "Voltar" }).first().click(); await expect(own).toHaveURL(/projetos$/);
  await own.close();
});

test("abre toda tela no computador e no celular", async () => {
  await open("");
  await expect(page.getByRole("heading", { name: "Vamos começar?" })).toBeVisible();
  await photo("vazio");
  for (const width of [1366, 390]) {
    await page.setViewportSize({ width, height: 768 });
    for (const route of ["", "painel", "projetos", "execucoes", "workflows", "agentes", "skills", "mcps", "erros", "diagnostico", "configuracoes", "configuracoes/aparencia", "configuracoes/animacoes", "configuracoes/ias", "configuracoes/backup", "configuracoes/atualizacao", "ajuda", "novidades", "loja", "loja/agentes", "loja/meus-itens", "loja/seguranca", "loja/banco-sem-susto"]) {
      await open(route);
      expect(await page.locator("main").innerText(), route).not.toMatch(/undefined|NaN|\[object/);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${route} em ${width}`).toBeLessThanOrEqual(width);
    }
  }
  await page.setViewportSize({ width: 1366, height: 768 });
});

test("início e projetos: dizem o que falta, o pedido escrito não se perde, e cada forma de ver mostra o mesmo", async () => {
  const names = ["Loja Aurora", "Central de notas", "Agenda da clínica"];
  for (const [i, name] of names.entries()) { mkdirSync(folder(`nova-${i}`), { recursive: true }); await send("projects", { name, description: "", rootPath: folder(`nova-${i}`), workflowId: "implementacao", team: ["planejamento", "engenharia", "qualidade", "revisao"], allowAgents: false, checks: [], mainKind: "completo", parts: [] }); }
  await open("");
  await expect(page.getByRole("heading", { name: "O que vamos fazer hoje?" })).toBeVisible();
  await expect(page.getByText("Tudo em dia. Nada espera você.")).toBeVisible();
  await page.getByLabel("Projeto").selectOption({ label: "Central de notas" });
  await page.getByLabel("O que você quer fazer").fill("Criar a busca por etiqueta");
  await page.keyboard.press("Enter");
  const form = page.getByRole("dialog");
  await expect(form.getByRole("heading", { name: "Executar Central de notas" })).toBeVisible();
  expect(await form.locator("input, textarea").evaluateAll(all => all.map(e => (e as HTMLInputElement).value))).toContain("Criar a busca por etiqueta");
  await photo("pedido");
  await form.getByRole("button", { name: "Fechar" }).click();
  await expect(page.getByLabel("O que você quer fazer")).toHaveValue("Criar a busca por etiqueta");
  // Two runs of one project: one waits a decision, the other was not started.
  const run = async (title: string) => {
    await open(""); await page.getByLabel("Projeto").selectOption({ label: "Loja Aurora" });
    await page.getByLabel("O que você quer fazer").fill(title); await page.getByRole("button", { name: "Conferir o pedido" }).click();
    await form.getByLabel("Critérios").fill("Funciona"); await form.getByRole("button", { name: "Criar execução" }).click();
    await expect(page.getByRole("heading", { name: new RegExp(title) })).toBeVisible();
  };
  await run("Tela de login");
  await page.getByRole("button", { name: "Iniciar execução" }).click();
  await expect(page.getByRole("button", { name: "Aprovar", exact: true })).toBeVisible();
  await photo("execucao");
  await run("Cadastro de produtos");
  await open("");
  const card = page.locator("article.item");
  await expect(card.filter({ hasText: "Tela de login" })).toContainText("Aprovar o resultado");
  await expect(card.filter({ hasText: "Cadastro de produtos" })).toContainText("Começar a execução");
  await photo("inicio");
  await open("projetos");
  await expect(page.locator(".project").filter({ hasText: "Loja Aurora" })).toContainText(/Esperando você[^]*Aprovar o resultado e mais 1/);
  await photo("projetos");
  await page.getByRole("button", { name: "Lista", exact: true }).click(); await photo("lista");
  await expect(page.locator(".lines li")).toHaveCount(3);
  await page.getByRole("button", { name: "Detalhes", exact: true }).click();
  await page.getByRole("button", { name: /^Nome/ }).click();
  await expect(page.locator("tbody tr").first()).toContainText("Agenda da clínica");
  await page.reload();
  await expect(page.locator("tbody tr")).toHaveCount(3);
  await page.getByLabel("Buscar projeto").fill("CLINICA");
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await page.getByLabel("Buscar projeto").fill(""); await photo("detalhes");
  await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; }); await photo("escuro");
  await expect(page.getByText(/interface antiga/i)).toHaveCount(0);
});

test("loja: abre sozinha no menu, instala o agente com a skill dele, uma vez só, e leva ao Estúdio", async () => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await open("");
  const menu = page.getByRole("navigation", { name: "Principal" });
  await expect(menu.getByRole("link", { name: "Fluxos" })).toBeVisible();
  await menu.getByRole("button", { name: "Loja" }).click();
  await expect(menu.getByRole("link", { name: "Fluxos" })).toHaveCount(0);
  await expect(menu.getByRole("link", { name: "Agentes" })).toHaveCount(1);
  await menu.getByRole("link", { name: "Explorar" }).click(); await photo("loja");
  // Filters add up, the numbers follow, and one click undoes all.
  const cards = page.locator(".offer"), everything = await cards.count(), kinds = page.getByRole("group", { name: "Tipo" }), areas = page.getByRole("group", { name: "Área" });
  await kinds.getByRole("button", { name: /Skills/ }).click(); await expect(cards).toHaveCount(5);
  await areas.getByRole("button", { name: /Banco de dados/ }).click(); await expect(cards).toHaveCount(1);
  await kinds.getByRole("button", { name: "Tudo" }).click(); await expect(cards).toHaveCount(2);
  await page.getByLabel("O que você já tem").selectOption("sim"); await page.getByLabel("Buscar na Loja").fill("nada disso"); await expect(page.getByText("Nada com esses filtros")).toBeVisible();
  await page.getByRole("button", { name: "Limpar filtros" }).first().click(); await expect(cards).toHaveCount(everything);
  expect(new Set(await page.locator(".kind").evaluateAll(all => all.map(e => getComputedStyle(e).color))).size).toBe(2);
  await menu.getByRole("link", { name: "Agentes" }).click();
  await expect(page.locator(".offer .badge", { hasText: "Skill" })).toHaveCount(0);
  await page.getByLabel("Buscar agentes").fill("tabelas");
  await page.locator(".offer").click();
  await expect(page.getByRole("heading", { name: "Cuidado com o banco" })).toBeVisible(); await photo("loja-item");
  await page.getByRole("button", { name: "Instalar" }).click();
  await expect(page.getByText("Instalado", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Instalar" })).toHaveCount(0);
  await menu.getByRole("link", { name: "Meus itens" }).click();
  await expect(page.locator(".offer", { hasText: "Cuidado com o banco" })).toHaveCount(1);
  await expect(page.locator(".offer", { hasText: "Banco sem susto" })).toHaveCount(1);
  await expect(page.locator(".offer", { hasText: "Caçador de lentidão" })).toHaveCount(0);
  await open("loja/cuidado-com-o-banco");
  await page.getByRole("button", { name: "Abrir no Estúdio" }).click();
  await expect(menu.getByRole("link", { name: "Agentes" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByLabel("Nome", { exact: true })).toHaveValue("Cuidado com o banco");
  await open("loja/banco-sem-susto"); await photo("loja-skill");
});

test("projeto e execução: as partes abrem, o pedido vem preenchido, e a decisão fica à vista", async () => {
  await open("projetos"); await page.getByRole("button", { name: "Ícones" }).click();
  await page.locator(".project").filter({ hasText: "Loja Aurora" }).click();
  await expect(page.getByRole("heading", { name: "Esperando você neste projeto" })).toBeVisible(); await photo("projeto");
  await page.getByLabel("O que você quer fazer").fill("Recuperar senha"); await page.getByRole("button", { name: "Conferir o pedido" }).click();
  await expect(page.getByRole("dialog").locator("input, textarea").first()).toBeVisible();
  expect(await page.getByRole("dialog").locator("input, textarea").evaluateAll(all => all.map(e => (e as HTMLInputElement).value))).toContain("Recuperar senha");
  await page.getByRole("dialog").getByRole("button", { name: "Fechar" }).click();
  for (const tab of ["Documentos", "Configurar", "Execuções"]) { await page.getByRole("tab", { name: tab }).click(); await photo(`projeto-${tab.slice(0, 4)}`); expect(await page.locator("main").innerText()).not.toMatch(/undefined|NaN|\[object/); }
  await page.locator(".runs-table").getByRole("button", { name: /Tela de login/ }).click();
  await expect(page.getByRole("button", { name: "Aprovar", exact: true })).toBeVisible();
  await page.getByRole("button", { name: /^Detalhes/ }).click();
  await expect(page.getByRole("heading", { name: "Critérios de aceite" })).toBeVisible(); await photo("execucao-aberta");
  await page.getByRole("button", { name: "Aprovar", exact: true }).click();
  await page.getByLabel("Motivo da decisão").fill("Conferido"); await page.getByRole("dialog").getByRole("button", { name: "Aprovar" }).click();
  await expect(page.getByRole("button", { name: "Aprovar", exact: true })).toHaveCount(0);
  await open("execucoes"); await photo("execucoes");
  await page.getByRole("button", { name: "Esperando você" }).click();
  await expect(page.locator(".runs-table tbody tr")).toHaveCount(1);
  await page.getByLabel("Buscar execução").fill("nada disso"); await page.getByRole("button", { name: "Limpar os filtros" }).click();
  await expect(page.locator(".runs-table tbody tr")).toHaveCount(2);
  await open("painel"); await photo("painel"); await open("configuracoes/ias"); await photo("config-ias"); await open("configuracoes"); await photo("config");
  await open("novidades"); await expect(page.locator(".release").first()).toContainText("Você está aqui"); await photo("novidades");
  expect(await page.locator("main").innerText()).not.toMatch(/—|\*\*/);
});
