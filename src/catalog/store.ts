/** What comes with the Store. Free, written by the Primorion, and nothing runs by being installed: it is text that an agent follows. */
import { slugify } from "./parts.ts";
import { FLOWS } from "./flows.ts";
import type { Agent, Skill } from "./registry.ts";
import { THEMES, type ColourTheme } from "./themes.ts";
import type { Workflow } from "../workflows/definition.ts";
import { AGENT_MODELS, SKILL_MODELS } from "./templates.ts";

/** What a person looks for, whatever the kind of the item. */
export const AREAS = { design: "Telas e uso", testes: "Testes", seguranca: "Segurança", banco: "Banco de dados", desempenho: "Desempenho", documentacao: "Documentação", publicar: "Publicação", geral: "Dia a dia", animados: "Temas animados", cores: "Só cores" } as const;
type Common = Readonly<{ id: string; area: keyof typeof AREAS; title: string; summary: string; icon: "shield" | "rocket" | "pen" | "eye" | "motion" | "check" | "data" | "speed" | "book" | "flow" | "palette" }>;
export type StoreItem = Common & (Readonly<{ kind: "agent"; body: Agent }> | Readonly<{ kind: "skill"; body: Skill; suits: readonly string[] }> | Readonly<{ kind: "workflow"; body: Workflow }> | Readonly<{ kind: "theme"; body: ColourTheme }>);

const reviewer = (name: string, role: string, skills: string[], instructions: string): Agent => ({
  name, role, skills, mcps: [], bindings: [{ provider: "claude-code", model: "" }, { provider: "codex", model: "" }], permissions: { read: "allow", write: "deny", network: "deny" }, instructions,
});
const skill = (name: string, description: string, content: string): Skill => ({ name, description, files: [{ path: "SKILL.md", content: `---\nname: ${name}\ndescription: ${description}\n---\n\n${content}\n` }] });
const model = (name: string) => AGENT_MODELS.find(([, a]) => a.name === name)![1];
const ready = (name: string) => SKILL_MODELS.find(s => s.name === name)!;

const TESTS = skill("testes-que-pegam-erro", "Escolhe e escreve testes que falham quando o programa quebra. Use ao criar uma função, corrigir uma falha ou revisar testes.", `# Testes que pegam erro

## Quando usar
Ao criar uma função, corrigir uma falha ou revisar testes de outra pessoa. Não use só para aumentar a porcentagem de cobertura.

## Antes de escrever
1. Leia os testes que já existem e use a mesma ferramenta, o mesmo lugar e o mesmo estilo.
2. Escreva em uma frase o que quebraria para quem usa. Se não souber dizer, o teste não faz falta.

## O que testar
1. O caminho comum, uma vez.
2. Os limites: vazio, zero, um, o máximo e um a mais que o máximo.
3. O que deve ser recusado: sem permissão, com dado inválido, repetido.
4. A falha de fora: arquivo que não existe, rede que cai, resposta em outro formato.
5. Em uma correção, primeiro o teste que mostra a falha. Ele precisa falhar antes do conserto e passar depois.

## Como escrever
- Um motivo para falhar por teste, com o nome dizendo o que se espera.
- Confira o resultado que a pessoa percebe, e não os passos internos.
- Nada de espera com tempo fixo, ordem entre testes, relógio real ou internet.
- Dados inventados e pequenos. Nunca dado real de cliente.
- Troque por imitação só o que é de fora do projeto. Se tudo é imitado, nada foi testado.

## No fim
Rode os testes e diga os números reais. Estrague de propósito a linha testada e veja o teste falhar: se ele continua passando, não serve. Desfaça em seguida.`);
const DOCS = skill("documentar-projeto", "Escreve e atualiza o README e os documentos de um projeto a partir do que o código faz de verdade. Use ao criar, entregar ou mudar um projeto.", `# Documentar um projeto

## Quando usar
Ao criar o README, entregar uma mudança que altera o uso ou quando a documentação ficou velha.

## Regra principal
Só escreva o que você conferiu no código ou rodou. O que não deu para conferir entra como dúvida, e não como fato.

## O que o README responde, nesta ordem
1. O que é e para quem serve, em duas frases, sem propaganda.
2. O que precisa estar instalado, com as versões.
3. Como instalar e abrir, com os comandos prontos para copiar.
4. Como testar.
5. As configurações: nome, para que serve e um exemplo inventado. Nunca um valor real.
6. Onde fica cada coisa, só as pastas que importam.
7. Problemas conhecidos e como resolver.

## Como escrever
- Frases curtas, na língua do projeto. Explique a palavra técnica na primeira vez.
- Um passo por linha, na ordem em que se faz.
- Sem travessão, sem elogio ao próprio programa e sem frase de efeito.
- Atualize o trecho que mudou. Não reescreva o que continua certo.
- Apague o que deixou de ser verdade: documento errado é pior que documento faltando.

## No fim
Siga o próprio texto do começo, como quem acabou de chegar, e diga em que passo parou, se parou.`);
const QUERIES = skill("banco-sem-susto", "Confere mudanças no banco de dados: estrutura, consultas, índices e volta. Use ao criar tabela, migração ou consulta nova.", `# Banco sem susto

## Quando usar
Ao criar ou mudar tabela, migração, índice ou consulta.

## Mudança de estrutura
1. Funciona com o banco cheio, e não só com o vazio. Coluna obrigatória nova precisa de valor para as linhas antigas.
2. A versão antiga do programa continua funcionando durante a troca. Renomear ou apagar se faz em etapas: criar, copiar, trocar e só depois remover.
3. Existe caminho de volta, ou está escrito que não existe e por quê.
4. Apagar dado pede cópia de segurança antes e uma decisão de quem é dono do projeto.

## Consultas
1. Todo valor que vem de fora entra como parâmetro, nunca colado no texto.
2. A consulta filtra pelo dono do dado: usuário, empresa ou projeto.
3. Lista tem limite e ordem definida.
4. Procure a consulta repetida dentro de laço: uma só costuma resolver.
5. O filtro mais usado tem índice, e nenhum índice novo repete outro.

## Regras do dado
O que nunca pode acontecer fica no banco também: único, obrigatório, ligação entre tabelas. Operações que dependem uma da outra ficam na mesma transação. Dinheiro não usa número com vírgula flutuante. Horário é guardado com fuso.

## No fim
Diga o que foi conferido com dados e o que foi só lido.`);

