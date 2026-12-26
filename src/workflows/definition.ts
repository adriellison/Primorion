/** Declarative workflow graph: types, validation and the default definition. */
export type NodeKind = "agent" | "gate" | "retry" | "review" | "approval" | "pause" | "finish";
export type EdgeCondition = "success" | "failure" | "human";
export type WorkflowNode = Readonly<{
  id: string; name: string; kind: NodeKind; description: string;
  agentId: string | null; timeoutS: number; retries: number; x: number; y: number;
  /** Switched off by the operator: the run goes around it. */
  off?: boolean;
}>;
export type WorkflowEdge = Readonly<{ from: string; to: string; on: EdgeCondition }>;
export type Workflow = Readonly<{
  name: string; description: string; start: string;
  nodes: readonly WorkflowNode[]; edges: readonly WorkflowEdge[];
}>;
export type WorkflowProblem = Readonly<{ nodeId: string | null; message: string }>;

export const NODE_KINDS: readonly NodeKind[] = ["agent", "gate", "retry", "review", "approval", "pause", "finish"];
const NEEDS_AGENT = new Set<NodeKind>(["agent", "gate", "review"]);
const REQUIRED_EDGES: Readonly<Record<NodeKind, readonly EdgeCondition[]>> = {
  agent: ["success"], gate: ["success", "failure"], retry: ["success", "failure"],
  review: ["success", "failure"], approval: ["success", "failure"], pause: [], finish: [],
};

export function nextNode(workflow: Workflow, from: string, on: EdgeCondition): string | null {
  return workflow.edges.find(e => e.from === from && e.on === on)?.to ?? null;
}

/** The approval of the result: after it nobody works, checks or decides any more. */
export function isFinalApproval(workflow: Workflow, id: string | null): boolean {
  const kind = (at: string | null) => workflow.nodes.find(n => n.id === at)?.kind;
  if (kind(id) !== "approval") return false;
  for (let at = nextNode(workflow, id!, "success"), steps = 0; at && steps <= workflow.nodes.length; at = nextNode(workflow, at, "success"), steps++) {
    if (kind(at) === "finish") return true;
    if (["agent", "gate", "review", "approval"].includes(kind(at)!)) return false;
  }
  return false;
}

function reach(workflow: Workflow, from: string, without: (node: WorkflowNode) => boolean = () => false): Set<string> {
  const byId = new Map(workflow.nodes.map(n => [n.id, n]));
  const seen = new Set<string>();
  const queue = [from];
  while (queue.length) {
    const id = queue.pop()!;
    const node = byId.get(id);
    if (!node || seen.has(id) || without(node)) continue;
    seen.add(id);
    for (const edge of workflow.edges) if (edge.from === id) queue.push(edge.to);
  }
  return seen;
}

/** Every step that can still happen after one. */
export const reachable = (workflow: Workflow, from: string): Set<string> => { const next = workflow.edges.filter(e => e.from === from).flatMap(e => [...reach(workflow, e.to)]); return new Set(next); };

