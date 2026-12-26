import { AI_NAME, AIS } from "../../catalog/ais.ts";
import { useEffect, useRef, useState } from "react";
import { api, type Incident } from "./api.ts";
import { Area, Badge, Card, clockTime, dateTime, Dialog, Empty, Fold, Head, Input, plural, projectName, ReasonDialog, Select, SEVERITY, Stat, StateBadge, useApp, Markdown, isLive, type Tone } from "./ui.tsx";
import { Progress } from "./nova/motion.tsx";
import { MotionSettings, SeasonSettings } from "./nova/dress.tsx";
import { ColourSettings } from "./nova/themes.tsx";
import { inWindow } from "./nova/titlebar.tsx";
import { FolderPicker } from "./projects.tsx";
import { PacePicker } from "./runs.tsx";

type Severity = Incident["severity"];
const severities = Object.entries(SEVERITY).map(([k, v]) => [k as Severity, v[0]] as const);
const PROPOSAL: Record<string, readonly [string, Tone]> = { draft: ["Rascunho", "idle"], "in-review": ["Em revisão humana", "warn"], approved: ["Aprovada · não ativada", "ok"], rejected: ["Rejeitada", "bad"] };
const REGRESSION: Record<string, readonly [string, Tone]> = { "not-run": ["Teste não executado", "warn"], passed: ["Teste passou", "ok"], failed: ["Teste falhou", "bad"] };

