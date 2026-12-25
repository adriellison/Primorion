import { Avatar, Badge, clockTime, duration, Empty, Fold, Head, isLive, pct, plural, projectName, PROVIDER, SEVERITY, Stat, StateBadge, Tests, useApp } from "./ui.tsx";

export function Overview() {
  const { state, go } = useApp();
  const active = state.projects.filter(p => !p.archived);
  const live = state.runs.filter(isLive);
  const blocked = live.filter(r => r.state === "BLOCKED" || r.state === "AWAITING_APPROVAL");
  // Latest result of each project's newest run with tests; older runs are history.
  const latest = active.flatMap(p => { const run = state.runs.find(r => r.projectId === p.id && r.tests); return run?.tests ? [run.tests] : []; });
  const tests = latest.reduce((a, t) => ({ total: a.total + t.total, passed: a.passed + t.passed, failed: a.failed + t.failed, pending: a.pending + t.pending }), { total: 0, passed: 0, failed: 0, pending: 0 });
  const open = state.incidents.filter(i => i.state !== "resolved");
  const attention = blocked[0];
  return <>
    <Head title="Visão geral" sub="O que está em andamento, o que espera você e como estão os testes.">
      <button className="primary" onClick={() => go("projetos/novo")}>+ Novo projeto</button></Head>
    <div className="grid stats">
      <Stat label="Projetos" value={active.length} tone="info" note={plural(state.projects.length - active.length, "arquivado", "arquivados")} />
      <Stat label="Execuções em aberto" value={live.length} tone="info" note={`${blocked.length} aguardando você`} />
      <Stat label="Testes passaram" value={tests.total ? `${pct(tests)}%` : "—"} tone="ok" note={tests.total ? `${tests.passed} de ${tests.total}, na última execução de cada projeto` : "Nenhum teste registrado"} />
      <Stat label="Erros abertos" value={open.length} tone={open.length ? "bad" : "idle"} note={plural(open.filter(i => i.proposal?.state === "in-review").length, "proposta espera você", "propostas esperam você")} />
    </div>
    <div className="grid main-side">
      <Fold id="geral-projetos" title="Projetos monitorados" note="Os seus projetos e o que está acontecendo em cada um." action={<button className="link" onClick={() => go("projetos")}>Ver projetos</button>}>
        {active.length ? <div className="scroll"><table className="list"><thead><tr><th>Projeto / Fluxo</th><th>Execução atual</th><th>Estado</th></tr></thead><tbody>
          {active.slice(0, 8).map(p => {
            const run = state.runs.find(r => r.projectId === p.id);
            const workflow = state.workflows.find(w => w.id === p.workflowId);
            return <tr key={p.id}><td><button className="who" onClick={() => go(`projetos/${p.id}`)}><Avatar name={p.name} /><span><b>{p.name}</b><small>{workflow?.body.name} / v{workflow?.version}</small></span></button></td>
              <td>{run ? <button className="link" onClick={() => go(`execucoes/${run.id}`)}>{run.id}{run.nodeName && isLive(run) ? ` • ${run.nodeName}` : ""}</button> : "—"}</td>
              <td>{run ? <StateBadge of={run.state} /> : <Badge>Sem execução</Badge>}</td></tr>;
          })}</tbody></table></div>
          : <Empty title="Nenhum projeto cadastrado">Vincule uma pasta do seu computador para começar. <button className="link" onClick={() => go("projetos/novo")}>Cadastrar projeto</button></Empty>}
      </Fold>
      <Fold id="geral-agentes" title="Agentes em atividade" note="Quem está trabalhando agora.">
        <p className="muted">{live.filter(r => r.agentId).length} com tarefa · {state.agents.length} configurados</p>
        <ul className="plain">{state.agents.slice(0, 6).map(a => {
          const run = live.find(r => r.agentId === a.id);
          return <li key={a.id}><i className={`dot ${run ? (run.state === "BLOCKED" ? "warn" : "info") : "ok"}`} /><div><b>{a.body.name}</b><small>{PROVIDER[a.body.bindings[0]!.provider]} · {run ? `${run.id}, ${run.nodeName}` : "sem tarefa"}</small></div></li>;
        })}</ul>
      </Fold>
      <Fold id="geral-qualidade" title="Qualidade e pontos de atenção" note="Resultado dos testes e o que precisa de uma decisão sua.">
        <div className="split"><div><b>Testes · {tests.total} no total</b><Tests tests={tests} /><p className="muted">{tests.passed} passaram · {tests.failed} falharam · {tests.pending} pendentes</p></div>
          <div>{attention ? <><Badge tone="warn">{blocked.length} {blocked.length === 1 ? "pendência" : "pendências"}</Badge><b>{attention.id} · {projectName(state.projects, attention.projectId)}</b>
            <p className="muted">{attention.blockedReason ?? "Aguardando sua aprovação."}</p><button className="link" onClick={() => go(`execucoes/${attention.id}`)}>Abrir execução</button></>
            : open[0] ? <><Badge tone={SEVERITY[open[0].severity]![1]}>{open[0].id}</Badge><b>{open[0].title}</b><p className="muted">{open[0].detail}</p></> : <p className="muted">Nada aguardando você.</p>}</div></div>
      </Fold>
      <Fold id="geral-eventos" title="Eventos recentes" note="As últimas coisas que o Primorion fez.">
        {state.events.length ? <ul className="log short">{state.events.slice(0, 6).map(e => <li key={e.sequence}><time title={duration(state.now - e.at)}>{clockTime(e.at)}</time><button onClick={() => go(`execucoes/${e.runId}`)}><b>{e.runId}</b> {e.message}</button></li>)}</ul>
          : <Empty title="Nenhum evento registrado" />}
      </Fold>
    </div>
  </>;
}
