import { expect, test, type Page } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { folder, opened, published, start } from "./servidor.ts";

test.describe.configure({ mode: "serial" });
let server: Awaited<ReturnType<typeof start>>;
let page: Page;
const problems: string[] = [];
const open = async (route: string) => { await page.goto(`${server.url}/#/${route}`); await page.reload(); await page.locator("main").waitFor(); };
test.beforeAll(async ({ browser }) => {
  server = await start();
  page = await browser.newPage();
  page.on("pageerror", e => problems.push(e.message));
  page.on("console", m => { if (m.type() === "error") problems.push(m.text()); });
});
test.afterEach(() => { expect(problems.splice(0)).toEqual([]); });
test.afterAll(async () => { await page.close(); await server.close(); });

const SCREENS = ["", "painel", "projetos", "execucoes", "workflows", "agentes", "skills", "mcps", "erros", "diagnostico", "configuracoes", "configuracoes/aparencia", "configuracoes/animacoes", "configuracoes/ias", "configuracoes/backup", "configuracoes/atualizacao", "loja", "loja/temas", "loja/fluxos", "loja/meus-itens", "loja/criar-tema", "loja/com-seguranca", "ajuda", "novidades"];
test("toda tela abre vazia, no computador e no celular, sem texto quebrado", async () => {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const route of SCREENS) {
      await open(route);
      await expect(page.locator("main h1")).toBeVisible();
      expect(await page.locator("main").innerText(), route).not.toMatch(/undefined|NaN|\[object/);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${route} em ${width}`).toBeLessThanOrEqual(width);
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
});

const tab = (name: string | RegExp) => page.getByRole("tab", { name }).click();
/** What a person sees as "crooked": boxes side by side that start at different heights, empty labels, text outside its box. */
const crooked = () => page.evaluate(() => {
  const found: string[] = [], seen = (e: Element) => (e as HTMLElement).innerText.trim().slice(0, 40), top = (e: Element) => e.getBoundingClientRect();
  const main = document.querySelector("main")!;
  for (const grid of main.querySelectorAll(".grid, .form2, .form3")) {
    const first = [...grid.children].map(c => c.matches(".stack") ? c.firstElementChild ?? c : c).filter(c => top(c).height);
    for (const a of first) for (const b of first) if (a !== b && top(a).left < top(b).left && Math.abs(top(a).top - top(b).top) > 1 && Math.abs(top(a).top - top(b).top) < 60) found.push(`desalinhado: “${seen(a)}” e “${seen(b)}”`);
  }
  for (const badge of main.querySelectorAll(".badge")) if (top(badge).height && !seen(badge)) found.push("selo vazio");
  for (const card of main.querySelectorAll(".card")) for (const e of card.querySelectorAll("*")) if (top(e).width && !e.closest(".scroll, .canvas, .editor, svg, pre, .hidden") && top(e).right > top(card).right + 1) found.push(`sai da caixa: “${seen(e)}”`);
  return [...new Set(found)];
});
test("nada torto: caixas alinhadas, nenhum selo vazio, nada fora da caixa, nos dois temas", async () => {
  for (const theme of ["dark", "light"]) {
    await fetch(`${server.url}/api/settings`, { method: "POST", headers: { Authorization: `Bearer ${server.token}`, "Content-Type": "application/json" }, body: JSON.stringify({ projectsRoot: "", theme, density: "comfortable" }) });
    for (const width of [1440, 1100, 390]) {
      await page.setViewportSize({ width, height: 900 });
      for (const route of SCREENS) {
        await open(route);
        if (route === "diagnostico") await expect(page.getByText("Verificando")).toHaveCount(0, { timeout: 20_000 });
        expect(await crooked(), `${route || "inicio"} em ${width}, ${theme}`).toEqual([]);
      }
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
});

test("dois projetos: arquivar um não mexe no outro, e ele volta igual", async () => {
  for (const name of ["Alfa", "Beta"]) {
    await open("projetos/novo");
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Pasta do projeto").fill(folder(name.toLowerCase()));
    await dialog.getByLabel("Nome", { exact: true }).fill(name);
    await dialog.getByLabel("Descrição").fill(`Projeto ${name}`);
    await dialog.getByRole("button", { name: "Salvar projeto" }).click();
    await expect(dialog).toHaveCount(0);
  }
  const ask = page.getByLabel("O que você quer fazer");
  await tab("Configurar");
  await page.getByRole("button", { name: "Arquivar projeto" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Voltar" }).click();
  await tab("Resumo");
  await expect(ask).toBeEnabled();
  await tab("Configurar");
  await page.getByRole("button", { name: "Arquivar projeto" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Arquivar" }).click();
  await expect(page.getByRole("button", { name: "Reativar projeto" })).toBeVisible();
  await tab("Resumo");
  await expect(page.getByText("Este projeto está arquivado.")).toBeVisible();
  await expect(ask).toHaveCount(0);
  await open("projetos");
  const main = page.locator("main");
  await expect(main.getByText("Alfa", { exact: true })).toBeVisible();
  await expect(main.getByText("Beta", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Arquivados" }).click();
  await main.getByText("Beta", { exact: true }).click();
  await tab("Configurar");
  await page.getByRole("button", { name: "Reativar projeto" }).click();
  await expect(page.getByRole("button", { name: "Arquivar projeto" })).toBeVisible();
  await tab("Resumo");
  await expect(ask).toBeEnabled();
  await open("projetos");
  for (const name of ["Alfa", "Beta"]) await expect(main.getByText(name, { exact: true })).toBeVisible();
});

test("configurações valem na hora e continuam depois de recarregar; uma não muda a outra", async () => {
  await open("configuracoes/aparencia");
  const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
  const other = await theme() === "dark" ? "light" : "dark";
  const density = await page.getByLabel("Espaço entre as coisas").inputValue();
  await page.getByLabel("Claro ou escuro").selectOption(other);
  await expect.poll(theme).toBe(other);
  await page.reload();
  await expect.poll(theme).toBe(other);
  await expect(page.getByLabel("Espaço entre as coisas")).toHaveValue(density);
  // The theme of the computer, also when it changes with the screen open.
  await page.getByLabel("Claro ou escuro").selectOption("system");
  for (const scheme of ["dark", "light", "dark"] as const) { await page.emulateMedia({ colorScheme: scheme }); await expect.poll(theme).toBe(scheme); }
  await page.reload();
  await expect.poll(theme).toBe("dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.getByLabel("Claro ou escuro").selectOption(other);
  await open("configuracoes/geral");
  await page.getByRole("button", { name: "Procurar" }).click();
  await page.getByRole("button", { name: "Abrir a janela do computador" }).click();
  await expect(page.getByLabel("Pasta onde ficam os seus projetos")).toHaveValue(folder("beta"));
  await page.reload();
  await expect(page.getByLabel("Pasta onde ficam os seus projetos")).toHaveValue(folder("beta"));
  await expect.poll(theme).toBe(other);
  await open("configuracoes/ias");
  await page.getByRole("button", { name: "Ativar" }).first().click();
  await expect(page.getByRole("dialog", { name: /^Ativar o/ })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Voltar" }).click();
});

test("parar tudo: desistir não para nada; parar avisa em toda tela, continua depois de recarregar e volta", async () => {
  // The button only exists while something works. The answer of the program says that one run does.
  const api = (route: string, body?: object) => fetch(`${server.url}/api/${route}`, { ...(body ? { method: "POST", body: JSON.stringify(body) } : {}), headers: { Authorization: `Bearer ${server.token}`, "Content-Type": "application/json" } }).then(r => r.json() as any);
  const { projects } = await api("state"), run = { id: "EX-9", projectId: projects[0].id, title: "Trabalhando", state: "RUNNING", nodeName: "Plano", working: true, version: 1, createdAt: Date.now() };
  await page.route("**/api/state", async route => { const response = await route.fetch(), state = await response.json(); await route.fulfill({ response, json: { ...state, runs: state.settings.paused ? state.runs : [run, ...state.runs] } }); });
  await open("projetos");
  await expect(page.getByRole("button", { name: "Parar os agentes" })).toBeVisible();
  const stop = page.getByRole("banner").getByRole("button", { name: "Parar os agentes" }), dialog = page.getByRole("dialog");
  await stop.click();
  await dialog.getByRole("button", { name: "Voltar" }).click();
  await expect(page.getByText("Tudo está parado.")).toHaveCount(0);
  await stop.click();
  await dialog.getByRole("button", { name: "Parar os agentes" }).click();
  await expect(page.getByText("Tudo está parado.")).toBeVisible();
  await expect(stop).toHaveCount(0);
  await open("ajuda");
  await expect(page.getByText("Tudo está parado.")).toBeVisible();
  await open("diagnostico");
  for (const name of ["Procurar atualizações", "Verificar de novo"]) { const button = page.getByRole("button", { name }); if (await button.count()) await expect(button).toBeDisabled(); }
  await page.getByRole("button", { name: "Voltar a trabalhar" }).click();
  await expect(stop).toBeVisible();
  await page.unroute("**/api/state");
});

test("duas abas: a que ficou aberta com escolhas antigas não desfaz as da outra", async () => {
  const get = async () => (await (await fetch(`${server.url}/api/state`, { headers: { Authorization: `Bearer ${server.token}` } })).json() as any).settings;
  const post = (route: string, body: object) => fetch(`${server.url}/api/${route}`, { method: "POST", headers: { Authorization: `Bearer ${server.token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  await open("configuracoes/ias");
  const use = (name: string) => page.getByLabel(`Onde usar ${name}`);
  // Before the activation there is one button, and no switch that would mean nothing yet.
  await expect(page.getByRole("button", { name: "Ativar", exact: true })).toHaveCount(4);
  await expect(use("Codex")).toHaveCount(0);
  const density = (await get()).density === "compact" ? "comfortable" : "compact";
  // This tab stops hearing about changes, as one left behind: what it shows is old when it saves.
  const old = JSON.stringify(await (await fetch(`${server.url}/api/state`, { headers: { Authorization: `Bearer ${server.token}` } })).json());
  await page.route("**/api/state", route => route.fulfill({ contentType: "application/json", body: old }));
  await post("settings", { density });
  await post("preferences", { ai: "codex", off: true });
  await page.evaluate(() => { location.hash = "#/configuracoes/aparencia"; });
  await page.getByLabel("Claro ou escuro").selectOption((await get()).theme === "dark" ? "light" : "dark");
  await expect(page.getByText("Escolha salva.")).toBeVisible();
  await post("preferences", { ai: "claude-code", off: true });
  await expect.poll(async () => { const s = await get(); return [s.density, s.off.split(",").sort().join(",")]; }).toEqual([density, "claude-code,codex"]);
  await page.unroute("**/api/state");
  for (const ai of ["codex", "claude-code"]) await post("preferences", { ai, off: false });
  await page.reload();
});

test("abrir em: cada botão abre a pasta do projeto certo, e a falta do VS Code é explicada", async () => {
  await open("projetos");
  await page.locator("main").getByText("Beta", { exact: true }).click();
  await page.getByRole("button", { name: "Terminal", exact: true }).click();
  await expect(page.getByText("Abrindo: Terminal.")).toBeVisible();
  await page.getByRole("button", { name: "Pasta", exact: true }).click();
  await expect(page.getByText("Abrindo: Pasta.")).toBeVisible();
  await page.getByRole("button", { name: "VS Code", exact: true }).click();
  await expect(page.getByText(/Não encontrei o VS Code/)).toBeVisible();
  await page.getByRole("button", { name: "Workspace do VS Code" }).click();
  await expect.poll(() => opened.length).toBe(4);
  await expect.poll(() => problems.length).toBe(2);
  expect(opened.slice(0, 3)).toEqual([["terminal", "beta"], ["folder", "beta"], ["editor", "beta"]]);
  expect(opened[3]![0]).toBe("editor");
  expect(opened[3]![1]).toMatch(/beta\.code-workspace$/i);
  expect(problems.splice(0).every(p => p.includes("409"))).toBe(true);
});

test("o que entregar: documentos não pedem testes; código pede, sugere pela pasta, e um projeto não muda o outro", async () => {
  writeFileSync(path.join(folder("alfa"), "Alfa.sln"), "");
  for (const [name, language, offered] of [["Alfa", "C# (.NET)", 1], ["Beta", "Python", 5]] as const) {
    await open("projetos");
    await page.locator("main").getByText(name, { exact: true }).click();
    await page.getByLabel("O que você quer fazer").fill("Cadastro de produtos");
    await page.getByRole("button", { name: "Conferir o pedido" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Modo").selectOption("real");
    await expect(dialog.getByLabel(/Só documentação/)).toBeChecked();
    const question = dialog.getByText("Como saber se o código funciona?");
    await expect(question).toHaveCount(0);
    await dialog.getByLabel(/Documentação e código/).check();
    await expect(question).toBeVisible();
    await expect(dialog.locator(".notice.info .row button")).toHaveCount(offered);
    await dialog.getByRole("button", { name: language, exact: true }).click();
    await expect(question).toHaveCount(0);
    await expect(dialog.getByLabel(/Documentação e código/)).toBeChecked();
    await dialog.getByLabel(/Só documentação/).check();
    await expect(dialog.getByLabel(/Documentação e código/)).not.toBeChecked();
    await dialog.getByRole("button", { name: "Voltar" }).click();
  }
});

test("duas execuções simuladas: concluir uma não muda a outra", async () => {
  for (const title of ["Primeira", "Segunda"]) {
    await open("execucoes");
    await page.getByRole("button", { name: /Nova execução/ }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Título").fill(title);
    await dialog.getByLabel("Critérios").fill("Funciona");
    await dialog.getByRole("button", { name: "Criar execução" }).click();
    await expect(page.getByRole("heading", { name: new RegExp(title) })).toBeVisible();
  }
  await page.getByRole("button", { name: "Iniciar execução" }).click();
  await page.getByRole("button", { name: "Aprovar", exact: true }).click();
  const dialog = page.getByRole("dialog");
  if (await dialog.getByRole("textbox").count()) await dialog.getByRole("textbox").fill("Conferido");
  await dialog.getByRole("button", { name: "Aprovar" }).click();
  await open("execucoes");
  const history = page.locator(".runs-table tbody tr");
  await expect(history.filter({ hasText: "Segunda" })).toContainText("Concluída");
  await expect(history.filter({ hasText: "Primeira" })).toContainText("Começar a execução");
});

test("dois workflows: criar e desligar etapa em um não muda o outro", async () => {
  await open("workflows/novo");
  await page.getByLabel("Nome do fluxo").fill("Rápido");
  await page.getByRole("group", { name: "Componentes ligados" }).getByLabel("Revisão independente").uncheck();
  await expect(page.getByText("Tudo certo com as etapas")).toBeVisible();
  await page.getByRole("button", { name: "Salvar versão" }).click();
  await expect(page.getByText("Versão 1 salva")).toBeVisible();
  await page.getByRole("button", { name: "Implementação", exact: true }).click();
  await expect(page.getByRole("group", { name: "Componentes ligados" }).getByLabel("Revisão independente")).toBeChecked();
});

test("caixa fechada continua fechada depois de reabrir o Primorion, e as outras não mudam", async () => {
  await open("diagnostico");
  const box = (name: RegExp) => page.getByRole("button", { name });
  await expect(box(/O Primorion precisa destas/)).toHaveAttribute("aria-expanded", "true");
  await box(/O Primorion precisa destas/).click();
  await box(/IAs que fazem o trabalho/).click();
  await expect(box(/IAs que fazem o trabalho/)).toHaveAttribute("aria-expanded", "false");
  await expect.poll(async () => (await (await fetch(`${server.url}/api/state`, { headers: { Authorization: `Bearer ${server.token}` } })).json() as any).settings.closed).toBe("diag-essential,diag-agent");
  await page.goto("about:blank"); // An open page would complain while the server is away.
  await server.close();
  server = await start(Number(new URL(server.url).port));
  await open("diagnostico");
  await expect(box(/O Primorion precisa destas/)).toHaveAttribute("aria-expanded", "false");
  await expect(box(/IA no seu próprio computador/)).toHaveAttribute("aria-expanded", "true");
  await box(/O Primorion precisa destas/).click();
  await expect(page.getByText("É o que faz o Primorion rodar.")).toBeVisible();
  { await page.getByRole("button", { name: /^Detalhes: / }).first().click(); await expect(page.getByRole("link", { name: "Página oficial" })).toHaveAttribute("href", /^https:/); }
});

test("aprovar uma IA para os projetos e montar a fila de reservas de um agente", async () => {
  await open("configuracoes/ias");
  const codex = page.getByLabel("Onde usar Codex"), off = (value: boolean) => page.evaluate(async v => { const t = document.querySelector<HTMLMetaElement>('meta[name="harness-token"]')!.content; await fetch("/api/preferences", { method: "POST", headers: { Authorization: `Bearer ${t}`, "Content-Type": "application/json" }, body: JSON.stringify({ ai: "codex", off: v }) }); }, value);
  await off(true);
  await page.reload();
  await expect(codex).toHaveValue("off");
  if (process.env.HARNESS_FOTOS) await page.screenshot({ path: `${process.env.HARNESS_FOTOS}/ias.png` });
  await codex.selectOption("projects");
  await expect(page.getByText("Codex: na conversa e nos projetos.")).toBeVisible();
  await expect(codex).toHaveCount(0);
  await page.getByRole("button", { name: "Ativar", exact: true }).nth(2).click();
  await expect(page.getByRole("dialog", { name: "Ativar o Gemini" })).toContainText("nenhum projeto seu é usado");
  if (process.env.HARNESS_FOTOS) await page.screenshot({ path: `${process.env.HARNESS_FOTOS}/ativar.png` });
  await page.getByRole("button", { name: "Voltar", exact: true }).click();
  await open("agentes/novo");
  await expect(page.getByLabel("Reserva 1", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "+ Outra IA de reserva" }).click();
  await expect(page.getByLabel("Reserva 1", { exact: true })).toHaveValue("codex");
  await page.getByRole("button", { name: "+ Outra IA de reserva" }).click();
  await expect(page.getByLabel("Reserva 2", { exact: true })).toHaveValue("gemini");
  await page.getByRole("button", { name: "+ Outra IA de reserva" }).click();
  await expect(page.getByRole("button", { name: "+ Outra IA de reserva" })).toHaveCount(0);
  for (const name of ["opencode", "Gemini"]) await page.getByRole("button", { name: `Tirar ${name}` }).click();
  // Choosing one that is already in the line trades places.
  await page.getByLabel("IA principal").selectOption("codex");
  await expect(page.getByLabel("Reserva 1", { exact: true })).toHaveValue("claude-code");
  if (process.env.HARNESS_FOTOS) await page.screenshot({ path: `${process.env.HARNESS_FOTOS}/fila.png` });
  await page.getByRole("button", { name: "Tirar Claude Code" }).click();
  await expect(page.getByLabel("IA principal")).toHaveValue("codex");
  await page.reload();
});

test("ligar e desligar uma IA, e levar tudo em um backup", async () => {
  await open("configuracoes/ias");
  const post = (body: object) => fetch(`${server.url}/api/preferences`, { method: "POST", headers: { Authorization: `Bearer ${server.token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  await post({ ai: "codex", use: "off" });
  await page.reload();
  await expect(page.getByLabel("Onde usar Codex")).toHaveValue("off");
  await open("configuracoes/backup");
  const saved = page.waitForEvent("download");
  await page.getByRole("button", { name: "Criar backup" }).click();
  const file = await (await saved).path();
  const backup = JSON.parse(readFileSync(file, "utf8"));
  expect([backup.settings.off, backup.projects.length, backup.items.workflow.length]).toEqual(["codex", 2, 3]);
  await post({ ai: "codex", use: "projects" });
  await page.getByLabel("Arquivo de backup").setInputFiles(file);
  await page.getByRole("dialog").getByRole("button", { name: "Restaurar" }).click();
  await expect(page.getByText("Backup restaurado.")).toBeVisible();
  await open("configuracoes/ias");
  await expect(page.getByLabel("Onde usar Codex")).toHaveValue("off");
  await open("configuracoes/backup");
  await page.getByLabel("Arquivo de backup").setInputFiles({ name: "foto.json", mimeType: "application/json", buffer: Buffer.from("isto não é JSON") });
  await expect(page.getByRole("alert")).toContainText("Não consegui ler este arquivo");
});

test("descartar uma mudança não salva nada", async () => {
  await open("agentes/engenharia");
  const name = page.getByLabel("Nome", { exact: true });
  await name.fill("Outro nome");
  await expect(page.getByText("Alterações não salvas")).toBeVisible();
  await page.getByRole("button", { name: "Descartar" }).click();
  await expect(name).toHaveValue("Engenharia");
  await expect(page.getByText("Versão 1 deste agente")).toBeVisible();
});

test("workflow: arrastar o fundo leva o desenho para qualquer lado, sem mudar nada, e Ver tudo traz de volta", async () => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open("workflows/implementacao-com-design");
  const canvas = page.getByRole("group", { name: /Desenho do fluxo/ }), step = canvas.getByRole("button", { name: /^Plano/ });
  await canvas.scrollIntoViewIfNeeded();
  await page.getByRole("button", { name: "Ver tudo" }).click();
  const box = (await canvas.boundingBox())!, before = (await step.boundingBox())!;
  for (const n of await canvas.locator(".node").all()) { const b = (await n.boundingBox())!; expect(b.x >= box.x && b.y >= box.y && b.x + b.width <= box.x + box.width && b.y + b.height <= box.y + box.height).toBe(true); }
  await page.mouse.move(box.x + box.width - 12, box.y + box.height - 12);
  await page.mouse.down(); await page.mouse.move(box.x + box.width - 212, box.y + box.height - 162, { steps: 4 }); await page.mouse.up();
  const moved = (await step.boundingBox())!;
  expect([Math.round(moved.x - before.x), Math.round(moved.y - before.y)]).toEqual([-200, -150]);
  await expect(page.getByText("Rascunho · não salvo")).toHaveCount(0);
  await page.getByRole("button", { name: "Ver tudo" }).click();
  expect(Math.round((await step.boundingBox())!.x)).toBe(Math.round(before.x));
  // Moving a step follows the pointer at any zoom.
  await page.getByRole("button", { name: "Diminuir" }).click();
  const small = (await step.boundingBox())!;
  await page.mouse.move(small.x + 20, small.y + 12); await page.mouse.down(); await page.mouse.move(small.x + 80, small.y + 72, { steps: 4 }); await page.mouse.up();
  const after = (await step.boundingBox())!;
  expect(Math.abs(after.x - small.x - 60)).toBeLessThan(6); expect(Math.abs(after.y - small.y - 60)).toBeLessThan(6);
  await page.getByRole("button", { name: "Descartar" }).click();
});
test("caixas de texto crescem com o que se escreve", async () => {
  await open("agentes/engenharia");
  const area = page.getByLabel("O que este agente deve fazer");
  await area.fill("uma linha");
  const height = async () => (await area.boundingBox())!.height, short = await height();
  await area.fill(Array(30).fill("linha").join("\n"));
  expect(await height()).toBeGreaterThan(short + 300);
  expect(await area.evaluate(e => e.scrollHeight <= e.clientHeight + 2)).toBe(true);
  await page.getByRole("button", { name: "Descartar" }).click();
});

test("novidades: função nova avisa uma vez no canto e some; correção não avisa", async () => {
  await open("");
  const news = page.getByText("Chegou novidade no Primorion");
  await expect(news).toHaveCount(0);
  const seen = (version: string) => page.evaluate(v => localStorage.setItem("harness-versao-vista", v), version);
  const now = await page.evaluate(() => localStorage.getItem("harness-versao-vista")!);
  await seen(`${now.split(".").slice(0, 2).join(".")}.999`);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(news).toHaveCount(0);
  await seen("0.1.0");
  await page.reload();
  await expect(news).toBeVisible();
  if (process.env.HARNESS_FOTOS) await page.screenshot({ path: `${process.env.HARNESS_FOTOS}/novidade.png` });
  await page.getByRole("link", { name: "Ver o que mudou", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Novidades" })).toBeVisible();
  await expect(news).toHaveCount(0);
  await page.reload();
  await expect(news).toHaveCount(0);
});

test("atualização: um aviso em qualquer tela, um botão para cada passo, e reiniciar agora ou depois", async () => {
  await open("configuracoes/atualizacao");
  const check = page.getByRole("button", { name: "Verificar atualizações" }), answer = page.locator(".notice[role=status]"), link = page.locator(".version"), pop = page.locator(".update-pop");
  const installed = (await link.textContent())!.match(/\d+\.\d+\.\d+/)![0];
  for (const [version, told] of [["", "Confira a internet"], [installed, "O Primorion está atualizado"], ["99.0.0", "A versão 99.0.0 está disponível"]] as const) {
    published.version = version;
    await expect(pop).toHaveCount(0);
    await check.click();
    await expect(answer).toContainText(told);
  }
  await expect(link).toHaveText(`Versão ${installed} · há a 99.0.0`);
  await expect(check).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Atualizar para a 99.0.0" })).toBeVisible();
  await open("projetos");
  await expect(pop).toContainText("Nova versão do Primorion");
  if (process.env.HARNESS_FOTOS) await page.screenshot({ path: `${process.env.HARNESS_FOTOS}/atualizar.png` });
  published.good = false;
  await pop.getByRole("button", { name: "Atualizar" }).click();
  await expect(pop).toContainText("não tem a assinatura do Primorion");
  published.good = true;
  await pop.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(pop).toContainText("está disponível");
  await pop.getByRole("button", { name: "Atualizar" }).click();
  await expect(pop).toContainText("Pronta para instalar");
  if (process.env.HARNESS_FOTOS) await page.screenshot({ path: `${process.env.HARNESS_FOTOS}/reiniciar.png` });
  expect(server.leaving()).toBe(null);
  await pop.getByRole("button", { name: "Depois" }).click();
  await expect(pop).toHaveCount(0);
  expect(path.basename(server.leaving()!)).toBe("Primorion_99.0.0_x64-setup.exe");
  await open("configuracoes/atualizacao");
  await expect(answer).toContainText("Ela entra sozinha quando você desligar o Primorion");
  await page.getByText("O que muda na 99.0.0").click();
  await expect(page.getByText("exemplo de novidade")).toBeVisible();
  expect(published.opened).toEqual([]);
  await page.getByRole("button", { name: "Instalar e reiniciar" }).click();
  await expect.poll(() => published.opened).toEqual(["Primorion_99.0.0_x64-setup.exe"]);
});

test("programa: onde abrir e como procurar atualizações ficam guardados, cada um no seu lugar", async () => {
  await open("configuracoes");
  await page.getByLabel("Abrir o Primorion em").selectOption("browser");
  await open("configuracoes/atualizacao");
  await page.getByLabel("Procurar versões novas").selectOption("manual");
  await expect(page.getByText(/salv|trocad|guardad/i).first()).toBeVisible();
  await open("configuracoes/geral");
  await expect(page.getByLabel("Abrir o Primorion em")).toHaveValue("browser");
  await open("configuracoes/atualizacao");
  await expect(page.getByLabel("Procurar versões novas")).toHaveValue("manual");
});