export function Incidents({ id }: { id?: string }) {
  const { state, go } = useApp();
  const [filter, setFilter] = useState<"open" | "resolved" | "all">("open");
  const [reporting, setReporting] = useState(false);
  const open = state.incidents.filter(i => i.state !== "resolved");
  const shown = state.incidents.filter(i => filter === "all" || (filter === "resolved") === (i.state === "resolved"));
  const current = state.incidents.find(i => i.id === id) ?? (id ? undefined : shown[0]);
  const proposals = open.filter(i => i.proposal && ["draft", "in-review"].includes(i.proposal.state));
  return <>
    <Head title="Erros e aprendizado" sub="Transforme falhas em melhorias com revisão e teste de regressão."><button className="primary" onClick={() => setReporting(true)}>+ Registrar erro</button></Head>
    <div className="grid stats three"><Stat label="Erros abertos" value={open.length} tone={open.length ? "bad" : "idle"} note={`${plural(open.filter(i => i.severity === "critical").length, "crítico", "críticos")} · ${open.filter(i => i.state === "triage").length} em triagem`} />
      <Stat label="Propostas de regra" value={proposals.length} tone="warn" note={plural(proposals.filter(i => i.proposal!.state === "in-review").length, "aguarda revisão humana", "aguardam revisão humana")} />
      <Stat label="Regressões pendentes" value={proposals.filter(i => i.regression?.result === "not-run").length} tone="info" note="Teste ainda não executado" /></div>
    <div className="grid side-main">
      <Card title="Fila de triagem"><Select label="Filtrar" value={filter} onChange={setFilter} options={[["open", "Abertos"], ["resolved", "Resolvidos"], ["all", "Todos"]]} />
        <nav className="picker" aria-label="Erros">{shown.map(i => <button key={i.id} aria-current={i.id === current?.id} onClick={() => go(`erros/${i.id}`)}><small className="t-info">{i.id}</small><b>{i.title}</b><small>{projectName(state.projects, i.projectId)}{i.runId ? ` · ${i.runId}` : ""}</small><StateBadge of={i.severity} map={SEVERITY} /></button>)}</nav>
        {!shown.length && <Empty title="Nenhum erro nesta fila" />}</Card>
      {current ? <IncidentCard key={`${current.id}@${current.updatedAt}`} incident={current} /> : <Card><Empty title={id ? "Erro não encontrado" : "Nada para triar"}>As falhas das execuções aparecem aqui sozinhas.</Empty></Card>}
    </div>
    {reporting && <ReportDialog onClose={() => setReporting(false)} />}
  </>;
}
function ReportDialog({ onClose }: { onClose: () => void }) {
  const { state, act, busy, go } = useApp();
  const [title, setTitle] = useState("");
  const [detail, setDetail] = useState("");
  const [projectId, setProject] = useState("");
  const [severity, setSeverity] = useState<Severity>("medium");
  return <Dialog title="Registrar erro" onClose={onClose}><form className="stack" onSubmit={e => { e.preventDefault(); let saved: Incident; void act(async () => { saved = await api<Incident>("incidents", { title, detail, projectId, severity }); }, "Erro registrado.").then(ok => { if (ok) { onClose(); go(`erros/${saved.id}`); } }); }}>
    <Input label="Título" value={title} onChange={setTitle} max={160} /><Area label="O que aconteceu" value={detail} onChange={setDetail} />
    <div className="form2"><Select label="Projeto" value={projectId} onChange={setProject} options={[["", "Sem projeto"], ...state.projects.map(p => [p.id, p.name] as const)]} /><Select label="Gravidade" value={severity} onChange={setSeverity} options={severities} /></div>
    <footer className="row end"><button type="button" className="ghost" onClick={onClose}>Voltar</button><button className="primary" disabled={busy || !title.trim() || !detail.trim()}>Registrar</button></footer></form></Dialog>;
}
function IncidentCard({ incident: i }: { incident: Incident }) {
  const { act, busy, go, setDirty } = useApp();
  const [hypothesis, setHypothesis] = useState(i.hypothesis);
  const [severity, setSeverity] = useState<Severity>(i.severity);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(i.proposal?.name ?? "");
  const [rule, setRule] = useState(i.proposal?.rule ?? "");
  const [plan, setPlan] = useState(i.regression?.plan ?? "");
  const [dialog, setDialog] = useState<"approve" | "reject" | "resolve" | "reopen" | "passed" | "failed" | null>(null);
  const dirty = hypothesis !== i.hypothesis || severity !== i.severity || editing;
  useEffect(() => { setDirty(dirty); return () => setDirty(false); }, [dirty]);
  const send = (body: unknown, done: string) => act(() => api(`incidents/${i.id}`, body), done);
  const closed = i.state === "resolved";
  const dialogs = {
    approve: ["Aprovar a proposta?", "Aprovar registra a decisão. O Primorion não ativa a regra sozinho.", "Motivo", "Aprovar"], reject: ["Rejeitar a proposta?", "Ela continua no histórico.", "Motivo", "Rejeitar"],
    resolve: ["Resolver este erro?", "Informe a evidência de que não acontece mais.", "Como foi resolvido", "Resolver"], reopen: ["Reabrir este erro?", "Ele volta para a fila.", "Motivo", "Reabrir"],
    passed: ["Registrar teste aprovado?", "O Primorion não executou este teste. Você responde pela evidência.", "Evidência", "Registrar"], failed: ["Registrar teste reprovado?", "A proposta volta para rascunho.", "Evidência", "Registrar"],
  } as const;
  return <Card title={`${i.id} · ${i.title}`} action={closed ? <Badge tone="ok">Resolvido</Badge> : <StateBadge of={i.severity} map={SEVERITY} />}>
    <p className="muted">{i.occurrences} {i.occurrences === 1 ? "ocorrência" : "ocorrências"} · atualizado em {dateTime(i.updatedAt)}{i.runId && <> · <button className="link" onClick={() => go(`execucoes/${i.runId}`)}>{i.runId}</button></>}</p>
    <p className="pre">{i.detail}</p>{closed && <p className="notice info"><b>Resolução:</b> {i.resolution}</p>}
    {!closed && <><Area label="Hipótese da causa (ainda não é fato)" value={hypothesis} onChange={setHypothesis} rows={2} /><div className="row bottom"><Select label="Gravidade" value={severity} onChange={setSeverity} options={severities} /><button className="secondary" disabled={busy || (hypothesis === i.hypothesis && severity === i.severity)} onClick={() => void send({ action: "triage", hypothesis, severity }, "Triagem salva.")}>Salvar triagem</button></div></>}
    <hr /><div className="card-head"><h3>Regra proposta</h3>{i.proposal && <StateBadge of={i.proposal.state} map={PROPOSAL} />}</div>
    {editing ? <form className="stack" onSubmit={e => { e.preventDefault(); void send({ action: "propose", name, rule, plan }, "Proposta salva."); }}><Input label="Nome" value={name} onChange={setName} max={120} /><Area label="Regra" value={rule} onChange={setRule} /><Area label="Teste de regressão: como provar" value={plan} onChange={setPlan} />
      <footer className="row end"><button type="button" className="ghost" onClick={() => setEditing(false)}>Voltar</button><button className="primary" disabled={busy || ![name, rule, plan].every(v => v.trim())}>Salvar proposta</button></footer></form>
      : i.proposal && i.regression ? <><div className="panel"><b className="t-info">{i.proposal.name}</b><p className="pre">{i.proposal.rule}</p>{i.proposal.reason && <small>Decisão: {i.proposal.reason}</small>}</div>
        <h3>Teste de regressão</h3><p className="pre">{i.regression.plan}</p><p className="row"><StateBadge of={i.regression.result} map={REGRESSION} />{i.regression.evidence && <small>{i.regression.evidence}</small>}</p></>
      : <p className="muted">Nenhuma regra proposta.</p>}
    {!editing && <footer className="row end bar">{closed ? <button className="secondary" onClick={() => setDialog("reopen")}>Reabrir</button> : <>
      <button className="ghost" onClick={() => setDialog("resolve")}>Resolver erro</button>{i.proposal?.state !== "approved" && <button className="secondary" onClick={() => setEditing(true)}>{i.proposal ? "Editar proposta" : "Propor regra"}</button>}
      {i.proposal && i.proposal.state !== "approved" && <><button className="secondary" onClick={() => setDialog("failed")}>Teste falhou</button><button className="secondary" onClick={() => setDialog("passed")}>Teste passou</button></>}
      {i.proposal?.state === "draft" && <button className="primary" disabled={busy} onClick={() => void send({ action: "submit" }, "Enviada à revisão.")}>Enviar à revisão</button>}
      {i.proposal?.state === "in-review" && <><button className="danger" onClick={() => setDialog("reject")}>Rejeitar</button><button className="primary" disabled={i.regression?.result !== "passed"} title={i.regression?.result !== "passed" ? "Falta um teste de regressão aprovado" : undefined} onClick={() => setDialog("approve")}>Aprovar</button></>}</>}</footer>}
    <details><summary>Histórico ({i.log.length})</summary><ul className="log">{i.log.map((l, n) => <li key={n}><time>{dateTime(l.at)}</time><b>{l.runId ?? "—"}</b><span>{l.message}</span></li>)}</ul></details>
    {dialog && <ReasonDialog title={dialogs[dialog][0]} body={dialogs[dialog][1]} label={dialogs[dialog][2]} confirm={dialogs[dialog][3]} danger={dialog === "reject"} onClose={() => setDialog(null)}
      onConfirm={reason => send(dialog === "passed" || dialog === "failed" ? { action: "regression", result: dialog, evidence: reason } : { action: dialog, reason }, "Registrado.")} />}
  </Card>;
}

