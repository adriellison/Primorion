/**
 * Incidents and controlled learning (RF-10/RF-17). A proposal is never applied
 * by the Primorion: approval requires recorded regression evidence and only
 * marks the text as approved. Approval does not activate anything.
 */
import type { DatabaseSync } from "node:sqlite";
import { CatalogError, choice, record, text } from "../catalog/registry.ts";
import { transaction } from "../persistence/database.ts";
import { redactSecrets } from "../telemetry/secrets.ts";

export type Severity = "critical" | "high" | "medium" | "low";
export type Proposal = Readonly<{ name: string; rule: string; state: "draft" | "in-review" | "approved" | "rejected"; reason: string }>;
export type Regression = Readonly<{ plan: string; result: "not-run" | "passed" | "failed"; evidence: string }>;
export type Incident = Readonly<{
  id: string; signature: string; projectId: string | null; runId: string | null; title: string; detail: string;
  severity: Severity; state: "open" | "triage" | "resolved"; hypothesis: string; occurrences: number;
  proposal: Proposal | null; regression: Regression | null; resolution: string; createdAt: number; updatedAt: number;
  log: readonly Readonly<{ at: number; runId: string | null; message: string }>[];
}>;
/** Redact each field before serializing, so the stored JSON stays valid. */
const redacted = (value: Proposal | Regression | null): string | null => value &&
  JSON.stringify(Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactSecrets(item)])));
const SEVERITIES = ["critical", "high", "medium", "low"] as const;

/** How the resolution written by the Primorion starts. */
const OVERCOME = "Resolvido na própria execução.";

export class Incidents {
  private readonly db: DatabaseSync;
  private readonly clock: () => number;
  constructor(db: DatabaseSync, clock: () => number) { this.db = db; this.clock = clock; }

  list(): Incident[] {
    const logs = new Map<string, Incident["log"][number][]>();
    for (const r of this.db.prepare("SELECT * FROM incident_log ORDER BY sequence DESC").all()) {
      const id = String(r.incident_id);
      if (!logs.has(id)) logs.set(id, []);
      logs.get(id)!.push({ at: Number(r.at), runId: r.run_id === null ? null : String(r.run_id), message: String(r.message) });
    }
    return this.db.prepare("SELECT * FROM incidents ORDER BY number DESC").all().map(r => ({
      id: String(r.id), signature: String(r.signature), projectId: r.project_id as string | null, runId: r.run_id as string | null,
      title: String(r.title), detail: String(r.detail), severity: r.severity as Severity, state: r.state as Incident["state"],
      hypothesis: String(r.hypothesis), occurrences: Number(r.occurrences),
      proposal: r.proposal ? JSON.parse(String(r.proposal)) : null, regression: r.regression ? JSON.parse(String(r.regression)) : null,
      resolution: String(r.resolution), createdAt: Number(r.created_at), updatedAt: Number(r.updated_at), log: logs.get(String(r.id)) ?? [],
    }));
  }
  get(id: string): Incident {
    return this.list().find(i => i.id === id) ?? (() => { throw new CatalogError("not-found", "Erro não encontrado."); })();
  }
  private note(id: string, runId: string | null, message: string): void {
    this.db.prepare("INSERT INTO incident_log (incident_id, run_id, at, message) VALUES (?,?,?,?)").run(id, runId, this.clock(), redactSecrets(message));
  }

  /** Same signature while unresolved counts as another occurrence, not a new incident. */
  open(input: Readonly<{ signature: string; projectId: string | null; runId: string | null; title: string; detail: string; severity: Severity }>): Incident {
    return transaction(this.db, () => {
      const now = this.clock();
      const known = this.db.prepare("SELECT id FROM incidents WHERE signature=? AND state<>'resolved'").get(input.signature);
      const settled = known ? undefined : this.db.prepare("SELECT id FROM incidents WHERE signature=? AND state='resolved' AND resolution LIKE ? ORDER BY number DESC").get(input.signature, `${OVERCOME}%`);
      if (settled) {
        // It came back: the same record goes on, so that a repeated problem is seen as one.
        this.db.prepare("UPDATE incidents SET state='open', resolution='' WHERE id=?").run(String(settled.id));
        this.note(String(settled.id), input.runId, "Voltou a acontecer.");
        return this.open(input);
      }
      if (known) {
        const id = String(known.id);
        this.db.prepare("UPDATE incidents SET occurrences=occurrences+1, run_id=?, detail=?, updated_at=? WHERE id=?")
          .run(input.runId, redactSecrets(input.detail), now, id);
        this.note(id, input.runId, `Nova ocorrência: ${input.detail}`);
        return this.get(id);
      }
      const number = Number(this.db.prepare("SELECT coalesce(max(number),0)+1 AS n FROM incidents").get()!.n);
      const id = `ERR-${String(number).padStart(3, "0")}`;
      this.db.prepare(`INSERT INTO incidents (id, signature, project_id, run_id, title, detail, severity, state, hypothesis, occurrences, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?,'open','',1,?,?)`)
        .run(id, input.signature, input.projectId, input.runId, input.title, redactSecrets(input.detail), input.severity, now, now);
      this.note(id, input.runId, `Registrado: ${input.detail}`);
      return this.get(id);
    });
  }
  /**
   * Closes what the run itself got over, such as another AI taking the step or a correction that passed.
   * What a person already touched (triage, proposal, reopening) stays with the person.
   */
  overcome(runId: string, how: string, signatures: readonly string[] | null = null): readonly string[] {
    return transaction(this.db, () => {
      const rows = this.db.prepare(`SELECT id, signature FROM incidents WHERE run_id=? AND state='open' AND proposal IS NULL
        AND NOT EXISTS (SELECT 1 FROM incident_log l WHERE l.incident_id=incidents.id AND l.message LIKE 'Erro reaberto%')`).all(runId)
        .filter(r => !signatures || signatures.includes(String(r.signature)));
      for (const { id } of rows) {
        this.db.prepare("UPDATE incidents SET state='resolved', resolution=?, updated_at=? WHERE id=?").run(`${OVERCOME} ${how}`, this.clock(), id!);
        this.note(String(id), runId, `Encerrado: ${how}`);
      }
      return rows.map(r => String(r.id));
    });
  }
  report(input: unknown): Incident {
    const v = record(input, "Erro");
    const projectId = text(v.projectId, "Projeto", 40, true) || null;
    if (projectId && !this.db.prepare("SELECT 1 FROM projects WHERE id=?").get(projectId)) throw new CatalogError("not-found", "Projeto não encontrado.");
    const title = text(v.title, "Título", 160);
    return this.open({
      signature: `manual:${projectId ?? "-"}:${title.toLowerCase()}`, projectId, runId: null, title,
      detail: text(v.detail, "Descrição", 4000), severity: choice(v.severity, SEVERITIES, "Gravidade"),
    });
  }