export const STORE: readonly StoreItem[] = [
  { id: "olhar-de-quem-usa", kind: "agent", area: "design", icon: "eye", title: "Olhar de quem usa", summary: "Percorre as telas como quem usa pela primeira vez e aponta o que confunde.", body: model("Olhar de quem usa") },
  { id: "seguranca", kind: "agent", area: "seguranca", icon: "shield", title: "Segurança", summary: "Procura, no código, por onde alguém entraria sem permissão.", body: model("Segurança") },
  { id: "pronto-para-publicar", kind: "agent", area: "publicar", icon: "rocket", title: "Pronto para publicar", summary: "Confere funcionamento, dados pessoais e leis antes de colocar no ar.", body: model("Pronto para publicar") },
  { id: "design", kind: "agent", area: "design", icon: "pen", title: "Design", summary: "Desenha as telas antes de a IA programar, para você aprovar.", body: model("Design") },
  { id: "cuidado-com-o-banco", kind: "agent", area: "banco", icon: "data", title: "Cuidado com o banco", summary: "Revisa tabelas, migrações e consultas antes que elas toquem nos dados.", body: reviewer("Cuidado com o banco", "Revisor de banco de dados", ["banco-sem-susto"], `Revise só o que a mudança faz com o banco de dados. Siga a skill "Banco sem susto". Se a mudança não toca em banco, diga isso e termine.

Não rode comandos em banco nenhum e não peça senha ou endereço de conexão: trabalhe lendo o código. Em cada achado, diga o arquivo e a linha, em que situação dá errado, com que quantidade de dados, e o conserto. É bloqueante o que perde dado, mostra dado de outra pessoa ou para o programa durante a troca de versão.`) },
  { id: "cacador-de-lentidao", kind: "agent", area: "desempenho", icon: "speed", title: "Caçador de lentidão", summary: "Acha o que vai ficar lento quando houver mais gente e mais dados.", body: reviewer("Caçador de lentidão", "Revisor de desempenho", [], `Procure, na mudança e no que ela chama, o que fica lento com mais dados ou mais gente.

1. Siga o caminho que a pessoa percorre e veja o que ela espera em cada passo.
2. Procure: consulta ou chamada externa dentro de laço, lista inteira na memória, trabalho repetido que poderia ser guardado, arquivo grande enviado sem necessidade, tela que redesenha tudo e espera que poderia acontecer ao mesmo tempo.
3. Para cada achado, estime com números: quantas vezes acontece com 10, 1.000 e 100.000 itens.

Não rode testes de carga e não invente medições: diga o que é conta e o que é suspeita. Não peça otimização onde a quantidade é pequena e vai continuar pequena. É bloqueante só o que trava ou derruba o programa no uso previsto. Prefira o conserto mais simples, e diga o que ele complica.`) },
  { id: "documentacao-em-dia", kind: "agent", area: "documentacao", icon: "book", title: "Documentação em dia", summary: "Compara os documentos com o código e mostra o que ficou velho.", body: reviewer("Documentação em dia", "Revisor de documentação", ["documentar-projeto"], `Compare o README e os outros documentos do projeto com o que o código faz depois desta mudança. Siga a skill "Documentar um projeto" para saber o que cada documento precisa responder.

Relate só diferenças reais: comando que não existe mais, configuração nova sem explicação, passo que falta, versão errada. Em cada uma, diga o documento, o trecho e o texto pronto para trocar. É bloqueante o que impede alguém de instalar, abrir ou usar o programa. Não peça texto novo onde o que existe já basta.`) },
  { id: "detalhes-de-uso", kind: "skill", area: "design", icon: "eye", title: "Detalhes de uso", summary: "Confere se uma tela se explica sozinha: nomes, botões, avisos e erros.", suits: ["Design", "Engenharia", "Revisão"], body: ready("detalhes-de-uso") },
  { id: "animacao-de-interface", kind: "skill", area: "design", icon: "motion", title: "Animação de interface", summary: "Quando animar, por quanto tempo e quando não animar.", suits: ["Design", "Engenharia"], body: ready("animacao-de-interface") },
  { id: "testes-que-pegam-erro", kind: "skill", area: "testes", icon: "check", title: "Testes que pegam erro", summary: "Testes que falham quando o programa quebra, e não só para aumentar a conta.", suits: ["Engenharia", "Qualidade"], body: TESTS },
  { id: "documentar-projeto", kind: "skill", area: "documentacao", icon: "book", title: "Documentar um projeto", summary: "README e documentos escritos a partir do que o código faz de verdade.", suits: ["Engenharia", "Revisão"], body: DOCS },
  { id: "banco-sem-susto", kind: "skill", area: "banco", icon: "data", title: "Banco sem susto", summary: "Mudanças no banco de dados sem perder nem expor informação.", suits: ["Engenharia", "Revisão"], body: QUERIES },
  ...([["ajuste-rapido", "geral", "speed"], ["corrigir-um-erro", "geral", "check"], ["com-seguranca", "seguranca", "shield"], ["mexer-no-banco", "banco", "data"], ["antes-de-publicar", "publicar", "rocket"]] as const).map(([id, area, icon]): StoreItem => ({ id, kind: "workflow", area, icon, title: FLOWS[id].name, summary: FLOWS[id].description, body: FLOWS[id] })),
  ...(Object.keys(THEMES) as (keyof typeof THEMES)[]).map((id): StoreItem => ({ id: `tema-${id}`, kind: "theme", area: "wear" in THEMES[id] ? "animados" : "cores", icon: "palette", title: THEMES[id].name, summary: THEMES[id].about, body: THEMES[id] })),
];
/** An item is recognised by its name, so what the operator already had, or renamed nothing in, counts as installed. */
export const installed = <T extends Readonly<{ id: string; body: Readonly<{ name: string }> }>>(item: StoreItem, has: readonly T[]) => has.find(x => slugify(x.body.name) === slugify(item.body.name));
/** What comes together: the skills of an agent and the agents of a flow. */
export const needs = (item: StoreItem): readonly StoreItem[] => item.kind === "agent" ? item.body.skills.flatMap(id => STORE.filter(s => s.kind === "skill" && s.id === id))
  : item.kind === "workflow" ? [...new Set(item.body.nodes.map(n => n.agentId))].flatMap(id => STORE.filter(s => s.kind === "agent" && s.id === id)) : [];
