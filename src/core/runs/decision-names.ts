/** Plain names for the recorded decisions, shared by the screen and the report. */
const KINDS: Readonly<Record<string, string>> = {
  answers: "Resposta à IA", comments: "Comentários", edit: "Edição de arquivo", checks: "Rodar testes", approval: "Aprovação",
  apply: "Aplicação", resume: "Retomada", cancel: "Cancelamento", reconciliation: "Reconciliação",
};
export function decisionName(kind: string): string {
  const plain = kind.replace("-auto", "");
  return `${KINDS[plain] ?? "Outra decisão"}${kind.endsWith("-auto") ? " (automática)" : ""}`;
}
const REFUSED: ReadonlySet<string> = new Set(["rejected"]);
export const decisionResult = (decision: string): string => REFUSED.has(decision) ? " · recusada" : decision === "approved" ? " · aprovada" : "";