  act(id: string, input: unknown): Incident {
    const v = record(input, "Ação");
    const action = choice(v.action, ["triage", "propose", "regression", "submit", "approve", "reject", "resolve", "reopen"] as const, "Ação");
    return transaction(this.db, () => {
      const current = this.get(id);
      const refuse = (message: string): never => { throw new CatalogError("conflict", message); };
      if (current.state === "resolved" && action !== "reopen") refuse("O erro já foi resolvido. Reabra para alterar.");
      const next = { proposal: current.proposal, regression: current.regression, state: current.state, hypothesis: current.hypothesis, severity: current.severity, resolution: current.resolution };
      let message: string;
      if (action === "triage") {
        next.hypothesis = text(v.hypothesis, "Hipótese", 4000, true);
        next.severity = choice(v.severity, SEVERITIES, "Gravidade");
        next.state = "triage";
        message = "Triagem atualizada.";
      } else if (action === "propose") {
        next.proposal = { name: text(v.name, "Nome da regra", 120), rule: text(v.rule, "Regra proposta", 4000), state: "draft", reason: "" };
        next.regression = { plan: text(v.plan, "Teste de regressão", 4000), result: "not-run", evidence: "" };
        next.state = "triage";
        message = "Proposta escrita. A evidência anterior foi descartada.";
      } else if (action === "regression") {
        if (!current.proposal || !current.regression) refuse("Escreva a proposta antes de registrar o teste.");
        if (current.proposal!.state === "approved") refuse("A proposta já foi aprovada.");
        next.regression = { plan: current.regression!.plan, result: choice(v.result, ["passed", "failed"] as const, "Resultado"), evidence: text(v.evidence, "Evidência", 4000) };
        next.proposal = { ...current.proposal!, state: "draft" };
        message = `Teste de regressão registrado pelo responsável: ${next.regression.result === "passed" ? "passou" : "falhou"}.`;
      } else if (action === "submit") {
        if (current.proposal?.state !== "draft") refuse("Só um rascunho pode ir para revisão.");
        next.proposal = { ...current.proposal!, state: "in-review" };
        message = "Proposta enviada à revisão humana.";
      } else if (action === "approve") {
        if (current.proposal?.state !== "in-review") refuse("A proposta precisa estar em revisão.");
        if (current.regression?.result !== "passed") refuse("Registre um teste de regressão aprovado, com evidência, antes de aprovar.");
        next.proposal = { ...current.proposal!, state: "approved", reason: text(v.reason, "Motivo", 1000) };
        message = "Proposta aprovada. Nenhuma regra foi ativada automaticamente.";
      } else if (action === "reject") {
        if (!current.proposal || current.proposal.state === "approved") refuse("Não há proposta pendente para rejeitar.");
        next.proposal = { ...current.proposal!, state: "rejected", reason: text(v.reason, "Motivo", 1000) };
        message = "Proposta rejeitada e mantida no histórico.";
      } else if (action === "resolve") {
        next.resolution = text(v.reason, "Como foi resolvido", 2000);
        next.state = "resolved";
        message = "Erro resolvido com evidência informada.";
      } else {
        if (current.state !== "resolved") refuse("O erro já está aberto.");
        next.state = "open";
        next.resolution = "";
        message = `Erro reaberto: ${text(v.reason, "Motivo", 1000)}`;
      }
      this.db.prepare("UPDATE incidents SET proposal=?, regression=?, state=?, hypothesis=?, severity=?, resolution=?, updated_at=? WHERE id=?").run(
        redacted(next.proposal), redacted(next.regression),
        next.state, redactSecrets(next.hypothesis), next.severity, redactSecrets(next.resolution), this.clock(), id,
      );
      this.note(id, null, message);
      return this.get(id);
    });
  }
}
