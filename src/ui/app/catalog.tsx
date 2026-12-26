import { AIS } from "../../catalog/ais.ts";
import { AGENT_MODELS } from "../../catalog/templates.ts";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, type Agent, type Kind, type Mcp, type Revision, type Skill, type FoundMcp } from "./api.ts";
import { ExportButton, FromFile } from "./nova/installer.tsx";
import { Area, Avatar, Badge, Card, Checks, dateTime, Dialog, Empty, Head, Input, isLive, Markdown, POLICY, PROVIDER, Select, StateBadge, useApp } from "./ui.tsx";

/** Draft of one catalog item. Saving creates a version; runs in progress keep theirs. */
export function useDraft<K extends Kind>(items: readonly Revision<K>[], id: string | undefined, route: string, blank: Revision<K>["body"]) {
  const { act, go, setDirty } = useApp();
  const creating = id === "novo";
  const current = creating ? undefined : items.find(i => i.id === id) ?? (id ? undefined : items[0]);
  const base = current?.body ?? blank;
  const [draft, setDraft] = useState(base);
  const [edited, setEdited] = useState(current);
  const key = creating ? "novo" : `${current?.id}@${current?.version}`;
  const dirty = JSON.stringify(draft) !== JSON.stringify(edited?.body ?? blank);
  const keyRef = useRef(key);
  useEffect(() => {
    // A newer version arriving in the background never overwrites unsaved edits.
    const sameItem = keyRef.current.split("@")[0] === key.split("@")[0];
    if (sameItem && dirty) return;
    keyRef.current = key;
    setDraft(base);
    setEdited(current);
  }, [key]);
  useEffect(() => { setDirty(dirty); return () => setDirty(false); }, [dirty]);
  const save = () => act(async () => {
    const saved = await api<Revision<K>>(route, { id: edited?.id ?? null, expectedVersion: edited?.version ?? 0, body: draft });
    keyRef.current = `${saved.id}@${saved.version}`;
    setDraft(saved.body);
    setEdited(saved);
    setDirty(false);
    go(`${ROUTES[route]}/${saved.id}`);
  }, "Nova versão salva. Execuções em andamento continuam na versão anterior.");
  return { draft, set: (patch: Partial<Revision<K>["body"]>) => setDraft({ ...draft, ...patch }), dirty, save, creating, current: edited, discard: () => { setDraft(edited?.body ?? blank); if (creating) go(ROUTES[route]!); } };
}
const ROUTES: Record<string, string> = { agents: "agentes", skills: "skills", mcps: "mcps", workflows: "workflows" };

function SaveBar({ dirty, valid, onSave, onDiscard, children }: { dirty: boolean; valid: boolean; onSave: () => void; onDiscard: () => void; children?: ReactNode }) {
  const { busy } = useApp();
  return <footer className="row end bar">{children}{dirty && <Badge tone="warn">Alterações não salvas</Badge>}<button className="ghost" disabled={!dirty} onClick={onDiscard}>Descartar</button><button className="primary" disabled={!dirty || !valid || busy} onClick={onSave}>Salvar versão</button></footer>;
}
function History({ route, id }: { route: string; id: string }) {
  const [items, setItems] = useState<readonly Revision[] | null>(null);
  return <><button className="link" onClick={() => void api<Revision[]>(`${route}/${id}/history`).then(setItems, () => setItems([]))}>Ver versões anteriores</button>
    {items && <Dialog title="Versões" onClose={() => setItems(null)}><p className="muted">Cada vez que você salva, o Primorion guarda uma versão nova deste item. Uma execução em andamento continua com a versão com que começou.</p><ul className="plain repos">{items.map((i, n) => <li key={i.version}><b>Versão {i.version}{n === 0 ? " (em uso)" : ""}</b><small>Salva em {dateTime(i.createdAt)}</small></li>)}</ul></Dialog>}</>;
}
function Search<T extends { id: string }>({ title, items, name, sub, route, selected, extra, placeholder }: { title: string; items: readonly T[]; name: (i: T) => string; sub: (i: T) => string; route: string; selected?: string; extra?: (i: T) => ReactNode; placeholder: string }) {
  const { go } = useApp();
  const [query, setQuery] = useState("");
  const shown = items.filter(i => `${name(i)} ${sub(i)}`.toLowerCase().includes(query.trim().toLowerCase()));
  return <Card title={title}><Input label="Buscar" value={query} onChange={setQuery} placeholder={placeholder} />
    <nav className="picker" aria-label={title}>{shown.map(i => <button key={i.id} aria-current={i.id === selected} onClick={() => go(`${route}/${i.id}`)}><b>{name(i)}</b><small>{sub(i)}</small>{extra?.(i)}</button>)}</nav>
    {!shown.length && <Empty title={items.length ? "Nada encontrado" : "Nenhum item ainda"} />}</Card>;
}

