import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { api, type WorkflowProblem } from "./api.ts";
import { useDraft } from "./catalog.tsx";
import { ExportButton, FromFile } from "./nova/installer.tsx";
import { canSwitchOff, DEFAULT_WORKFLOW, type EdgeCondition, type NodeKind, type WorkflowNode } from "../../workflows/definition.ts";
import { Badge, Card, Empty, Head, Input, Select, useApp } from "./ui.tsx";

const W = 180, H = 84;
const KIND: Record<NodeKind, string> = { agent: "Agente", gate: "Testes automáticos", retry: "Tentar de novo, com limite", review: "Revisão independente", approval: "Sua aprovação", pause: "Pausar", finish: "Concluir" };
const CONDITION: Record<EdgeCondition, string> = { success: "Passou", failure: "Falhou", human: "Precisa de você" };
const EXITS: Record<NodeKind, readonly EdgeCondition[]> = { agent: ["success", "failure"], gate: ["success", "failure"], retry: ["success", "failure"], review: ["success", "human", "failure"], approval: ["success", "failure"], pause: [], finish: [] };
const OFF_NOTES: readonly (readonly [NodeKind, string])[] = [
  ["gate", "Sem testes, nada prova que o código funciona. O agente também pode criar qualquer tipo de arquivo."],
  ["review", "Sem revisão, ninguém confere o que foi escrito além de você."],
  ["approval", "Sem aprovação, a execução conclui sozinha. O resultado ainda só entra no projeto quando você aplicar."],
];
type Point = readonly [number, number];

function route(a: WorkflowNode, b: WorkflowNode, on: EdgeCondition): Point[] {
  const shift = on === "failure" ? -34 : on === "human" ? 34 : 0;
  const ax = a.x + W / 2 + shift, bx = b.x + W / 2 + shift;
  if (b.x >= a.x + W) { const m = (a.x + W + b.x) / 2; return [[a.x + W, a.y + H / 2], [m, a.y + H / 2], [m, b.y + H / 2], [b.x, b.y + H / 2]]; }
  if (b.y >= a.y + H) { const m = (a.y + H + b.y) / 2 + shift / 2; return [[ax, a.y + H], [ax, m], [bx, m], [bx, b.y]]; }
  if (b.y + H <= a.y) { const side = Math.min(a.x, b.x) - 22, m = b.y + H + 24; return [[a.x, a.y + H / 2], [side, a.y + H / 2], [side, m], [b.x + 40, m], [b.x + 40, b.y + H]]; }
  if (on === "success") return [[a.x, a.y + H / 2], [b.x + W, b.y + H / 2]];
  const low = Math.max(a.y, b.y) + H + 24;
  return [[ax, a.y + H], [ax, low], [bx, low], [bx, b.y + H]];
}
function labelAt(points: Point[]): Point {
  let best: Point = points[0]!, size = -1;
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i - 1]!, [x2, y2] = points[i]!;
    const length = Math.abs(x2 - x1) + Math.abs(y2 - y1);
    if (length > size) { size = length; best = [(x1 + x2) / 2, (y1 + y2) / 2]; }
  }
  return best;
}

