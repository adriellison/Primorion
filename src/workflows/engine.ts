/**
 * Workflow engine port and its LangGraph.js implementation (ADR-STACK-001).
 *
 * LangGraph walks the published graph and refuses any transition that is not
 * one of its edges. It holds no operational state: every node result is
 * committed to the Primorion database before the graph moves, so a resume
 * starts a new walk from the persisted node instead of a second checkpoint.
 */
import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import type { Workflow } from "./definition.ts";

// Run data must never leave the computer through LangChain tracing.
process.env.LANGSMITH_TRACING = "false";
process.env.LANGCHAIN_TRACING_V2 = "false";

export interface WorkflowEngine {
  /** Execute from `start`. `execute` returns the next node, or null to stop the walk. */
  walk(workflow: Workflow, start: string, execute: (nodeId: string) => Promise<string | null>): Promise<void>;
}

const Cursor = Annotation.Root({ next: Annotation<string | null> });
const MAX_STEPS = 200;

export class LangGraphEngine implements WorkflowEngine {
  async walk(workflow: Workflow, start: string, execute: (nodeId: string) => Promise<string | null>): Promise<void> {
    if (!workflow.nodes.some(n => n.id === start)) throw new Error("Unknown start node");
    // Node ids come from operator definitions; the prefix avoids LangGraph's reserved names.
    const name = (id: string) => `n:${id}`.replace(":", "_");
    // LangGraph refuses nodes that this walk cannot reach, such as the plan when resuming at the tests.
    const reachable = new Set([start]);
    for (const id of reachable) for (const edge of workflow.edges) if (edge.from === id) reachable.add(edge.to);
    const nodes = workflow.nodes.filter(n => reachable.has(n.id));
    const graph = new StateGraph(Cursor) as any;
    for (const node of nodes) graph.addNode(name(node.id), async () => ({ next: await execute(node.id) }));
    graph.addEdge(START, name(start));
    for (const node of nodes) {
      const targets = [...new Set(workflow.edges.filter(e => e.from === node.id).map(e => e.to))];
      graph.addConditionalEdges(name(node.id), (state: { next: string | null }) => {
        if (state.next === null) return END;
        // A node may ask to run again only through an edge of the definition.
        if (!targets.includes(state.next)) throw new Error("Transition is not an edge of the workflow");
        return name(state.next);
      }, [...targets.map(name), END]);
    }
    await graph.compile().invoke({ next: null }, { recursionLimit: MAX_STEPS });
  }
}
