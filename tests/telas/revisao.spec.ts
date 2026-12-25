import { expect, test, type Page } from "@playwright/test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import path from "node:path";
import { fakeFigcraft } from "../../src/integrations/figcraft/fake.ts";
import { startServer } from "../../src/api/server.ts";
import { programIdentity, PROOFS, RealExecutor, supervisorDigest } from "../../src/core/runs/real-executor.ts";

/** Reviewing a result on the screen. The AI is a script that changes two files and answers the comments. */
test.describe.configure({ mode: "serial" });
test.skip(process.platform === "win32", "O substituto da IA é um script, que o Windows não abre como programa.");
let server: Awaited<ReturnType<typeof startServer>>;
let page: Page;
let notes = "";
const dir = mkdtempSync(path.join(tmpdir(), "harness-revisao-"));
const numbered = (n: number) => Array.from({ length: n }, (_, i) => `linha ${i + 1}`);
const post = async (route: string, body: object) => { const r = await fetch(`${server.url}/api/${route}`, { method: "POST", headers: { Authorization: `Bearer ${server.token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(await r.text()); return r.json() as Promise<any>; };

test.beforeAll(async ({ browser }) => {
  const project = path.join(dir, "projeto"), claude = path.join(dir, "claude"), evidencePath = path.join(dir, "prova.json");
  mkdirSync(project);
  writeFileSync(path.join(project, "a.md"), numbered(120).join("\n"));
  writeFileSync(path.join(project, "b.md"), numbered(200).join("\n"));
  writeFileSync(claude, `#!${process.execPath}
const fs = require("fs"), prompt = fs.readFileSync(0, "utf8"), args = process.argv.slice(2), schema = JSON.parse(args[args.indexOf("--json-schema") + 1]);
const swap = (file, from, to) => fs.writeFileSync(file, fs.readFileSync(file, "utf8").split("\\n").map(l => l === from ? to : l).join("\\n"));
const ids = [...prompt.matchAll(/^Comentário (\\d+), em/gm)].map(m => Number(m[1]));
if (schema.properties.resposta) { setTimeout(() => console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, total_cost_usd: 0, usage: {}, modelUsage: {}, permission_denials: [], structured_output: { resposta: "Pode seguir. **Falta** só o " + (prompt.includes("Resposta do responsável: Mongo") ? "teste do Mongo." : "banco.") } })), 700); return; }
let body = schema.properties.passos ? { resumo: "plano", passos: ["x"], riscos: [], pendencias: [] } : schema.properties.decisao ? { decisao: "aprovado", resumo: "ok", achados: [] } : { resumo: "feito", pendencias: [] };
if (schema.properties.respostas) { swap("b.md", "linha 50 nova", "linha 50 com seis"); body.respostas = ids.map((comentario, i) => i ? { comentario, decisao: "mantido", texto: "O nome já diz o que faz." } : { comentario, decisao: "corrigido", texto: "Eram seis. Incluí o que faltava." }); }
else if (prompt.includes("você só desenha")) { fs.mkdirSync("design", { recursive: true }); fs.writeFileSync("design/telas.json", JSON.stringify([{ type: "frame", name: "Login", width: 1440, height: 900 }])); fs.writeFileSync("design/especificacao.md", "# Telas"); }
else if (schema.properties.pendencias && !schema.properties.passos) { swap("a.md", "linha 60", "linha 60 nova"); swap("b.md", "linha 50", "linha 50 nova"); swap("b.md", "linha 150", "linha 150 nova"); }
if (schema.properties.passos && prompt.includes("Com perguntas")) body.perguntas = [{ pergunta: "Qual banco usar?", motivo: "O README cita dois.", opcoes: ["PostgreSQL", "Mongo"] }, { pergunta: "Quem pode apagar?", motivo: "Não está escrito.", opcoes: ["Só o administrador", "Todos"] }];
console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 }, modelUsage: {}, permission_denials: [], structured_output: body }));
`);
  chmodSync(claude, 0o755);
  writeFileSync(evidencePath, JSON.stringify({ schema: 1, host: hostname(), platform: process.platform, checkedAt: Date.now(), supervisor: supervisorDigest(), claudeVersion: "teste", program: programIdentity(claude), cases: PROOFS.claude.map(name => ({ name, passed: true, detail: "" })) }));
  server = await startServer({ port: 0, databasePath: path.join(dir, "r.sqlite"), real: new RealExecutor({ evidencePath, workspacesPath: path.join(dir, "trabalho"), claude: () => claude, codex: () => null, figcraft: () => fakeFigcraft(dir) }) });
  const state = await (await fetch(`${server.url}/api/state`, { headers: { Authorization: `Bearer ${server.token}` } })).json() as any;
  const saved = await post("projects", { name: "Notas", description: "x", rootPath: project, workflowId: "implementacao", team: state.agents.map((a: any) => a.id), allowAgents: true, checks: [] });
  const run = (await post("runs", { projectId: saved.id, title: "Notas", objective: "x", criteria: "x", scenario: "success", requireApproval: true, mode: "real", deliver: "documentos", budgetUsd: 0 }));
  await post(`runs/${run.id ?? run.run.id}/advance`, {});
  notes = saved.id;
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 } }); await page.addInitScript(() => { if (location.protocol === "http:") localStorage.setItem("harness-interface", "atual"); });
  await page.goto(`${server.url}/#/execucoes`);
  await expect(page.getByText("Decisão: aprovar o resultado?")).toBeVisible({ timeout: 30_000 });
});
test.afterAll(async () => { await page?.close(); await server?.close(); });

