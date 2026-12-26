/**
 * One item in one file, to keep or to send to another person: a theme, an agent, a skill or a flow, with what it depends on.
 * Installing a file never overwrites without a choice, never runs anything and never gives a permission: an agent that comes
 * in a file has no internet, and brings no account, model, server or folder of who made it.
 */
import { AIS } from "./ais.ts";
import { slugify } from "./parts.ts";
import { CatalogError, choice, PARSERS, parseTheme, record, text, type Agent, type Catalog, type Skill } from "./registry.ts";
import { wearNames } from "./wear.ts";
import { themesOf, type ColourTheme } from "./themes.ts";
import { containsSecret, hideSecrets } from "../telemetry/secrets.ts";
import type { Workflow } from "../workflows/definition.ts";

export const ITEM_KINDS = ["theme", "agent", "skill", "workflow"] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];
const WORD: Record<ItemKind, string> = { theme: "tema", agent: "agente", skill: "skill", workflow: "fluxo" };
const FORMAT = "primorion-item";
export const MAX_ITEM = 3 * 1024 * 1024;
type Part<T> = Readonly<{ id: string; body: T }>;
type Item = Readonly<{ name: string; author: string; about: string; skills: readonly Part<Skill>[]; agents: readonly Part<Agent>[] }> &
  (Readonly<{ kind: "theme"; body: ColourTheme }> | Readonly<{ kind: "agent"; body: Agent }> | Readonly<{ kind: "skill"; body: Skill }> | Readonly<{ kind: "workflow"; body: Workflow }>);
/** What the person reads before accepting. */
export type Preview = Readonly<{ kind: ItemKind; name: string; author: string; about: string; colours: ColourTheme | null; brings: readonly string[]; can: readonly string[]; read: readonly Readonly<{ title: string; text: string }>[]; exists: boolean }>;
const refuse = (message: string): never => { throw new CatalogError("invalid", message); };