/** Structural and safety rules. A definition with any problem cannot be published or executed. */
export function validateWorkflow(workflow: Workflow, agentIds: ReadonlySet<string>): WorkflowProblem[] {
  const problems: WorkflowProblem[] = [];
  const add = (nodeId: string | null, message: string) => { problems.push({ nodeId, message }); };
  const byId = new Map(workflow.nodes.map(n => [n.id, n]));
  if (byId.size !== workflow.nodes.length) add(null, "Há nós com identificador repetido.");
  if (!byId.has(workflow.start)) { add(null, "O nó inicial não existe."); return problems; }
  const used = new Set<string>();
  for (const edge of workflow.edges) {
    if (!byId.has(edge.from) || !byId.has(edge.to)) add(null, `Conexão aponta para um nó inexistente (${edge.from} → ${edge.to}).`);
    const key = `${edge.from} ${edge.on}`;
    if (used.has(key)) add(edge.from, "Há mais de uma saída para a mesma condição.");
    used.add(key);
  }
  for (const node of workflow.nodes) {
    for (const on of REQUIRED_EDGES[node.kind]) {
      if (!used.has(`${node.id} ${on}`)) add(node.id, `“${node.name}” precisa de saída para ${on === "success" ? "sucesso" : "falha"}.`);
    }
    if (node.kind !== "review" && used.has(`${node.id} human`)) add(node.id, "Só a revisão pode encaminhar para aprovação humana.");
    if ((node.kind === "pause" || node.kind === "finish") && workflow.edges.some(e => e.from === node.id)) {
      add(node.id, `“${node.name}” é um nó final e não pode ter saída.`);
    }
    if (node.off && !canSwitchOff(node)) add(node.id, `“${node.name}” não pode ser desligado.`);
    if (NEEDS_AGENT.has(node.kind) && (!node.agentId || !agentIds.has(node.agentId))) add(node.id, `“${node.name}” precisa de um agente existente.`);
    if (node.kind === "retry" && (node.retries < 1 || node.retries > 5)) add(node.id, "O limite de tentativas deve ficar entre 1 e 5.");
  }
  if (problems.length) return problems;

  const reachable = reach(workflow, workflow.start);
  for (const node of workflow.nodes) if (!reachable.has(node.id)) add(node.id, `“${node.name}” não é alcançado a partir do início.`);
  const finishes = workflow.nodes.filter(n => n.kind === "finish").map(n => n.id);
  if (!finishes.some(id => reachable.has(id))) add(null, "Nenhum caminho chega à conclusão.");
  for (const [kind, label] of [["gate", "um gate de validação"], ["review", "a revisão independente"]] as const) {
    const bypass = reach(workflow, workflow.start, n => n.kind === kind);
    if (finishes.some(id => bypass.has(id))) add(null, `Existe um caminho até a conclusão que não passa por ${label}.`);
  }
  // Every cycle must go through a bounded retry node.
  const state = new Map<string, "open" | "done">();
  const cyclic = (id: string): boolean => {
    if (byId.get(id)!.kind === "retry" || state.get(id) === "done") return false;
    if (state.get(id) === "open") return true;
    state.set(id, "open");
    const found = workflow.edges.some(e => e.from === id && cyclic(e.to));
    state.set(id, "done");
    return found;
  };
  if (workflow.nodes.some(n => cyclic(n.id))) add(null, "Há um ciclo sem nó de retry; a repetição precisa ter limite.");
  if (!activeWorkflow(workflow).nodes.some(n => n.kind === "agent")) add(null, "Deixe ao menos um componente de agente ligado.");
  const authors = new Set(workflow.nodes.filter(n => n.kind === "agent").map(n => n.agentId));
  for (const node of workflow.nodes) {
    if (node.kind === "review" && authors.has(node.agentId)) add(node.id, "O revisor não pode ser o mesmo agente que executa.");
  }
  return problems;
}

const node = (id: string, name: string, kind: NodeKind, description: string, agentId: string | null, x: number, y: number, retries = 0): WorkflowNode =>
  ({ id, name, kind, description, agentId, timeoutS: 1800, retries, x, y });

/** Steps the operator may switch off, and the exit a run takes instead. */
export const canSwitchOff = (node: WorkflowNode) => !["pause", "finish"].includes(node.kind);
function around(workflow: Workflow, id: string): string {
  const seen = new Set<string>();
  for (let current = id; ; ) {
    const node = workflow.nodes.find(n => n.id === current);
    if (!node?.off || seen.has(current)) return current;
    seen.add(current);
    // Without retry, a failure goes straight to its pause. Without review, a person still decides when the flow has that exit.
    const next = node.kind === "retry" ? nextNode(workflow, current, "failure") : (node.kind === "review" ? nextNode(workflow, current, "human") : null) ?? nextNode(workflow, current, "success");
    if (!next) return current;
    current = next;
  }
}
/** The graph a run follows: switched-off steps removed, and whatever became unreachable with them. */
export function activeWorkflow(workflow: Workflow): Workflow {
  if (!workflow.nodes.some(n => n.off)) return workflow;
  const start = around(workflow, workflow.start);
  const edges = workflow.edges.filter(e => !workflow.nodes.find(n => n.id === e.from)?.off).map(e => ({ ...e, to: around(workflow, e.to) }));
  const active = { ...workflow, start, edges };
  const kept = reach(active, start);
  return { ...active, nodes: workflow.nodes.filter(n => kept.has(n.id)), edges: edges.filter(e => kept.has(e.from)) };
}

