import { AIS } from "../../../catalog/ais.ts";
import { Card, clockTime, duration, pct, plural, projectName, Tests, useApp } from "../ui.tsx";
import { Mark, waitOf } from "./common.tsx";
import { Icon } from "./icons.tsx";

const WEEK = 7 * 86_400_000;
export function Panel() {
  const { state, go } = useApp();
  const weeks = [3, 2, 1, 0].map(ago => ({ label: ago === 0 ? "Esta semana" : ago === 1 ? "Semana passada" : `Há ${ago} semanas`, count: state.runs.filter(r => { const age = state.now - r.createdAt; return age >= ago * WEEK && age < (ago + 1) * WEEK; }).length }));
  const most = Math.max(1, ...weeks.map(w => w.count)), month = weeks.reduce((sum, w) => sum + w.count, 0);
  const active = state.projects.filter(p => !p.archived);
  const by = active.map(p => ({ p, count: state.runs.filter(r => r.projectId === p.id).length })).filter(x => x.count).sort((a, b) => b.count - a.count).slice(0, 5), top = Math.max(1, ...by.map(x => x.count));
  // The newest result of each project; older ones are history.
  const tests = active.flatMap(p => { const run = state.runs.find(r => r.projectId === p.id && r.tests); return run?.tests ? [run.tests] : []; }).reduce((a, t) => ({ total: a.total + t.total, passed: a.passed + t.passed, failed: a.failed + t.failed, pending: a.pending + t.pending }), { total: 0, passed: 0, failed: 0, pending: 0 });
  const waiting = state.runs.filter(waitOf), incidents = state.incidents.filter(i => i.state !== "resolved"), off = (state.settings.off ?? "").split(","), problems = state.problems ?? [], used = state.history;
  return <><header className="page-head"><h1>Painel</h1></header>
    <div className="dash">
      <Card title="Execuções nas últimas quatro semanas"><p className="big">{month}</p><div className="columns" role="img" aria-label={weeks.map(w => `${w.label}: ${w.count}`).join(", ")}>{weeks.map(w => <div key={w.label}><b>{w.count}</b><i style={{ height: `${Math.round(w.count / most * 92) + 2}px` }} /><small>{w.label}</small></div>)}</div></Card>
      <Card title="Execuções por projeto">{by.length ? <ul className="bars">{by.map(({ p, count }) => <li key={p.id}><button className="who" onClick={() => go(`projetos/${p.id}`)}><Mark project={p} /><span>{p.name}</span></button><span className="fill"><i style={{ width: `${count / top * 100}%` }} /></span><b>{count}</b></li>)}</ul> : <p className="muted">Nenhuma execução ainda.</p>}</Card>
      <Card title="Trabalho das IAs">{used?.runs ? <dl className="totals"><div><dt>Tempo de trabalho</dt><dd>{duration(used.ms)}</dd></div><div><dt>Texto lido e escrito</dt><dd>{used.tokens >= 1e6 ? `${(used.tokens / 1e6).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mi` : used.tokens.toLocaleString("pt-BR")} tokens</dd></div><div><dt>Execuções com IA</dt><dd>{used.runs}</dd></div></dl> : <p className="muted">Aparece depois da primeira execução com uma IA. A simulação não conta.</p>}</Card>
      <Card title="Testes">{tests.total ? <><p className="big">{pct(tests)}%</p><Tests tests={tests} /><p className="muted">{tests.passed} passaram · {tests.failed} falharam · {tests.pending} pendentes, na última execução de cada projeto</p></> : <p className="muted">Nenhum teste registrado.</p>}</Card>
      <Card title="IAs"><ul className="plain">{AIS.map(({ id, name }) => { const ai = state.real.ais.find(a => a.id === id), isOff = off.includes(id); return <li key={id}><b className="grow">{name}</b><small className={ai?.ready ? "t-ok" : ""}>{isOff ? "Desligada" : ai?.ready ? ai.approved ? "Pronta" : "Só conversa" : "Falta ativar"}</small></li>; })}</ul><button className="link fit" onClick={() => go("configuracoes/ias")}>Escolher onde usar cada uma</button></Card>
      <Card title="Pontos de atenção">{!waiting.length && !incidents.length && !problems.length ? <p className="muted">Nada pede a sua atenção.</p> : <ul className="plain">
        {waiting.length > 0 && <li><button className="last" onClick={() => go(waiting.length === 1 ? `execucoes/${waiting[0]!.id}` : "execucoes")}><span><b>{waiting.length === 1 ? "1 execução espera você" : `${waiting.length} execuções esperam você`}</b><small>{waiting.slice(0, 3).map(r => r.title).join(", ")}</small></span><Icon name="leave" /></button></li>}
        {incidents.length > 0 && <li><button className="last" onClick={() => go("erros")}><span><b>{plural(incidents.length, "erro aberto", "erros abertos")}</b><small>{incidents[0]!.title}</small></span><Icon name="leave" /></button></li>}
        {problems.length > 0 && <li><button className="last" onClick={() => go("diagnostico")}><span><b>Este computador</b><small>{problems.join(" ")}</small></span><Icon name="leave" /></button></li>}</ul>}</Card>
      <Card title="Últimos eventos" className="wide-card">{state.events.length ? <ul className="log short">{state.events.slice(0, 6).map(e => { const run = state.runs.find(r => r.id === e.runId); return <li key={e.sequence}><time>{clockTime(e.at)}</time><button onClick={() => go(`execucoes/${e.runId}`)}><b>{run ? `${projectName(state.projects, run.projectId)} · ${e.runId}` : e.runId}</b> {e.message}</button></li>; })}</ul> : <p className="muted">Nenhum evento registrado.</p>}</Card>
    </div></>;
}