const file = () => page.locator("section.file");
const down = () => page.getByRole("button", { name: "Próxima alteração" }), up = () => page.getByRole("button", { name: "Alteração anterior" });
const see = async (option: string) => { await file().getByText("Visualização", { exact: true }).click(); await file().getByLabel(option).check(); await file().getByText("Visualização", { exact: true }).click(); };

test("setas: passam por cada alteração e seguem para o próximo arquivo, nos dois sentidos", async () => {
  await see("Lado a lado, antes e depois");
  await expect(file()).toHaveAttribute("aria-label", "a.md");
  await expect(file().getByText("1 de 1", { exact: true })).toBeVisible();
  await expect(page.getByText("linha 1", { exact: true }).first()).toBeAttached();
  await expect(page.locator("tr.here").getByText(" nova")).toBeInViewport();
  await expect(up()).toBeDisabled();
  for (const [at, line] of [["1 de 2", 50], ["2 de 2", 150]] as const) {
    await down().click();
    await expect(file()).toHaveAttribute("aria-label", "b.md");
    await expect(file().getByText(at, { exact: true })).toBeVisible();
    await expect(page.locator("tr.here")).toContainText(`linha ${line} nova`);
    await expect(page.locator("tr.here")).toBeInViewport();
  }
  await expect(down()).toBeDisabled();
  await up().click(); await up().click();
  await expect(file()).toHaveAttribute("aria-label", "a.md");
  await down().click(); await down().click();
  await page.getByRole("button", { name: "Arquivo anterior" }).click();
  await page.getByRole("button", { name: "Próximo arquivo" }).click();
  await expect(file().getByText("1 de 2", { exact: true })).toBeVisible();
});
test("visualização: a escolha muda a tela e continua depois de recarregar", async () => {
  await expect(page.locator(".folded")).toHaveCount(0);
  await see("Só as alterações");
  await expect(page.locator(".folded").first()).toBeVisible();
  await see("Tudo em uma coluna");
  await expect(page.locator("table.pair")).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".folded").first()).toBeVisible();
  await see("Lado a lado, antes e depois"); await see("Arquivo inteiro");
  await expect(page.locator("table.pair")).toBeVisible();
});
test("dois comentários: apagar um não mexe no outro, aprovar espera o envio, e a IA responde cada um", async () => {
  await page.locator(".leaf", { hasText: "b.md" }).click();
  const comment = async (line: number, body: string) => { await page.getByRole("button", { name: `Comentar na linha ${line}`, exact: true }).click(); await page.getByLabel("Seu comentário").fill(body); await page.getByRole("button", { name: "Comentar", exact: true }).click(); await expect(page.getByLabel("Seu comentário")).toHaveCount(0); };
  await comment(50, "São seis, não cinco");
  await comment(10, "Errei");
  await comment(150, "Troque o nome");
  await page.locator(".thread", { hasText: "Errei" }).getByRole("button", { name: "Apagar" }).click();
  await expect(page.locator(".thread")).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Aprovar", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Enviar 2 comentários" }).click();
  const first = page.locator(".thread", { hasText: "São seis" }), second = page.locator(".thread", { hasText: "Troque o nome" });
  await expect(first).toContainText("Incluí o que faltava", { timeout: 30_000 });
  await expect(first).toContainText("Corrigiu");
  await expect(second).toContainText("Não mudou");
  await expect(page.getByRole("button", { name: "Aprovar", exact: true })).toBeEnabled({ timeout: 30_000 });
  await expect(page.locator(".code")).toContainText("linha 50 com seis");
  await second.getByRole("button", { name: "Responder" }).click();
  await second.getByLabel("Sua resposta").fill("Tudo bem");
  await second.getByRole("button", { name: "Cancelar" }).click();
});
test("editar: descartar não muda nada; salvar cria outra versão, e só a do arquivo certo", async () => {
  const text = () => page.getByRole("textbox", { name: /^Editar / });
  await page.getByRole("button", { name: "Editar", exact: true }).click();
  await text().fill("nada");
  await page.getByRole("button", { name: "Descartar" }).click();
  await expect(page.locator(".code")).toContainText("linha 50 com seis");
  await page.getByRole("button", { name: "Editar", exact: true }).click();
  await text().fill((await text().inputValue()).replace("linha 150 nova", "linha 150 minha"));
  await page.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(page.locator(".code")).toContainText("linha 150 minha");
  const [run] = (await (await fetch(`${server.url}/api/state`, { headers: { Authorization: `Bearer ${server.token}` } })).json() as any).runs;
  expect(readFileSync(path.join(run.workspace, "b.md"), "utf8")).toContain("linha 150 minha");
  expect(readFileSync(path.join(run.workspace, "a.md"), "utf8")).toContain("linha 60 nova");
  expect(readFileSync(path.join(dir, "projeto", "b.md"), "utf8")).not.toContain("minha");
  await expect(page.getByRole("button", { name: "Continuar até precisar de mim" })).toBeEnabled();
  await page.setViewportSize({ width: 390, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("comentário aberto antes de uma edição em outra aba é recusado, e o texto continua na tela", async () => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole("button", { name: "Comentar na linha 10", exact: true }).click();
  await page.getByLabel("Seu comentário").fill("Vale para a versão antiga");
  const get = async (route: string) => (await fetch(`${server.url}/api/${route}`, { headers: { Authorization: `Bearer ${server.token}` } })).json() as any;
  const [{ id }] = (await get("state")).runs, { run } = await get(`runs/${id}`);
  const file = await post(`runs/${id}/file`, { path: "b.md" });
  await post(`runs/${id}/edit`, { path: "b.md", content: file.after.replace("linha 10\n", "linha 10 de outra aba\n"), candidate: run.candidate });
  await expect(page.locator(".code")).toContainText("linha 10 de outra aba", { timeout: 15_000 });
  await page.getByRole("button", { name: "Comentar", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("O resultado mudou desde que você abriu este comentário");
  await expect(page.getByLabel("Seu comentário")).toHaveValue("Vale para a versão antiga");
  expect((await get(`runs/${id}`)).comments.flatMap((t: any) => t.messages).filter((m: any) => m.body.includes("versão antiga"))).toEqual([]);
  await page.getByRole("button", { name: "Cancelar", exact: true }).click();
  await page.getByRole("button", { name: "Comentar na linha 10", exact: true }).click();
  await page.getByLabel("Seu comentário").fill("Agora sim");
  await page.getByRole("button", { name: "Comentar", exact: true }).click();
  await page.locator(".thread", { hasText: "Agora sim" }).getByRole("button", { name: "Apagar" }).click();
  await expect(page.locator(".thread", { hasText: "Agora sim" })).toHaveCount(0);
});

test("editar espera o arquivo da versão atual chegar", async () => {
  const headers = { Authorization: `Bearer ${server.token}` }, editar = page.getByRole("button", { name: "Editar", exact: true });
  const [run] = (await (await fetch(`${server.url}/api/state`, { headers })).json() as any).runs;
  const { after } = await post(`runs/${run.id}/file`, { path: "b.md" });
  await expect(editar).toBeEnabled();
  let release = () => {};
  const held = new Promise<void>(done => { release = done; });
  await page.route("**/api/runs/*/file", async route => { await held; await route.continue(); });
  await post(`runs/${run.id}/edit`, { path: "b.md", content: after.replace("linha 20\n", "linha 20 de outra aba\n"), candidate: run.candidate });
  await expect(editar).toBeDisabled({ timeout: 15_000 });
  release();
  await expect(editar).toBeEnabled();
  await expect(page.locator(".code")).toContainText("linha 20 de outra aba");
  await page.unroute("**/api/runs/*/file");
});

test("perguntas: a IA fala primeiro, a execução espera, e a conversa responde sem mudar nada", async () => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const made = await post("runs", { projectId: notes, title: "Com perguntas", objective: "x", criteria: "x", scenario: "success", requireApproval: true, mode: "real", deliver: "documentos", budgetUsd: 0, pace: "fim" });
  await post(`runs/${made.id ?? made.run.id}/advance`, {});
  await page.goto(`${server.url}/#/execucoes/${made.id ?? made.run.id}`);
  await expect(page.getByRole("heading", { name: "A IA precisa de 2 respostas para continuar" })).toBeVisible({ timeout: 30_000 });
  const talk = page.getByRole("log");
  await expect(talk).toContainText("plano");
  await expect(page.getByText("Retomar a execução")).toHaveCount(0);
  const go = page.getByRole("button", { name: "Responder e continuar" });
  await expect(go).toBeDisabled();
  await page.getByRole("button", { name: "Mongo" }).click();
  await expect(page.getByLabel("Resposta: Qual banco usar?")).toHaveValue("Mongo");
  await expect(page.getByLabel("Resposta: Quem pode apagar?")).toHaveValue("");
  await expect(go).toBeDisabled();
  await page.getByLabel("Mensagem para a IA").fill("Falta alguma coisa?");
  await page.getByLabel("Mensagem para a IA").press("Enter");
  await expect(talk).toContainText("Pode seguir. Falta só o banco.", { timeout: 30_000 });
  await expect(page.getByLabel("Resposta: Qual banco usar?")).toHaveValue("Mongo");
  await page.getByRole("button", { name: "Decida você" }).last().click();
  await go.click();
  // “Só no fim” goes alone up to here: the result is approved by a person.
  await expect(page.getByRole("heading", { name: /aprovar o resultado/ })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Continuar até a aprovação final" })).toHaveCount(0);
  await page.getByRole("button", { name: "Aprovar", exact: true }).click();
  await page.getByLabel("Motivo da decisão").fill("conferido");
  await page.getByRole("dialog").getByRole("button", { name: "Aprovar", exact: true }).click();
  await expect(page.getByText("Falta trazer o resultado para o projeto")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("tab", { name: "Conversa" }).click();
  await page.getByLabel("Mensagem para a IA").fill("E agora?");
  await page.getByRole("button", { name: "Enviar", exact: true }).click();
  await expect(talk).toContainText("Falta só o teste do Mongo.", { timeout: 30_000 });
  // What was answered is kept in full, in plain words, and nothing said later mixes with it.
  await page.getByRole("tab", { name: "Detalhes" }).click();
  const answered = page.getByRole("listitem").filter({ hasText: "Resposta à IA" });
  await expect(answered).toContainText("Qual banco usar?");
  await expect(answered).toContainText("Mongo");
  await expect(answered).toContainText("Quem pode apagar?");
  await expect(answered).not.toContainText("Falta alguma coisa?");
  await expect(page.locator(".run")).not.toContainText(/answers|Snapshot|undefined/);
  if (process.env.HARNESS_FOTOS) await page.screenshot({ path: `${process.env.HARNESS_FOTOS}/detalhes.png`, fullPage: true });
  await page.getByRole("tab", { name: "Eventos" }).click();
  await expect(page.locator(".run")).not.toContainText(/RETRY|CRIADA|Snapshot/);
  if (process.env.HARNESS_FOTOS) await page.screenshot({ path: `${process.env.HARNESS_FOTOS}/eventos.png`, fullPage: true });
  await page.setViewportSize({ width: 390, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("design: a tela pede a aprovação das telas, mostra a imagem e só depois a IA programa", async () => {
  const state = await (await fetch(`${server.url}/api/state`, { headers: { Authorization: `Bearer ${server.token}` } })).json() as any;
  const project = path.join(dir, "com-telas");
  mkdirSync(project);
  for (const name of ["a.md", "b.md"]) writeFileSync(path.join(project, name), numbered(200).join("\n"));
  const saved = await post("projects", { name: "Com telas", description: "x", rootPath: project, workflowId: "implementacao-com-design", team: state.agents.map((a: any) => a.id), allowAgents: true, checks: [] });
  const made = await post("runs", { projectId: saved.id, title: "Tela de login", objective: "x", criteria: "x", scenario: "success", requireApproval: true, mode: "real", deliver: "documentos", budgetUsd: 0 });
  const id = made.id ?? made.run.id;
  await post(`runs/${id}/advance`, {});
  await page.goto(`${server.url}/#/execucoes/${id}`);
  await page.reload();
  await expect(page.getByText("Decisão: aprovar o design?")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Anda sozinha e espera você para: aprovar o design e aprovar o resultado.")).toBeVisible();
  await expect(page.getByText(/Não espera você para aprovar o design: decide sozinha\. No fim, espera você aprovar o resultado/)).toBeVisible();
  await page.getByRole("button", { name: /01 Login\.png/ }).click();
  const picture = page.getByRole("img", { name: "01 Login.png" });
  await expect(picture).toBeVisible();
  expect(await picture.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Aprovar", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Motivo da decisão").fill("Gostei");
  await dialog.getByRole("button", { name: "Aprovar" }).click();
  await expect(page.getByText("Decisão: aprovar o resultado?")).toBeVisible({ timeout: 30_000 });
});

test("a mensagem para a IA cresce até um limite e depois rola", async () => {
  await page.getByRole("tab", { name: "Conversa" }).or(page.getByRole("button", { name: "Conversa", exact: true })).first().click();
  const box = page.getByLabel("Mensagem para a IA");
  const height = async () => (await box.boundingBox())!.height, short = await height();
  await box.fill(Array(5).fill("linha").join("\n"));
  const five = await height();
  expect(five).toBeGreaterThan(short);
  await box.fill(Array(60).fill("linha").join("\n"));
  expect(await height()).toBeLessThan(260);
  expect(await box.evaluate(e => e.scrollHeight > e.clientHeight)).toBe(true);
  await box.fill("");
});