export const GROUPS = [
  ["essential", "O Primorion precisa destas", "Sem elas ele não abre ou não guarda o trabalho."],
  ["agent", "IAs que fazem o trabalho", "Uma já basta. Com mais de uma, uma escreve e outra confere."],
  ["local", "IA no seu próprio computador", "Para quem não tem conta em uma IA ou não quer enviar o código para fora. O Primorion ainda não trabalha com o Ollama: por enquanto, isto mostra o que caberia aqui."],
  ["recommended", "Para rodar com segurança", "Criam um ambiente descartável, separado do seu computador. O Primorion ainda não usa nenhuma: a ligação com o Docker vem em uma próxima versão."],
  ["helpful", "Ajudam no dia a dia", "O Primorion funciona sem elas. São programas à parte, que facilitam a sua vida."],
  ["project", "Só se o seu projeto usar", "Cada projeto pede as suas. Pode ignorar as que você não usa."],
] as const;
export const versionOf = (command: string, version: string | null) => version ? `Versão ${version}` : command === "WindowsSandbox" ? "Ativado" : command === "playwright" ? "Navegadores de teste" : command === "dotnet" ? "Sem o SDK, ou não respondeu" : "Não deu para ler a versão";

/** What is checked before an AI may work, said before it starts. */
export function ActivateDialog({ tool, platform, onClose, onStart }: { tool: Verifiable; platform: string; onClose: () => void; onStart: () => void }) {
  const { state, busy } = useApp(), subject = RELEASE.find(([key]) => key === tool)![1];
  return <Dialog title={`Ativar o ${subject}`} onClose={onClose}><div className="stack">
      <p><b>Antes de deixar o {subject} chegar perto dos seus projetos, o Primorion confere se consegue controlá-lo.</b> É feito uma vez neste computador, em uma pasta vazia: nenhum projeto seu é usado.</p>
      <p>O que vai acontecer:</p>
      <ol><li>Ver se ele está instalado{tool === "opencode" ? "" : " e com a sua conta conectada"}.</li><li>Tentar ler e escrever fora da pasta permitida. Isso tem que ser bloqueado.</li><li>Interromper no meio do trabalho e ver se ele para mesmo.</li><li>Pedir uma tarefa pequena, para ver se ele responde.</li></ol>
      <p>Leva alguns minutos e usa um pouco da cota. Você pode sair desta tela. Se passar, você escolhe onde ele pode ser usado. Se não passar, ele fica bloqueado, e as outras IAs continuam iguais.</p>
      {tool === "gemini" && <p className="notice warn">O Google permite que outro programa use o Antigravity CLI, e o Primorion segue essas regras. Mesmo assim, há relatos recentes de contas suspensas sem explicação. Segundo os termos, a suspensão vale para o Antigravity e não para o resto da sua conta do Google.</p>}
      {tool === "opencode" && <p className="notice info">O Primorion usa os modelos gratuitos do opencode, sem conta. O padrão é o DeepSeek V4.1 Flash: segundo o opencode, ele não guarda o que recebe nem treina com isso. Outros gratuitos podem guardar e usar: confira em <a href="https://opencode.ai/docs/zen" target="_blank" rel="noreferrer">opencode.ai/docs/zen</a> antes de trocar.</p>}
      {tool !== "claude" && platform.startsWith("win32") && <p className="notice info">No Windows, o Primorion usa o {subject} instalado dentro do Ubuntu (WSL), porque lá dá para impedir que ele leia o resto do computador. O Ubuntu abre sozinho para isso.</p>}
      <footer className="row end"><button className="ghost" onClick={onClose}>Voltar</button><button className="primary" disabled={busy || !!state.settings.paused} onClick={onStart}>Ativar</button></footer></div></Dialog>;
}
/** What can be released: the key of its test, its name and the name the settings use. */
export const RELEASE = [["claude", AI_NAME["claude-code"], "claude-code"], ["codex", AI_NAME.codex, "codex"], ["gemini", AI_NAME.gemini, "gemini"], ["opencode", AI_NAME.opencode, "opencode"]] as const;
export type Verifiable = (typeof RELEASE)[number][0];
export function Command({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return <span className="command"><code>{text}</code><button type="button" className="link" onClick={() => void navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }, () => {})}>{copied ? "Copiado" : "Copiar"}</button></span>;
}