/** What people read: the title written in the skill, not its file name. */
export const skillTitle = (skill: Skill) => /^#\s+(.+)$/m.exec(skill.files.find(f => f.path === "SKILL.md")?.content ?? "")?.[1]!.trim() || skill.name;
const NEW_AGENT: Agent = { name: "", role: "", instructions: "", skills: [], mcps: [], bindings: [{ provider: "claude-code", model: "" }], permissions: { read: "allow", write: "deny", network: "approval" } };
export function Agents({ id }: { id?: string }) {
  const { state, go } = useApp();
  const { draft, set, dirty, save, current, creating, discard } = useDraft(state.agents, id, "agents", NEW_AGENT);
  const live = (agent: string) => state.runs.find(r => isLive(r) && r.agentId === agent);
  const { bindings } = draft, free = AIS.filter(ai => !bindings.some(b => b.provider === ai.id));
  const swap = (i: number, patch: Partial<(typeof bindings)[number]>) => set({ bindings: bindings.map((b, n) => n === i ? { ...b, ...patch } : b) });
  const policies = Object.entries(POLICY).map(([k, v]) => [k as "allow", v[0]] as const);
  return <>
    <Head title="Agentes" sub="Cada agente é um papel no trabalho: quem planeja, quem escreve, quem revisa. Aqui você diz qual IA faz cada papel e como."><FromFile label="Importar" /><button className="primary" onClick={() => go("agentes/novo")}>+ Novo agente</button></Head>
    <div className="grid side-main">
      <Search title="Agentes configurados" items={state.agents} route="agentes" selected={current?.id} placeholder="Nome, papel ou IA" name={a => a.body.name} sub={a => a.body.bindings.map(b => PROVIDER[b.provider]).join(" → ")}
        extra={a => { const run = live(a.id); return run ? <StateBadge of={run.state} /> : <Badge tone="ok">Disponível</Badge>; }} />
      {!creating && !current ? <Card><Empty title="Agente não encontrado" /></Card> : <Card title={<span className="who"><Avatar name={draft.name || "?"} />{creating ? "Novo agente" : draft.name}</span>} action={current && <span className="row"><Badge>Versão {current.version} deste agente</Badge><History route="agents" id={current.id} /><ExportButton kind="agent" id={current.id} name={current.body.name} /></span>}>
        <p className="muted">O que você salvar vale para as próximas execuções.</p>
        {creating && <div className="row"><small>Começar de um modelo:</small>{AGENT_MODELS.map(([label, model]) => <button key={label} className="secondary" onClick={() => set(model)}>{label}</button>)}</div>}
        <div className="form2"><Input label="Nome" value={draft.name} onChange={name => set({ name })} max={80} /><Input label="Papel" value={draft.role} onChange={role => set({ role })} max={80} />
        </div>
        <h3>IAs que fazem este papel</h3><p className="muted">A primeira trabalha. Se ela atingir o limite ou não responder, a próxima continua. Use quantas quiser.</p>
        {bindings.map((b, i) => { const ai = state.real.ais.find(a => a.id === b.provider); return <div key={b.provider} className="stack"><div className="form2">
          <Select label={i ? `Reserva ${i}` : "IA principal"} value={b.provider} onChange={provider => { const at = bindings.findIndex(o => o.provider === provider); set({ bindings: at < 0 ? bindings.map((o, n) => n === i ? { provider, model: "" } : o) : bindings.map((o, n) => n === i ? bindings[at]! : n === at ? b : o) }); }} options={AIS.map(a => [a.id, a.name] as const)} />
          <Input label={i ? `Modelo da reserva ${i}` : "Modelo"} hint={b.provider === "opencode" ? "Vazio usa o deepseek-v4.1-flash-free. Só modelos gratuitos do opencode." : "Deixe vazio para usar o modelo padrão da IA."} value={b.model} onChange={model => swap(i, { model })} max={80} /></div>
          <span className="row">{ai && (!ai.ready || !ai.approved) && <small className="muted">{!ai.ready ? "Ainda não está pronta neste computador." : "Você não aprovou esta IA para os projetos."}</small>}{!!i && <button type="button" className="link" onClick={() => set({ bindings: bindings.filter((_, n) => n !== i) })}>Tirar {PROVIDER[b.provider]}</button>}</span></div>; })}
        {!!free.length && <button type="button" className="secondary" onClick={() => set({ bindings: [...bindings, { provider: free[0]!.id, model: "" }] })}>+ Outra IA de reserva</button>}
        <Area label="O que este agente deve fazer" value={draft.instructions} onChange={instructions => set({ instructions })} rows={5} max={8000} />
        <div className="form2"><Checks label="Skills: instruções prontas que ele segue" value={draft.skills} onChange={skills => set({ skills })} options={state.skills.map(s => [s.id, skillTitle(s.body), s.body.description] as const)} empty="Nenhuma skill cadastrada." />
          <Checks label="MCPs: ferramentas externas" value={draft.mcps} onChange={mcps => set({ mcps })} options={state.mcps.map(m => [m.id, m.body.name] as const)} empty="Nenhum MCP cadastrado." /></div>
        <h3>Permissões</h3>
        <div className="form3"><Select label="Ler os arquivos" value={draft.permissions.read} onChange={read => set({ permissions: { ...draft.permissions, read } })} options={policies} />
          <Select label="Criar e mudar arquivos" value={draft.permissions.write} onChange={write => set({ permissions: { ...draft.permissions, write } })} options={policies} />
          <Select label="Usar a internet" value={draft.permissions.network} onChange={network => set({ permissions: { ...draft.permissions, network } })} options={policies} /></div>
        <label className="check"><input type="checkbox" checked={!!draft.design} onChange={e => set({ design: e.target.checked })} />Desenha telas no FigCraft: em vez de código, ele cria o design para você aprovar</label>
        <p className="line"><b>Arquivos fora do projeto e senhas</b><Badge tone="bad">Sempre negado</Badge></p>
        <p className="notice info">Por enquanto, na execução real a internet fica sempre bloqueada, qualquer que seja a escolha, e os MCPs ainda não são usados.</p>
        <SaveBar dirty={dirty} valid={!!draft.name.trim() && !!draft.role.trim()} onSave={() => void save()} onDiscard={discard} />
      </Card>}
    </div></>;
}