/** The folder of the person is not information for others. */
const anonymous = (value: string) => hideSecrets(value).replace(/([A-Za-z]:[\\/]+Users[\\/]+)[^\\/\s"'`]+/g, "$1pessoa").replace(/(\/(?:home|Users)\/)[^/\s"'`]+/g, "$1pessoa");
const portable = (agent: Agent): Agent => ({ ...agent, mcps: [], bindings: agent.bindings.map(b => ({ provider: b.provider, model: "" })) });

export function exportItem(catalog: Catalog, kind: ItemKind, id: string, version: string): Readonly<{ name: string; content: string }> {
  const skillsOf = (agents: readonly Agent[]) => [...new Set(agents.flatMap(a => a.skills))].map(s => { const { id, body } = catalog.get("skill", s); return { id, body }; });
  const own = kind === "theme" ? themesOf(catalog.settings()).find(t => t.id === id)?.body : catalog.list(kind).find(i => i.id === id)?.body;
  if (!own) throw new CatalogError("not-found", "Item não encontrado.");
  let body: unknown = own, agents: Part<Agent>[] = [], skills: Part<Skill>[] = [];
  if (kind === "agent") { body = portable(own as Agent); skills = skillsOf([own as Agent]); }
  if (kind === "workflow") { agents = [...new Set((own as Workflow).nodes.flatMap(n => n.agentId ?? []))].map(a => ({ id: a, body: portable(catalog.get("agent", a).body) })); skills = skillsOf(agents.map(a => a.body)); }
  const about = kind === "theme" ? (own as ColourTheme).about : kind === "agent" ? (own as Agent).role : (own as Skill | Workflow).description;
  const file = { format: FORMAT, schema: 1, madeWith: version, kind: WORD[kind], name: own.name, author: catalog.settings().author || "", about, body, ...(agents.length ? { agents } : {}), ...(skills.length ? { skills } : {}) };
  const content = JSON.stringify(file, (_, value) => typeof value === "string" ? anonymous(value) : value, 2);
  if (Buffer.byteLength(content) > MAX_ITEM) refuse("Este item passa de 3 MB. Tire arquivos grandes da skill antes de exportar.");
  return { name: `${own.name.replace(/[^\p{L}\p{N} ._-]+/gu, " ").trim() || "item"}.p${WORD[kind]}`, content };
}

function parse(content: unknown): Item {
  if (typeof content !== "string" || !content.trim()) return refuse("O arquivo está vazio.");
  if (Buffer.byteLength(content) > MAX_ITEM) refuse("O arquivo passa de 3 MB.");
  let raw: unknown;
  try { raw = JSON.parse(content.replace(/^\uFEFF/, "")); } catch { refuse("Não consegui ler este arquivo. Ele está com defeito ou não é do Primorion."); }
  const v = record(raw, "Arquivo");
  if (v.format !== FORMAT) refuse(v.format === "agent-harness-backup" ? "Este arquivo é um backup. Para usá-lo, vá em Configurações, Backup." : "Este arquivo não é um item do Primorion.");
  if (v.schema !== 1) refuse("Este item foi feito em uma versão mais nova do Primorion. Atualize o seu antes de instalar.");
  const kind = ITEM_KINDS.find(k => WORD[k] === v.kind) ?? refuse("Este tipo de item não existe nesta versão do Primorion.");
  if (containsSecret(content)) refuse("O arquivo parece ter uma senha ou chave dentro. Peça outro a quem enviou.");
  const parts = <T>(value: unknown, read: (input: unknown) => T): Part<T>[] => value === undefined ? [] : !Array.isArray(value) || value.length > 60 ? refuse("O arquivo tem uma lista inválida.") : value.map(p => { const r = record(p, "Item"); return { id: text(r.id, "Identificador", 64), body: read(r.body) }; });
  const safe = (input: unknown): Agent => { const a = PARSERS.agent(input); return { ...portable(a), bindings: a.bindings.length ? a.bindings.map(b => ({ provider: b.provider, model: "" })) : [{ provider: AIS[0]!.id, model: "" }], permissions: { ...a.permissions, network: "deny" } }; };
  const common = { author: text(v.author, "Autor", 60, true), about: text(v.about, "Descrição", 300, true), skills: parts(v.skills, PARSERS.skill), agents: parts(v.agents, safe) };
  const item = (kind === "theme" ? { ...common, kind, body: parseTheme(v.body) } : kind === "agent" ? { ...common, kind, body: safe(v.body) } : kind === "skill" ? { ...common, kind, body: PARSERS.skill(v.body) } : { ...common, kind, body: PARSERS.workflow(v.body) });
  const known = { skills: new Set(common.skills.map(s => s.id)), agents: new Set(common.agents.map(a => a.id)) };
  if ([...(item.kind === "agent" ? [item.body] : []), ...common.agents.map(a => a.body)].some(a => a.skills.some(s => !known.skills.has(s)))) refuse("Falta uma skill dentro do arquivo. Peça para quem enviou exportar de novo.");
  if (item.kind === "workflow" && item.body.nodes.some(n => n.agentId && !known.agents.has(n.agentId))) refuse("Falta um agente dentro do arquivo. Peça para quem enviou exportar de novo.");
  return { ...item, name: item.body.name };
}
const same = (a: string, b: string) => slugify(a) === slugify(b);
const here = (catalog: Catalog, item: Pick<Item, "kind" | "name">) => (item.kind === "theme" ? themesOf(catalog.settings()) : catalog.list(item.kind) as readonly { id: string; body: { name: string } }[]).find(x => same(x.body.name, item.name));

export function readItem(catalog: Catalog, content: unknown): Preview {
  const item = parse(content), agents = [...(item.kind === "agent" ? [{ body: item.body }] : []), ...item.agents], skills = [...(item.kind === "skill" ? [{ body: item.body }] : []), ...item.skills];
  const writes = agents.filter(a => a.body.permissions.write !== "deny").map(a => a.body.name);
  return {
    kind: item.kind, name: item.name, author: item.author, about: item.about, colours: item.kind === "theme" ? item.body : null, exists: !!here(catalog, item),
    brings: [...(item.kind === "theme" ? wearNames(item.body.wear) : []), ...item.agents.map(a => `Agente ${a.body.name}${catalog.list("agent").some(x => same(x.body.name, a.body.name)) ? " (você já tem: o seu continua como está)" : ""}`), ...item.skills.map(s => `Skill ${s.body.name}${catalog.list("skill").some(x => same(x.body.name, s.body.name)) ? " (você já tem: a sua continua como está)" : ""}`)],
    can: item.kind === "theme" ? [wearNames(item.body.wear).length ? "Muda as cores e os enfeites. Não roda nada." : "Só muda as cores. Não roda nada."] : [...(agents.length ? [writes.length ? `Escreve na cópia de trabalho: ${writes.join(", ")}.` : "Só lê o projeto. Não altera arquivos.", "Não usa a internet."] : ["É só texto. Ler e escrever dependem do agente que segue a skill."]), "A IA vai seguir estas instruções. Leia antes."],
    read: item.kind === "theme" ? [] : [...agents.map(a => ({ title: `Agente ${a.body.name}`, text: a.body.instructions || "Sem instruções." })), ...skills.flatMap(s => s.body.files.map(f => ({ title: `${s.body.name} / ${f.path}`, text: f.content })))],
  };
}

/** `how` only matters when the name is taken: change what is here, or keep both. */
export function installItem(catalog: Catalog, content: unknown, how: unknown): Readonly<{ kind: ItemKind; id: string; name: string }> {
  const item = parse(content), old = here(catalog, item), way = how === undefined ? null : choice(how, ["trocar", "manter"] as const, "Escolha");
  if (old && !way) throw new CatalogError("conflict", `Já existe “${item.name}” neste computador.`);
  const free = (taken: (name: string) => boolean) => { let name = item.name; for (let n = 2; taken(name); n++) name = `${item.name.slice(0, 54)} ${n}`; return name; };
  const replace = old && way === "trocar";
  const from = `arquivo:${item.author}`;
  if (item.kind === "theme") {
    if (replace) { catalog.saveTheme(old.id, { ...item.body, name: old.body.name }); return { kind: "theme", id: old.id, name: old.body.name }; }
    const saved = catalog.saveTheme(null, { ...item.body, name: free(n => themesOf(catalog.settings()).some(t => same(t.body.name, n))) }, from);
    return { kind: "theme", id: saved.id, name: saved.body.name };
  }
  // What the person already has with that name is theirs and wins. Only what is missing arrives.
  const bring = <K extends "agent" | "skill">(kind: K, parts: readonly Part<K extends "agent" ? Agent : Skill>[]) => new Map(parts.map(p => {
    const mine = (catalog.list(kind) as readonly { id: string; body: { name: string } }[]).find(x => same(x.body.name, p.body.name));
    if (mine) return [p.id, mine.id];
    const saved = catalog.save(kind, null, 0, p.body); catalog.setOrigin(kind, saved.id, item.author);
    return [p.id, saved.id];
  }));
  const skills = bring("skill", item.skills), own = (a: Agent): Agent => ({ ...a, skills: a.skills.map(s => skills.get(s)!) });
  const agents = bring("agent", item.agents.map(a => ({ ...a, body: own(a.body) })));
  const body = item.kind === "agent" ? own(item.body) : item.kind === "workflow" ? { ...item.body, nodes: item.body.nodes.map(n => ({ ...n, agentId: n.agentId ? agents.get(n.agentId)! : null })) } : item.body;
  const name = replace ? old.body.name : free(n => (catalog.list(item.kind as "skill") as readonly { body: { name: string } }[]).some(x => same(x.body.name, n)));
  const saved = catalog.save(item.kind, replace ? old.id : null, replace ? catalog.get(item.kind, old.id).version : 0, { ...body, name });
  if (!replace) catalog.setOrigin(item.kind, saved.id, item.author);
  return { kind: item.kind, id: saved.id, name };
}
