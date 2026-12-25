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

test("interface nova: é a padrão, abre toda tela no computador e no celular", async () => {
  await open("");
  await expect(page.getByRole("heading", { name: "Vamos começar?" })).toBeVisible();
  await photo("vazio");
  for (const width of [1366, 390]) {
    await page.setViewportSize({ width, height: 768 });
    for (const route of ["", "painel", "projetos", "execucoes", "workflows", "agentes", "skills", "mcps", "erros", "diagnostico", "configuracoes", "configuracoes/aparencia", "configuracoes/ias", "configuracoes/backup", "configuracoes/atualizacao", "ajuda", "novidades", "loja", "loja/agentes", "loja/meus-itens", "loja/seguranca", "loja/banco-sem-susto"]) {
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
  await page.getByRole("button", { name: "Interface antiga" }).click();
  await expect(page.getByRole("heading", { name: "Visão geral" })).toBeVisible();
});

test("loja: abre sozinha no menu, instala o agente com a skill dele, uma vez só, e leva ao Estúdio", async () => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.evaluate(() => localStorage.setItem("harness-interface", "nova"));
  await open("");
  const menu = page.getByRole("navigation", { name: "Principal" });
  await expect(menu.getByRole("link", { name: "Fluxos" })).toBeVisible();
  await menu.getByRole("button", { name: "Loja" }).click();
  await expect(menu.getByRole("link", { name: "Fluxos" })).toHaveCount(0);
  await expect(menu.getByRole("link", { name: "Agentes" })).toHaveCount(1);
  await menu.getByRole("link", { name: "Explorar" }).click(); await photo("loja");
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