const NEW_SKILL: Skill = { name: "", description: "", files: [{ path: "SKILL.md", content: "# Nova skill\n\n## Quando usar\n\n## Instruções\n1. \n" }] };
export function Skills({ id }: { id?: string }) {
  const { state, go } = useApp();
  const { draft, set, dirty, save, current, creating, discard } = useDraft(state.skills, id, "skills", NEW_SKILL);
  const [file, setFile] = useState("SKILL.md");
  const [adding, setAdding] = useState<string | null>(null);
  const [diff, setDiff] = useState(false);
  const open = draft.files.find(f => f.path === file) ?? draft.files[0]!;
  const before = (path: string) => current?.body.files.find(f => f.path === path)?.content ?? "";
  const write = (content: string) => set({ files: draft.files.map(f => f === open ? { ...f, content } : f) });
  const changed = draft.files.filter(f => f.content !== before(f.path));
  const removed = current?.body.files.filter(f => !draft.files.some(d => d.path === f.path)) ?? [];
  return <>
    <Head title="Skills" sub="Instruções prontas para um tipo de trabalho. Você liga uma skill em Agentes, e o agente passa a segui-la."><button className="primary" onClick={() => { setFile("SKILL.md"); go("skills/novo"); }}>+ Nova skill</button></Head>
    <div className="grid side-main">
      <div className="stack"><Search title="Biblioteca" items={state.skills} route="skills" selected={current?.id} placeholder="Nome ou descrição" name={s => skillTitle(s.body)} sub={s => s.body.description || `${s.body.files.length} ${s.body.files.length === 1 ? "arquivo" : "arquivos"} · v${s.version}`} />
        <Card title="Arquivos da skill"><nav className="picker files" aria-label="Arquivos">{draft.files.map(f => <button key={f.path} aria-current={f === open} onClick={() => setFile(f.path)}><b>{f.path}</b>{f.content !== before(f.path) && <small className="t-warn">● modificado</small>}</button>)}</nav>
          {adding === null ? <button className="link" onClick={() => setAdding("")}>+ Arquivo</button> : <form className="with-action" onSubmit={e => { e.preventDefault(); const path = adding.trim(); if (path && !draft.files.some(f => f.path === path)) { set({ files: [...draft.files, { path, content: "" }] }); setFile(path); } setAdding(null); }}>
            <Input label="Nome do arquivo" value={adding} onChange={setAdding} max={120} placeholder="templates/report.md" /><button className="secondary">Criar</button></form>}</Card></div>
      {!creating && !current ? <Card><Empty title="Skill não encontrada" /></Card> : <Card title={open.path} action={<span className="row">{open.path !== "SKILL.md" && <button className="link t-bad" onClick={() => { set({ files: draft.files.filter(f => f !== open) }); setFile("SKILL.md"); }}>Remover arquivo</button>}{current && <><History route="skills" id={current.id} /><ExportButton kind="skill" id={current.id} name={skillTitle(current.body)} /></>}</span>}>
        <div className="form2"><Input label="Nome" value={draft.name} onChange={name => set({ name })} max={80} /><Input label="Para que serve, em uma frase" value={draft.description} onChange={description => set({ description })} max={300} /></div>
        <div className="editor"><label><span>Markdown</span><textarea spellCheck={false} value={open.content} maxLength={100000} onChange={e => write(e.target.value)} /></label><div><span>Pré-visualização</span><div className="preview"><Markdown text={open.content} /></div></div></div>
        <SaveBar dirty={dirty} valid={!!draft.name.trim() && !!draft.files.find(f => f.path === "SKILL.md")?.content.trim()} onSave={() => void save()} onDiscard={discard}><button className="link" disabled={!changed.length && !removed.length} onClick={() => setDiff(true)}>Ver diff</button></SaveBar>
      </Card>}
    </div>
    {diff && <Dialog wide title="Alterações desta versão" onClose={() => setDiff(false)}><div className="stack">{[...changed.map(f => [f.path, before(f.path), f.content] as const), ...removed.map(f => [f.path, f.content, ""] as const)].map(([path, a, b]) =>
      <section key={path}><h3>{path}</h3><pre className="diff">{lineDiff(a, b).map(([kind, line], i) => <span key={i} className={kind === "+" ? "add" : kind === "-" ? "del" : ""}>{kind} {line}{"\n"}</span>)}</pre></section>)}</div></Dialog>}
  </>;
}
/** Common prefix/suffix plus LCS in the middle; falls back to replace for very large edits. */
export function lineDiff(before: string, after: string): (readonly [" " | "+" | "-", string])[] {
  const a = before ? before.split("\n") : [];
  const b = after ? after.split("\n") : [];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  const x = a.slice(start, a.length - end);
  const y = b.slice(start, b.length - end);
  const middle: (readonly [" " | "+" | "-", string])[] = [];
  if (x.length * y.length > 1_000_000) middle.push(...x.map(l => ["-", l] as const), ...y.map(l => ["+", l] as const));
  else {
    const lcs = Array.from({ length: x.length + 1 }, () => new Uint32Array(y.length + 1));
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) lcs[i]![j] = x[i] === y[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    let i = 0, j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) { middle.push([" ", x[i]!]); i++; j++; }
      else if (i < x.length && (j >= y.length || lcs[i + 1]![j]! >= lcs[i]![j + 1]!)) middle.push(["-", x[i++]!]);
      else middle.push(["+", y[j++]!]);
    }
  }
  return [...a.slice(Math.max(0, start - 3), start).map(l => [" ", l] as const), ...middle, ...a.slice(a.length - end, a.length - end + 3).map(l => [" ", l] as const)];
}