export const DESIGN_WORKFLOW: Workflow = {
  name: "Implementação com design",
  description: "Planejar, desenhar as telas no FigCraft, aprovar o design, implementar, testar, revisar e aprovar.",
  start: "plano",
  nodes: [
    node("plano", "Plano", "agent", "Contexto + tarefa", "planejamento", 20, 20),
    node("design", "Design", "agent", "Telas no FigCraft", "design", 270, 20),
    node("aprovar-design", "Aprovar o design", "approval", "Você confere as telas", null, 520, 20),
    node("implementar", "Implementar", "agent", "Engenharia · corrigir", "engenharia", 810, 20),
    node("testes", "Testes", "gate", "Validação automática", "qualidade", 1070, 20),
    node("retry", "Retry", "retry", "Até 2 tentativas", null, 810, 220, 2),
    node("revisao", "Revisão independente", "review", "Revisor · evidências", "revisao", 1070, 220),
    node("pausar", "Pausar", "pause", "Checkpoint + motivo", null, 520, 420),
    node("concluir", "Concluir", "finish", "Salvar evidências", null, 810, 420),
    node("aprovacao", "Aprovação humana", "approval", "Gate quando exigido", null, 1070, 420),
  ],
  edges: [
    { from: "plano", to: "design", on: "success" },
    { from: "design", to: "aprovar-design", on: "success" },
    { from: "aprovar-design", to: "implementar", on: "success" },
    { from: "aprovar-design", to: "pausar", on: "failure" },
    { from: "implementar", to: "testes", on: "success" },
    { from: "testes", to: "revisao", on: "success" },
    { from: "testes", to: "retry", on: "failure" },
    { from: "retry", to: "implementar", on: "success" },
    { from: "retry", to: "pausar", on: "failure" },
    { from: "revisao", to: "concluir", on: "success" },
    { from: "revisao", to: "aprovacao", on: "human" },
    { from: "revisao", to: "pausar", on: "failure" },
    { from: "aprovacao", to: "concluir", on: "success" },
    { from: "aprovacao", to: "pausar", on: "failure" },
  ],
};
export const DEFAULT_WORKFLOW: Workflow = {
  name: "Implementação",
  description: "Planejar, implementar, testar, corrigir com limite, revisar e aprovar.",
  start: "plano",
  nodes: [
    node("plano", "Plano", "agent", "Contexto + tarefa", "planejamento", 20, 20),
    node("implementar", "Implementar", "agent", "Engenharia · corrigir", "engenharia", 260, 20),
    node("testes", "Testes", "gate", "Validação automática", "qualidade", 500, 20),
    node("retry", "Retry", "retry", "Até 2 tentativas", null, 260, 220, 2),
    node("revisao", "Revisão independente", "review", "Revisor · evidências", "revisao", 500, 220),
    node("pausar", "Pausar", "pause", "Checkpoint + motivo", null, 20, 405),
    node("concluir", "Concluir", "finish", "Salvar evidências", null, 260, 405),
    node("aprovacao", "Aprovação humana", "approval", "Gate quando exigido", null, 500, 405),
  ],
  edges: [
    { from: "plano", to: "implementar", on: "success" },
    { from: "implementar", to: "testes", on: "success" },
    { from: "testes", to: "revisao", on: "success" },
    { from: "testes", to: "retry", on: "failure" },
    { from: "retry", to: "implementar", on: "success" },
    { from: "retry", to: "pausar", on: "failure" },
    { from: "revisao", to: "concluir", on: "success" },
    { from: "revisao", to: "aprovacao", on: "human" },
    { from: "revisao", to: "pausar", on: "failure" },
    { from: "aprovacao", to: "concluir", on: "success" },
    { from: "aprovacao", to: "pausar", on: "failure" },
  ],
};
