<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="marca/logo-branca.svg"><img src="marca/logo-azul.svg" width="340" alt="Primorion"></picture></p>
<p align="center">Dirija as IAs que você já tem. Nada muda no seu projeto sem você aprovar.</p>

<p align="center"><a href="https://github.com/Primorion-Org/Primorion/raw/refs/heads/baixar/Primorion_0.34.0_x64-setup.exe"><b>Baixar para Windows</b></a> · <a href="https://primorion-org.github.io/">Site</a> · <a href="docs/CHANGELOG.md">Novidades</a> · <a href="CONTRIBUTING.md">Como ajudar</a></p>

![Tela Início do Primorion](site/img/inicio.webp)

O Primorion é um programa que roda no seu computador e organiza o trabalho das IAs em etapas: planejar, programar, testar e revisar. Elas trabalham em uma cópia do projeto. Você vê o resultado, pede mudanças e decide o que vai para a sua pasta.

Funciona com **Claude Code, Codex, Gemini e opencode**. Use uma só ou várias juntas, com as contas que você já tem.

> Está em fase beta. Já dá para usar, e ainda muda bastante. Guarde uma cópia do que for importante.

## Instalar

1. Baixe o [instalador](https://github.com/Primorion-Org/Primorion/raw/refs/heads/baixar/Primorion_0.34.0_x64-setup.exe) e abra.
2. O Windows pode avisar que o programa é novo. Clique em **Mais informações** e em **Executar assim mesmo**.
3. Siga a primeira abertura. Ela pergunta qual conta de IA você já tem, recomenda uma e instala o que faltar com um botão. Dá para pular tudo e fazer depois, em **Diagnóstico**.

Você também precisa do [Git](https://git-scm.com/downloads). O Diagnóstico também instala. Testado no Windows 10.

Dá para conhecer o programa sem ligar nenhuma IA: ao criar uma execução, escolha a simulação.

## Como funciona

| | |
| --- | --- |
| **1. Você pede** | Escreve em português o que quer, e escolhe até onde a IA pode ir sozinha. |
| **2. A IA trabalha em uma cópia** | Uma escreve, outra testa e revisa. Cada passo fica guardado. |
| **3. Você decide** | Vê o que mudou, comenta nos trechos, pede ajustes e só então aplica. |

![Uma execução esperando a decisão](docs/imagens/execucao.webp)

O [guia de uso](docs/guia-de-uso.md) mostra cada tela.

## Monte do seu jeito

- **Fluxos** são o caminho do trabalho, feitos de **componentes**: planejar, programar, testar, corrigir, revisar e aprovar.
- **Agentes** fazem cada parte. Você escolhe o papel, a IA e o que cada um pode fazer.
- **Skills** são instruções prontas que um agente segue.
- **Temas** mudam as cores e os enfeites do programa, e você pode criar o seu.

Tudo isso tem opções prontas e grátis na **Loja**, dentro do programa. O que você cria também vira um arquivo, para mandar a quem quiser.

[![A Loja](docs/imagens/loja.webp)](docs/imagens/loja.webp)

## O que ele protege

- As IAs trabalham em uma cópia. Seus arquivos só mudam quando você aplica o resultado.
- O arquivo `.env` do seu projeto não é entregue a elas.
- O Primorion não lê nem guarda a senha das suas contas de IA.
- Seus dados ficam em `%LOCALAPPDATA%\AgentHarness\dados`, no seu computador. O nome da pasta vem da época em que o programa se chamava Agent Harness.
- Cada atualização é assinada. Sem a assinatura certa, ela é descartada.

A IA que você escolher recebe o que precisa ler do projeto, conforme a sua conta com aquela empresa.

## Rodar pelo código

Precisa do [Node.js](https://nodejs.org/en/download) 22.18 ou mais novo e do Git.

```
git clone https://github.com/Primorion-Org/Primorion.git
cd primorion
npm run preparar
npm start
```

Depois, abra http://127.0.0.1:4320. Para fechar, aperte `Ctrl+C`.

| Comando | O que faz |
| --- | --- |
| `npm run preparar` | Baixa as dependências e monta a tela |
| `npm start` | Abre o Primorion |
| `npm run testar` | Testa o programa por dentro |
| `npm run testar:telas` | Testa as telas em um navegador. Na primeira vez, rode antes `npx playwright install chromium` |

## Ajudar

Encontrou um problema ou tem uma ideia? [Abra uma conversa](https://github.com/Primorion-Org/Primorion/issues). Para mexer no código, comece por [CONTRIBUTING.md](CONTRIBUTING.md) e por [como funciona por dentro](docs/arquitetura.md).

O que mais ajuda agora: testar em outros computadores, criar agentes e skills para a Loja, e contar onde a tela confunde.

## O que vem por aí

- Conversas livres com cada IA, fora de uma execução.
- Agentes usando servidores MCP. Hoje dá para cadastrar, e eles ainda não são usados.
- Instalar o que falta com um clique, no Diagnóstico.
- Versões para Linux e macOS, quando houver quem ajude a testar.

## Licença

[MIT](LICENSE). As fontes Sora e Inter seguem a SIL Open Font License, em `src/ui/app/fontes`.