const NEW_MCP: Mcp = { name: "", transport: "stdio", target: "", scope: "", enabled: false, tools: [] };
/** Accepts what the server's page usually shows: a command, an address, a JSON block or a `claude mcp add` line. */
export function readMcp(text: string): Partial<Mcp> | null {
  const value = text.trim();
  if (!value) return null;
  if (value.startsWith("{") || value.startsWith('"')) {
    let parsed: any;
    try { parsed = JSON.parse(value.startsWith("{") ? value : `{${value}}`); } catch { return null; }
    const group = parsed.mcpServers ?? parsed.servers ?? parsed;
    const [name, server] = group.command || group.url ? ["", group] : Object.entries<any>(group)[0] ?? [];
    if (!server || typeof server !== "object" || !(server.command || server.url || server.serverUrl)) return null;
    const url = server.url ?? server.serverUrl;
    return { name: name ?? "", transport: url ? "http" : "stdio", target: url ? String(url) : [server.command, ...(Array.isArray(server.args) ? server.args : [])].map(p => /\s/.test(String(p)) ? `"${p}"` : String(p)).join(" ") };
  }
  const added = /^(?:claude|codex)\s+mcp\s+add\s+(.+)$/s.exec(value);
  if (added) {
    const words = added[1]!.replace(/\s(--transport|-t|--scope|-s|--env|-e|--header|-H)\s+("[^"]*"|\S+)/g, "").replace(/^(--transport|-t|--scope|-s|--env|-e|--header|-H)\s+("[^"]*"|\S+)\s+/, "").replace(/\s--\s/, " ").replace(/\s--url\s/, " ").trim();
    const [name, ...rest] = words.split(/\s+/);
    return rest.length ? { name: name!, transport: /^https?:/.test(rest[0]!) ? "http" : "stdio", target: rest.join(" ") } : null;
  }
  if (/^https?:\/\//.test(value)) { try { return { name: new URL(value).hostname.replace(/^(www|mcp|api)\./, "").split(".")[0]!, transport: "http", target: value }; } catch { return null; } }
  return { name: value.split(/\s+/).filter(w => !/^(npx|uvx|node|python|docker|run|cmd|\/c|-.*)$/i.test(w))[0]?.split(/[\\/]/).pop()?.replace(/@.*$/, "") ?? "", transport: "stdio", target: value };
}

export function Mcps({ id }: { id?: string }) {
  const { state, go } = useApp();
  const { draft, set, dirty, save, current, creating, discard } = useDraft(state.mcps, id, "mcps", NEW_MCP);
  const [found, setFound] = useState<readonly FoundMcp[] | string | null>(null);
  const [pasted, setPasted] = useState("");
  const [bad, setBad] = useState(false);
  const load = () => { setFound(null); api<readonly FoundMcp[]>("mcps/found").then(setFound, e => setFound(e.message)); };
  useEffect(load, []);
  const tool = (index: number, patch: Partial<Mcp["tools"][number]>) => set({ tools: draft.tools.map((t, i) => i === index ? { ...t, ...patch } : t) });
  const paste = (text: string) => { setPasted(text); const read = readMcp(text); setBad(!!text.trim() && !read); if (read) set(read); };
  const known = (f: FoundMcp) => state.mcps.some(m => m.body.target === f.target);
  return <>
    <Head title="Servidores MCP" sub="Ferramentas externas que os agentes poderão usar."><button className="primary" onClick={() => { setPasted(""); go("mcps/novo"); }}>+ Adicionar MCP</button></Head>
    <p className="notice warn">Por enquanto isto é só cadastro: o Primorion ainda não conecta os agentes a servidores MCP.</p>
    <div className="grid side-main">
      <div className="stack"><Search title="No Primorion" items={state.mcps} route="mcps" selected={current?.id} placeholder="Nome" name={m => m.body.name} sub={m => m.body.transport === "stdio" ? "Programa local" : "Endereço na web"} extra={m => m.body.enabled ? <Badge tone="info">Habilitado</Badge> : <Badge>Desabilitado</Badge>} />
        <Card title="Neste computador" action={<button className="link" onClick={load}>Reler</button>}><p className="muted">Lido da configuração do Claude, Codex, VS Code, Cursor, Gemini, Antigravity e dos seus projetos.</p>
          {found === null ? <p className="muted">Procurando…</p> : typeof found === "string" ? <p className="notice bad">{found}</p> : !found.length ? <Empty title="Nenhum MCP configurado" />
            : <ul className="plain">{found.map((f, i) => <li key={i}><div className="grow"><b>{f.name}</b><small>{f.source} · {f.transport === "stdio" ? "programa local" : "web"}</small><small className="path">{f.target}</small>{!!f.variables.length && <small>Usa: {f.variables.join(", ")}</small>}</div>
              {known(f) ? <Badge tone="ok">No Primorion</Badge> : <button className="link" onClick={() => { go("mcps/novo"); setTimeout(() => set({ ...NEW_MCP, name: f.name, transport: f.transport, target: f.target })); }}>Adicionar</button>}</li>)}</ul>}</Card></div>
      {!creating && !current ? <Card><Empty title="Escolha ou adicione um servidor">Use um dos que já existem neste computador ou cole o comando de instalação.<br /><button className="link" onClick={() => go("mcps/novo")}>Adicionar MCP</button></Empty></Card>
        : <Card title={creating ? "Novo MCP" : draft.name} action={current && <span className="row"><Badge>Versão {current.version} deste MCP</Badge><History route="mcps" id={current.id} /></span>}>
          {creating && <><Area label="Cole aqui o que a página do MCP mostra" value={pasted} onChange={paste} rows={3} max={5000} placeholder={'npx -y @playwright/mcp\nou https://exemplo.com/mcp\nou o bloco JSON com "mcpServers"'} />{bad ? <p className="notice bad">Não entendi este texto. Preencha os campos abaixo.</p> : <small className="muted">Os campos abaixo são preenchidos sozinhos. Senhas e chaves não são guardadas.</small>}</>}
          <div className="form2"><Input label="Nome" value={draft.name} onChange={name => set({ name })} max={80} /><Select label="Tipo" value={draft.transport} onChange={transport => set({ transport })} options={[["stdio", "Programa neste computador"], ["http", "Endereço na web"]]} /></div>
          <Input label={draft.transport === "http" ? "Endereço" : "Comando que abre o servidor"} hint="Não coloque senhas nem chaves aqui." value={draft.target} onChange={target => set({ target })} max={500} />
          <label className="check"><input type="checkbox" checked={draft.enabled} onChange={e => set({ enabled: e.target.checked })} />Habilitado para os agentes</label>
          <details open={!!draft.scope || !!draft.tools.length}><summary>Restringir o uso (opcional)</summary><div className="stack">
            <Input label="Pasta que ele pode acessar" value={draft.scope} onChange={scope => set({ scope })} max={500} placeholder="C:\Repos\..." />
            {draft.tools.map((t, i) => <div className="tool" key={i}><Input label="Ferramenta" value={t.name} onChange={name => tool(i, { name })} max={80} /><Input label="O que faz" value={t.description} onChange={description => tool(i, { description })} max={200} />
              <Select label="Uso" value={t.policy} onChange={policy => tool(i, { policy })} options={[["allow", "Permitido"], ["approval", "Pedir antes"], ["deny", "Negado"]]} /><button className="icon" aria-label={`Remover ${t.name || "ferramenta"}`} onClick={() => set({ tools: draft.tools.filter((_, n) => n !== i) })}>✕</button></div>)}
            <button className="link" onClick={() => set({ tools: [...draft.tools, { name: "", description: "", policy: "deny" }] })}>+ Regra para uma ferramenta</button></div></details>
          <SaveBar dirty={dirty} valid={!!draft.name.trim() && !!draft.target.trim() && draft.tools.every(t => t.name.trim())} onSave={() => void save()} onDiscard={() => { setPasted(""); discard(); }} />
        </Card>}
    </div></>;
}