/** Where the window is over the drawing. */
type View = Readonly<{ x: number; y: number; z: number }>;
export function Workflows({ id }: { id?: string }) {
  const { state, go, busy } = useApp();
  const { draft, set, dirty, save, current, creating, discard } = useDraft(state.workflows, id, "workflows", { ...DEFAULT_WORKFLOW, name: "Novo fluxo", description: "" });
  const [selected, setSelected] = useState(draft.start);
  const [view, setView] = useState<View>({ x: 0, y: 0, z: 1 });
  const [panning, setPanning] = useState(false);
  const [connecting, setConnecting] = useState<string | null | false>(false);
  const [problems, setProblems] = useState<readonly WorkflowProblem[] | null>(null);
  const [error, setError] = useState("");
  const drag = useRef<{ id: string; dx: number; dy: number } | null>(null);
  const hold = useRef<{ x: number; y: number } | null>(null);
  const area = useRef<HTMLDivElement>(null);
  /** The point of the drawing under the pointer. */
  const at = (e: PointerEvent) => { const box = area.current!.getBoundingClientRect(); return [(e.clientX - box.left - view.x) / view.z, (e.clientY - box.top - view.y) / view.z] as const; };
  /** Keeps the same point of the drawing still, the middle of the window unless another is given. */
  const zoom = (by: number, x = (area.current?.clientWidth ?? 0) / 2, y = (area.current?.clientHeight ?? 0) / 2) => setView(v => { const z = Math.min(2, Math.max(0.3, Math.round((v.z + by) * 100) / 100)); return { z, x: x - (x - v.x) * z / v.z, y: y - (y - v.y) * z / v.z }; });
  const fit = () => {
    const box = area.current, xs = draft.nodes.map(n => n.x), ys = draft.nodes.map(n => n.y);
    if (!box || !xs.length) return;
    const left = Math.min(...xs), top = Math.min(...ys), w = Math.max(...xs) + W - left, h = Math.max(...ys) + H - top;
    // On a phone the whole drawing would be too small to read, so it starts from the beginning instead.
    const z = Math.min(1, Math.max(box.clientWidth < 500 ? 0.6 : 0.3, Math.floor(Math.min((box.clientWidth - 48) / w, (box.clientHeight - 48) / h) * 100) / 100));
    setView({ z, x: Math.max(24, (box.clientWidth - w * z) / 2) - left * z, y: Math.max(24, (box.clientHeight - h * z) / 2) - top * z });
  };
  const opened = creating ? "novo" : current?.id;
  useLayoutEffect(fit, [opened]);
  useEffect(() => {
    const box = area.current;
    if (!box) return;
    // The plain wheel still moves the page.
    const wheel = (e: WheelEvent) => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); const r = box.getBoundingClientRect(); zoom(e.deltaY < 0 ? 0.1 : -0.1, e.clientX - r.left, e.clientY - r.top); };
    box.addEventListener("wheel", wheel, { passive: false });
    return () => box.removeEventListener("wheel", wheel);
  }, [opened]);
  const serialized = JSON.stringify(draft);
  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => api<{ problems: WorkflowProblem[] }>("workflows/check", draft).then(r => { if (current) { setProblems(r.problems); setError(""); } }, e => { if (current) { setProblems(null); setError(e.message); } }), 250);
    return () => { current = false; clearTimeout(timer); };
  }, [serialized]);
  if (!creating && !current) return <Card><Empty title="Fluxo não encontrado" /></Card>;
  const node = draft.nodes.find(n => n.id === selected);
  const setNode = (nodeId: string, patch: Partial<WorkflowNode>) => set({ nodes: draft.nodes.map(n => n.id === nodeId ? { ...n, ...patch } : n) });
  const setExit = (from: string, on: EdgeCondition, to: string) => set({ edges: [...draft.edges.filter(e => !(e.from === from && e.on === on)), ...(to ? [{ from, to, on }] : [])] });
  const place = (value: number) => Math.min(5000, Math.max(0, Math.round(value / 5) * 5));
  const pick = (nodeId: string) => {
    if (connecting === false) return setSelected(nodeId);
    if (connecting === null) { setSelected(nodeId); return setConnecting(nodeId); }
    const source = draft.nodes.find(n => n.id === connecting)!;
    const free = EXITS[source.kind].find(on => !draft.edges.some(e => e.from === source.id && e.on === on));
    if (nodeId !== source.id && free) setExit(source.id, free, nodeId);
    setConnecting(false);
  };
  const down = (e: PointerEvent, n: WorkflowNode) => {
    if (connecting !== false || e.button !== 0) return;
    const [x, y] = at(e);
    drag.current = { id: n.id, dx: x - n.x, dy: y - n.y };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent) => {
    if (!drag.current) return;
    const [x, y] = at(e);
    setNode(drag.current.id, { x: place(x - drag.current.dx), y: place(y - drag.current.dy) });
  };
  /** Anywhere outside a step moves the drawing, to any side. */
  const grab = (e: PointerEvent) => { if (e.button !== 0 || (e.target as Element).closest(".node")) return; hold.current = { x: e.clientX - view.x, y: e.clientY - view.y }; setPanning(true); e.currentTarget.setPointerCapture(e.pointerId); };
  const pan = (e: PointerEvent) => { const from = hold.current; if (from) setView(v => ({ ...v, x: e.clientX - from.x, y: e.clientY - from.y })); };
  const release = () => { hold.current = null; setPanning(false); };
  /** A step reached by the keyboard comes into the window. */
  const reveal = (n: WorkflowNode) => { const box = area.current!; setView(v => { const left = n.x * v.z + v.x, top = n.y * v.z + v.y, inside = left >= 0 && top >= 0 && left + W * v.z <= box.clientWidth && top + H * v.z <= box.clientHeight; return inside ? v : { ...v, x: box.clientWidth / 2 - (n.x + W / 2) * v.z, y: box.clientHeight / 2 - (n.y + H / 2) * v.z }; }); };
  const add = () => {
    let n = draft.nodes.length + 1;
    while (draft.nodes.some(x => x.id === `no-${n}`)) n++;
    const created: WorkflowNode = { id: `no-${n}`, name: "Novo componente", kind: "agent", description: "", agentId: state.agents[0]?.id ?? null, timeoutS: 120, retries: 0, x: 20, y: place(Math.max(...draft.nodes.map(x => x.y), 0) + H + 60) };
    set({ nodes: [...draft.nodes, created] });
    setSelected(created.id);
    reveal(created);
  };
  const width = Math.max(720, ...draft.nodes.map(n => n.x + W + 40)), height = Math.max(520, ...draft.nodes.map(n => n.y + H + 50));
  const agentOf = (n: WorkflowNode) => state.agents.find(a => a.id === n.agentId)?.body;
  const who = (n: WorkflowNode) => n.kind === "retry" ? `Até ${n.retries} ${n.retries === 1 ? "vez" : "vezes"}` : agentOf(n)?.name ?? "";
  const phase = (n: WorkflowNode) => n.kind === "approval" ? "Você decide" : n.kind !== "agent" ? "Conferir" : agentOf(n)?.design || agentOf(n)?.permissions.write === "deny" ? "Preparar" : "Fazer";
  const phases = ["Preparar", "Fazer", "Conferir", "Você decide"].map(title => [title, draft.nodes.filter(n => canSwitchOff(n) && phase(n) === title)] as const).filter(([, nodes]) => nodes.length);
  const needsAgent = node && ["agent", "gate", "review"].includes(node.kind);
  const targets = (from: string) => [["", "Sem saída"] as const, ...draft.nodes.filter(n => n.id !== from).map(n => [n.id, n.name] as const)];
  return <>
    <Head title="Fluxos" sub="Os componentes de uma execução, na ordem: quem faz o quê e para onde vai se passar ou falhar. Cada projeto escolhe o seu em Configurar.">
      <button className="ghost" disabled={!dirty} onClick={discard}>Descartar</button><FromFile label="Importar" />{current && !creating && !dirty && <ExportButton className="secondary" kind="workflow" id={current.id} name={current.body.name} />}<button className="secondary" onClick={() => go("workflows/novo")}>+ Novo</button>
      <button className="primary" disabled={busy || !problems || problems.length > 0 || (!dirty && !creating)} onClick={() => void save()}>Salvar versão</button></Head>
    {state.workflows.length > 1 && <nav className="pills" aria-label="Fluxos">{state.workflows.map(w => <button key={w.id} aria-current={w.id === current?.id} onClick={() => go(`workflows/${w.id}`)}>{w.body.name}</button>)}</nav>}
    <div className="grid main-side flow">
      <Card title={draft.name || "Sem nome"} action={<Badge tone={dirty || creating ? "warn" : "ok"}>{dirty || creating ? "Rascunho · não salvo" : `Versão ${current!.version} salva`}</Badge>}>
        <fieldset className="phases"><legend>Componentes ligados</legend>{phases.map(([title, nodes]) => <div key={title}><b>{title}</b>{nodes.map(n => <label key={n.id}><input type="checkbox" checked={!n.off} onChange={() => { setNode(n.id, { off: !n.off }); setSelected(n.id); }} /><span>{n.name}{who(n) && <small>{who(n)}</small>}</span></label>)}</div>)}</fieldset>
        {OFF_NOTES.filter(([kind]) => draft.nodes.some(n => n.kind === kind && n.off) && !draft.nodes.some(n => n.kind === kind && !n.off)).map(([kind, text]) => <p key={kind} className="notice warn">{text}</p>)}
        <div className="row toolbar"><button className="link" onClick={add}>+ Adicionar componente</button><button className="link" aria-pressed={connecting !== false} onClick={() => setConnecting(connecting === false ? null : false)}>{connecting === false ? "Conectar" : connecting === null ? "Clique na origem" : "Clique no destino"}</button>
          <span className="spacer" /><button className="link" onClick={fit}>Ver tudo</button><button className="icon" aria-label="Diminuir" onClick={() => zoom(-0.1)}>−</button><small>{Math.round(view.z * 100)}%</small><button className="icon" aria-label="Aumentar" onClick={() => zoom(0.1)}>+</button></div>
        <div className={`canvas ${panning ? "panning" : ""}`} ref={area} tabIndex={0} role="group" aria-label="Desenho do fluxo. Arraste o fundo ou use as setas para se mover." onPointerDown={grab} onPointerMove={pan} onPointerUp={release} onPointerCancel={release} onScroll={e => { e.currentTarget.scrollTo(0, 0); }}
          onKeyDown={e => { const step = { ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40] }[e.key]; if (step && e.target === e.currentTarget) { e.preventDefault(); setView(v => ({ ...v, x: v.x + step[0]!, y: v.y + step[1]! })); } }}><div style={{ width, height, transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})`, transformOrigin: "0 0", position: "absolute" }}>
          <svg width={width} height={height} aria-hidden="true"><defs><marker id="arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M1 1 7 4 1 7" fill="none" stroke="context-stroke" strokeWidth="1.5" /></marker></defs>
            {draft.edges.map(e => { const a = draft.nodes.find(n => n.id === e.from), b = draft.nodes.find(n => n.id === e.to); if (!a || !b) return null;
              return <polyline key={`${e.from}-${e.on}`} className="edge" points={route(a, b, e.on).map(p => p.join(",")).join(" ")} markerEnd="url(#arrow)" />; })}
            {draft.edges.map(e => { const a = draft.nodes.find(n => n.id === e.from), b = draft.nodes.find(n => n.id === e.to); if (!a || !b) return null;
              const [x, y] = labelAt(route(a, b, e.on));
              const show = EXITS[a.kind].length > 1 && draft.edges.filter(o => o.from === a.id).length > 1;
              return show && <g key={`${e.from}-${e.on}`} className={`edge ${e.on}`}><rect x={x - (e.on === "human" ? 50 : 38)} y={y - 9} width={e.on === "human" ? 100 : 76} height="18" rx="9" /><text x={x} y={y + 4} textAnchor="middle">{CONDITION[e.on]}</text></g>; })}</svg>
          {draft.nodes.map(n => <button key={n.id} className={`node k-${n.kind} ${n.off ? "off" : ""} ${problems?.some(p => p.nodeId === n.id) ? "wrong" : ""}`} aria-pressed={n.id === selected} style={{ left: n.x, top: n.y, width: W, height: H }}
            onFocus={e => { if (e.currentTarget.matches(":focus-visible")) reveal(n); }} onClick={() => pick(n.id)} onPointerDown={e => down(e, n)} onPointerMove={move} onPointerUp={() => { drag.current = null; }}
            onKeyDown={e => { const step = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] }[e.key]; if (step) { e.preventDefault(); setNode(n.id, { x: place(n.x + step[0]!), y: place(n.y + step[1]!) }); } }}>
            <b>{n.name}</b><small>{n.off ? "Desligada" : n.kind === "retry" ? `Até ${n.retries} ${n.retries === 1 ? "tentativa" : "tentativas"}` : n.agentId ? state.agents.find(a => a.id === n.agentId)?.body.name ?? n.agentId : n.description || KIND[n.kind]}</small></button>)}
        </div></div>
        <p className="muted">Arraste o fundo para se mover e um componente para mudá-lo de lugar. Ctrl e a roda do mouse aproximam.</p>
        <div className="validation"><h3>Conferência do fluxo</h3>{error ? <p className="notice bad">{error}</p> : !problems ? <Badge>Verificando…</Badge> : problems.length ? <ul>{problems.map((p, i) => <li key={i}>{p.nodeId ? <button className="link t-bad" onClick={() => setSelected(p.nodeId!)}>{p.message}</button> : <span className="t-bad">{p.message}</span>}</li>)}</ul> : <Badge tone="ok">Tudo certo com as etapas</Badge>}</div>
      </Card>
      <Card title="Componente escolhido e dados do fluxo">
        <Input label="Nome do fluxo" value={draft.name} onChange={name => set({ name })} max={80} /><Input label="Descrição" value={draft.description} onChange={description => set({ description })} max={300} />
        <hr />{node ? <><Badge tone="info">Componente: {node.name}</Badge><Input label="Nome do componente" value={node.name} onChange={name => setNode(node.id, { name })} max={60} />
          <Select label="O que ela faz" value={node.kind} onChange={kind => set({ nodes: draft.nodes.map(n => n.id === node.id ? { ...n, kind, agentId: ["agent", "gate", "review"].includes(kind) ? n.agentId ?? state.agents[0]?.id ?? null : null, retries: kind === "retry" ? n.retries || 2 : n.retries } : n), edges: draft.edges.filter(e => e.from !== node.id || EXITS[kind].includes(e.on)) })} options={Object.entries(KIND) as [NodeKind, string][]} />
          {needsAgent && <Select label="Quem faz" value={node.agentId ?? ""} onChange={agentId => setNode(node.id, { agentId: agentId || null })} options={[["", "Escolha"], ...state.agents.map(a => [a.id, a.body.name] as const)]} />}
          {needsAgent && <Input label="Tempo máximo (segundos)" hint="Passou disso, ele é interrompido." type="number" value={String(node.timeoutS)} onChange={v => setNode(node.id, { timeoutS: Math.min(7200, Math.max(1, Math.trunc(Number(v)) || 1)) })} />}
          {node.kind === "retry" && <Input label="Quantas vezes corrigir antes de parar" type="number" value={String(node.retries)} onChange={v => setNode(node.id, { retries: Math.min(5, Math.max(0, Math.trunc(Number(v)) || 0)) })} />}
          {EXITS[node.kind].map(on => <Select key={on} label={{ success: "Se passar, vai para", failure: "Se falhar, vai para", human: "Se precisar da sua aprovação, vai para" }[on]} value={draft.edges.find(e => e.from === node.id && e.on === on)?.to ?? ""} onChange={to => setExit(node.id, on, to)} options={targets(node.id)} />)}
          <div className="row"><button className="secondary" disabled={draft.start === node.id} onClick={() => set({ start: node.id })}>{draft.start === node.id ? "É o início" : "Definir como início"}</button>
            <button className="ghost bad" disabled={draft.start === node.id} onClick={() => { set({ nodes: draft.nodes.filter(n => n.id !== node.id), edges: draft.edges.filter(e => e.from !== node.id && e.to !== node.id) }); setSelected(draft.start); }}>Remover componente</button></div></>
          : <p className="muted">Clique em um componente do desenho.</p>}
      </Card>
    </div></>;
}