const HELP: readonly (readonly [string, string])[] = [
  ["Como envio um tema, agente, skill ou fluxo para outra pessoa?", "Em Loja, Meus itens, clique em “Exportar”. O arquivo leva tudo de que o item precisa e deixa de fora senhas, contas e o nome do seu usuário. Quem recebe abre com dois cliques, ou solta o arquivo na janela do Primorion."],
  ["É seguro instalar um arquivo que me mandaram?", "Nada roda só por ser instalado, e um agente que vem de fora chega sem acesso à internet. Mas a IA segue as instruções dele: leia o texto inteiro no instalador e só aceite de quem você confia."],
  ["Como começo?", "Em Projetos, clique em “+ Novo projeto” e escolha a pasta. Confira a equipe, clique em “Executar projeto” e escolha onde ela deve parar."],
  ["O Primorion altera meus arquivos?", "A simulação não altera nada. Na execução real, os agentes trabalham em uma cópia separada. Seus arquivos só mudam quando você traz o resultado aprovado."],
  ["Como aproveito o resultado?", "Confira as alterações e aprove. Em uma pasta sem Git, clique em “Aplicar na pasta” na execução. Em um repositório, rode git merge com o nome da branch que aparece nela."],
  ["Não concordei com um trecho. E agora?", "Abra a execução em “O que mudou”. Clique no número da linha para comentar e depois em “Enviar comentários”: a IA corrige ou explica por que não recomenda. Se preferir mudar você mesmo, clique em “Editar” e salve. Nos dois casos, os testes e a revisão são refeitos. Isso vale enquanto a execução estiver aberta."],
  ["A execução parou com perguntas. O que faço?", "Escolha uma opção ou escreva a sua resposta em cada pergunta e clique em “Responder e continuar”. Se tanto faz, use “Decida você”. Para tirar uma dúvida antes, escreva em “Conversa”: a IA lê o projeto e responde, sem mudar nada."],
  ["O que são as verificações?", "São os comandos que provam o resultado, como dotnet test. Elas rodam código escrito pelo agente no seu computador, por isso pedem sua autorização a cada versão."],
  ["Quais IAs posso usar?", "Todas as que o Primorion conhece e você tiver, uma ou várias. Em Diagnóstico, clique em “Ativar” ao lado de cada uma. O Primorion confere uma vez se consegue controlá-la: se ela não lê nem escreve fora da pasta permitida e se para quando você manda. Depois, em Configurações, escolha onde ela pode ser usada: só na conversa, ou também nos projetos."],
  ["Posso deixar rodar até o fim?", "Sim. Escolha “Só no fim” ao criar ou durante a execução. O Primorion confere a escolha entre as etapas, então você pode mudar de ideia no meio. No fim, ele espera você aprovar o resultado. Aplicar o resultado no projeto continua sendo um clique seu."],
  ["Como peço só documentação, ou também o código?", "Ao criar a execução, em “O que entregar”. Para código, o Primorion precisa saber como testar: ele olha a pasta e sugere os comandos. Depois de uma execução só de documentos, clique em “Iniciar desenvolvimento” nela."],
  ["Onde coloco senhas e chaves do meu projeto?", "No arquivo .env da pasta do projeto, que só você preenche. As IAs não recebem esse arquivo. Elas criam o .env.example, só com os nomes e a explicação de cada configuração. Copie-o para .env e preencha. Se uma credencial aparecer no resultado, os testes reprovam."],
  ["Como retomo uma execução?", "Abra a execução bloqueada e leia o motivo. Se o efeito for incerto, reconcilie primeiro. Depois escolha o ponto e registre o que mudou."],
  ["Como paro tudo de uma vez?", "Clique em “Parar os agentes”, no topo de qualquer tela. As IAs e os testes param na hora, a etapa incompleta é desfeita e nada novo começa. Para continuar, clique em “Voltar a trabalhar” e retome as execuções."],
  ["O que é um efeito incerto?", "É quando uma etapa terminou sem prova do que alterou. O Primorion para e pede que você confira, para não aplicar a mesma mudança duas vezes."],
  ["Quem revisa o que o agente escreveu?", "Quem escreveu não deve aprovar. Na simulação, o revisor é sempre outra IA. Na execução real, a revisão vai primeiro para a IA que não escreveu. Se só houver uma, ela mesma revisa, em outra conversa, e a execução avisa. Você pode desligar a revisão em Fluxos."],
  ["O que acontece se eu editar um agente durante uma execução?", "Nada muda nela. Cada execução guarda as versões de agentes, skills e fluxo com que começou."],
  ["Como reviso uma regra proposta?", "Em Erros & aprendizado, registre o teste de regressão com evidência, envie à revisão e decida. Aprovar não ativa a regra."],
  ["Se eu desinstalar ou formatar, perco as configurações?", "Se apagar a pasta do Primorion ou formatar o computador, sim. Antes, crie um backup em Configurações e guarde o arquivo em outro lugar. Depois é só restaurar."],
  ["Onde ficam os dados?", "Em uma pasta sua, separada do programa: %LOCALAPPDATA%\\AgentHarness\\dados no Windows. Atualizar ou desinstalar o Primorion não mexe nela."],
];
const WHERE = [
  ["Escolher as IAs, as cores e fazer backup", "Vale para o Primorion inteiro.", "configuracoes", "Configurações"],
  ["Componentes do fluxo: testes, revisão, correção e aprovação", "Ligue, desligue ou troque quem faz cada um.", "workflows", "Fluxos"],
  ["Qual IA cada agente usa, modelo e permissões", "Também as instruções de cada papel.", "agentes", "Agentes"],
  ["Pastas, equipe e testes de um projeto", "Abra o projeto e clique em Configurar.", "projetos", "Projetos"],
  ["Servidores MCP", "Veja os que já existem neste computador e cadastre outros.", "mcps", "MCPs"],
  ["As IAs neste computador", "Teste a conta, libere e veja se há versão nova.", "diagnostico", "Diagnóstico"],
] as const;
const WORDS = [
  ["Projeto", "Uma pasta do seu computador que o Primorion conhece."], ["Módulo", "Uma parte do projeto, como o cadastro ou o financeiro, com o lugar do código definido."],
  ["Execução", "Um pedido de trabalho do começo ao fim: planejar, escrever, testar e revisar."], ["Fluxo", "A ordem do trabalho: componentes ligados uns aos outros."], ["Componente", "Uma parte do fluxo, como planejar, programar ou testar. Quando a execução passa por ele, é a etapa do momento."],
  ["Agente", "Um papel no trabalho, feito por uma IA."], ["Skill", "Instruções prontas que um agente segue."], ["MCP", "Uma ferramenta externa que uma IA pode usar, como o GitHub."],
  ["Checkpoint", "O ponto salvo ao fim de cada etapa. Se algo parar, a execução continua dali."], ["Simulação", "Mostra o caminho das etapas sem chamar nenhuma IA e sem mudar arquivos."],
  ["Token", "O pedaço de texto que as IAs usam para medir o trabalho. É o que gasta a sua cota."],
] as const;
const FIXED = [
  ["Um checkpoint a cada etapa", "Se algo parar, a execução retoma do último ponto salvo."],
  ["Toda decisão fica registrada", "Com horário e motivo. As automáticas aparecem separadas das suas."],
  ["Credenciais ficam ocultas nos registros", "Vale para os formatos conhecidos de senha e token."],
  ["Seus arquivos só mudam quando você aplica", "Os agentes trabalham em uma cópia. O Primorion nunca faz merge nem push."],
] as const;
const LOOK = [["avisar", "Correções entram sozinhas; versões com novidades perguntam antes"], ["baixar", "O mesmo, e as versões com novidades já ficam baixadas"], ["manual", "Só procurar quando eu clicar"]] as const;
/** Only what already came: nobody tells the total. */
export const arrived = (bytes?: number) => bytes ? `${(bytes / 1e6).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB recebidos. ` : "";
function Updates() {
  const { state, act, busy } = useApp();
  const update = state.update;
  if (!update) return null;
  const { latest } = update, asking = update.state === "checking", bringing = update.state === "downloading";
  const send = (action: "check" | "download" | "install") => void act(() => api("updates", { action }));
  const said = {
    unknown: null, checking: null, none: <><b>Ainda não há versões publicadas.</b></>, current: <><b>O Primorion está atualizado.</b> A sua versão é a mais nova.</>,
    newer: <><b>A versão {latest} está disponível.</b> Você usa a {update.installed}. {state.program ? "Clique em Atualizar: o Primorion baixa e avisa quando estiver pronta para instalar." : "Aqui o Primorion roda pela pasta do código. Atualize com git pull e npm run preparar."}</>,
    downloading: <><b>Baixando a versão {latest}…</b> {arrived(update.received)}Pode continuar usando o Primorion.</>,
    ready: <><b>A versão {latest} já foi baixada.</b> Você ainda usa a {update.installed}. {update.small || update.later ? "Ela entra sozinha quando você desligar o Primorion. Se quiser agora, ele instala e reinicia." : "Falta instalar. O Primorion instala, reinicia e volta sozinho. Seus projetos e configurações continuam."}</>,
    failed: <><b>Não deu certo.</b> {update.reason}</>,
  }[update.state];
  return <Fold id="conf-atualizacao" title="Atualização" note="Uma correção pequena entra quando você desliga o Primorion. Uma versão com novidades só entra se você quiser.">
    <div className="line"><div className="row"><b>Versão {update.installed}</b>{update.installed.startsWith("0.") && <span title="O Primorion ainda está em construção. A 1.0 será a primeira versão estável."><Badge>Beta</Badge></span>}<a className="link" href="#/novidades">Ver as novidades</a>{update.checkedAt && <small className="muted">Verificado às {clockTime(update.checkedAt)}</small>}</div>
      {/* Once a version was found, the button is the next step. Looking again is only for whoever wants to. */}
      <span className="row">{state.program && update.state === "newer" && <button className="link" disabled={busy} onClick={() => send("check")}>Procurar de novo</button>}
        {state.program && update.state === "newer" ? <button className="primary" disabled={busy} onClick={() => send("download")}>Atualizar para a {latest}</button>
          : state.program && update.state === "ready" ? <button className="primary" disabled={busy} onClick={() => send("install")}>Instalar e reiniciar</button>
          : <button className="secondary" disabled={busy || asking || bringing} onClick={() => send("check")}>{asking ? "Verificando…" : bringing ? "Baixando…" : "Verificar atualizações"}</button>}</span></div>
    {said && <div className={`notice row ${update.state === "failed" ? "warn" : ""}`} role="status"><span className="grow">{said}{bringing && <Progress label={`Baixando a versão ${latest}`} />}</span></div>}
    {update.state === "ready" && update.notes && <details><summary>O que muda na {latest}</summary><div className="doc-body"><Markdown text={update.notes} /></div></details>}
    {state.program && <Select label="Procurar versões novas" value={(state.settings.updates ?? "avisar") as "avisar"} onChange={updates => void act(() => api("settings", { updates }), "Escolha salva.")} options={LOOK as unknown as [["avisar", string]]} />}</Fold>;
}
export function Settings() {
  const { state, act, busy, setDirty, go } = useApp();
  const saved = state.settings;
  const [folder, setFolder] = useState(saved.projectsRoot ?? "");
  const [picking, setPicking] = useState(false);
  const [restoring, setRestoring] = useState<unknown>(null);
  const [restored, setRestored] = useState<Readonly<{ added: number; updated: number; skipped: readonly string[] }> | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const dirty = folder !== (saved.projectsRoot ?? "");
  useEffect(() => { setDirty(dirty); return () => setDirty(false); }, [dirty]);
  const off = (state.settings.off ?? "").split(",").filter(Boolean);
  const approved = state.real.ais.filter(a => a.approved).map(a => a.id);
  const working = state.runs.some(r => isLive(r) && r.mode === "real");
  // Every choice holds at once; only the typed path waits for its own button.
  const choose = (patch: Record<string, string>, done: string) => void act(() => api("settings", patch), done);
  const keepFolder = (projectsRoot: string) => { setPicking(false); void act(async () => setFolder((await api<Record<string, string>>("settings", { projectsRoot })).projectsRoot ?? ""), "Pasta salva."); };
  const download = () => act(async () => {
    const file = await api<object>("backup"), link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: "application/json" }));
    link.download = `agent-harness-backup-${new Date().toLocaleDateString("sv")}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  }, "Backup criado.");
  return <>
    <Head title="Configurações" sub="As suas escolhas para o Primorion inteiro. O que você escolhe aqui vale na hora." />
    <Updates />
    {(state.program || inWindow()) && <Fold id="conf-programa" title="Programa" note="Como o Primorion abre neste computador.">
      <Select label="Abrir o Primorion em" value={(saved.opening ?? "window") as "window"} onChange={opening => choose({ opening }, "Escolha salva. Vale a partir da próxima vez que você abrir.")} options={[["window", "Janela própria"], ["browser" as "window", "Navegador padrão"]]} />
      <p className="muted">Vale para o atalho e para o clique no ícone perto do relógio. Com o botão direito nesse ícone, você também pode abrir no navegador só uma vez.</p>
      {inWindow() && <Select label="Barra de cima da janela" value={(saved.titleBar ?? "primorion") as "primorion"} onChange={titleBar => choose({ titleBar }, "Barra trocada.")} options={[["primorion", "Do Primorion, com busca"], ["windows" as "primorion", "Do Windows"]]} />}</Fold>}
    <Fold id="conf-ias" title="IAs que o Primorion pode usar" note="Use quantas tiver. Ative cada uma e escolha onde ela pode ser usada.">
      <ul className="plain switches">{AIS.map(({ id, name, company }) => {
        const ai = state.real.ais.find(a => a.id === id) ?? { ready: false, reason: "Reinicie o Primorion." }, isOff = off.includes(id), use = isOff ? "off" : approved.includes(id) ? "projects" : "talk";
        // One control at a time. An AI that is off was not necessarily activated, so its reason says only that it is off.
        const inactive = !ai.ready && !isOff && /npm run/.test(ai.reason);
        return <li key={id}><div className="grow"><b>{name}</b><small>Da {company}. {ai.ready ? "Ativada e pronta." : isOff ? "Desligada por você." : inactive ? "Ainda não ativada. O Primorion confere uma vez se consegue controlá-la." : ai.reason}</small></div>
          {inactive ? <button className="secondary" onClick={() => go(`diagnostico/liberar-${id}`)}>Ativar</button>
            : !ai.ready && !isOff ? <button className="link" onClick={() => go("diagnostico")}>Ver o que falta</button>
            : <select aria-label={`Onde usar ${name}`} value={use} disabled={busy} onChange={e => { const next = e.target.value as "off"; void act(() => api("preferences", { ai: id, use: next }), { off: `${name}: desligada.`, talk: `${name}: só na conversa.`, projects: `${name}: na conversa e nos projetos.` }[next as "off"]); }}>
                <option value="off">Desligada</option><option value="talk">Só conversa</option><option value="projects">Conversa e projetos</option></select>}</li>; })}</ul>
      {off.length === AIS.length ? <p className="notice warn">Com todas desligadas, só dá para simular.</p> : !approved.some(id => !off.includes(id)) && <p className="notice warn">Nenhuma IA ligada pode trabalhar nos projetos. Só dá para conversar e simular.</p>}<p className="muted">Desligar não desinstala nada: o Primorion só deixa de chamar aquela IA, a partir da próxima etapa.</p>{working && <p className="muted">Há uma execução em aberto. Ela segue a mesma escolha.</p>}</Fold>
    <Fold id="conf-execucoes" title="Execuções novas" note="Com que escolha uma execução começa. Em cada uma dá para trocar, mesmo com ela andando.">
      <PacePicker value={(saved.pace ?? "decisao") as "decisao"} onChange={pace => choose({ pace }, "Escolha salva.")} />
      <div className="with-action"><Input label="Pasta onde ficam os seus projetos" hint="Ao cadastrar um projeto, a escolha de pasta começa daqui." value={folder} onChange={setFolder} max={500} placeholder="C:\Repos" /><span className="row">{dirty && <button className="primary" disabled={busy} onClick={() => keepFolder(folder)}>Salvar pasta</button>}<button className="secondary" onClick={() => setPicking(true)}>Procurar</button></span></div></Fold>
    <Fold id="conf-aparencia" title="Claro, escuro e espaço" note="Só muda como as telas aparecem para você.">
      <div className="form2"><Select label="Claro ou escuro" value={saved.theme as "light"} onChange={theme => choose({ theme }, "Escolha salva.")} options={[["system" as "light", "Igual ao do computador"], ["light", "Claro"], ["dark" as "light", "Escuro"]]} /><Select label="Espaço entre as coisas" value={saved.density as "comfortable"} onChange={density => choose({ density }, "Espaço trocado.")} options={[["comfortable", "Confortável, com mais respiro"], ["compact" as "comfortable", "Compacto, cabe mais na tela"]]} /></div></Fold>
    <ColourSettings /><SeasonSettings /><MotionSettings />
    <Fold id="conf-backup" title="Backup" note="Um arquivo pequeno com as suas configurações, agentes, skills, MCPs, fluxos e a lista de projetos.">
      <p className="muted">Não leva as execuções nem os arquivos dos projetos. Chaves em formatos conhecidos são retiradas, mas uma senha comum escrita em uma descrição ou skill iria junto. Os caminhos das suas pastas vão junto: guarde o arquivo em um lugar seu.</p>
      <div className="row"><button className="primary" disabled={busy} onClick={() => void download()}>Criar backup</button><button className="secondary" disabled={busy || dirty} onClick={() => picker.current?.click()}>Restaurar de um arquivo</button>
        <input ref={picker} type="file" accept="application/json,.json" hidden aria-label="Arquivo de backup" onChange={e => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void act(async () => { let read: unknown; try { read = JSON.parse(await file.text()); } catch { throw new Error("Não consegui ler este arquivo. Escolha um backup criado pelo Primorion."); } setRestored(null); setRestoring(read); }); }} /></div>
      {restored && <div className="notice info"><p><b>Backup restaurado.</b> {restored.added} {restored.added === 1 ? "item novo" : "itens novos"} e {restored.updated} {restored.updated === 1 ? "atualizado" : "atualizados"}. {restored.added > 0 && "Em projetos restaurados, permita os agentes de novo antes de executar."}</p>{!!restored.skipped.length && <><p>Ficou de fora:</p><ul>{restored.skipped.map(s => <li key={s}>{s}</li>)}</ul></>}</div>}</Fold>
    {picking && <FolderPicker start={folder} onClose={() => setPicking(false)} onPick={keepFolder} />}
    {restoring !== null && <Dialog title="Restaurar este backup?" onClose={() => setRestoring(null)}><div className="stack"><p>O que falta aqui será acrescentado. O que for diferente ganha uma versão nova, e a atual continua no histórico. As configurações desta tela serão trocadas. Nada é apagado.</p>
      <footer className="row end"><button className="ghost" onClick={() => setRestoring(null)}>Voltar</button><button className="primary" disabled={busy} onClick={() => { const file = restoring; setRestoring(null); void act(async () => { setRestored(await api("backup", file)); setFolder((await api<{ settings: Record<string, string> }>("state")).settings.projectsRoot ?? ""); }); }}>Restaurar</button></footer></div></Dialog>}
  </>;
}

export function Help() {
  const { go } = useApp();
  const [query, setQuery] = useState("");
  const shown = HELP.filter(h => h.join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  return <><Head title="Ajuda" sub="Perguntas comuns, onde fica cada coisa e o que o Primorion sempre protege." />
    <Fold id="ajuda-perguntas" title="Perguntas" note="Clique em uma para ver a resposta."><Input label="Buscar" value={query} onChange={setQuery} placeholder="retomar, testes, backup…" /><div>{shown.map(([q, a]) => <details key={q} className="faq"><summary>{q}</summary><p>{a}</p></details>)}</div>{!shown.length && <Empty title="Nada encontrado" />}</Fold>
    <Fold id="ajuda-onde" title="Onde eu mudo cada coisa" note="Cada ajuste mora em uma tela."><ul className="plain where">{WHERE.map(([label, text, path, action]) => <li key={label}><div><b>{label}</b><small>{text}</small></div><button className="link" onClick={() => go(path)}>{action}</button></li>)}</ul></Fold>
    <Fold id="ajuda-palavras" title="O que significa cada palavra" note="Os termos que aparecem nas telas."><dl className="words">{WORDS.map(([word, text]) => <div key={word}><dt>{word}</dt><dd>{text}</dd></div>)}</dl></Fold>
    <Fold id="ajuda-protecoes" title="O que o Primorion sempre protege" note="Não tem configuração: funciona assim para todo mundo."><ul className="plain">{FIXED.map(([label, text]) => <li key={label}><i className="dot ok" /><div><b>{label}</b><small>{text}</small></div></li>)}</ul></Fold></>;
}
