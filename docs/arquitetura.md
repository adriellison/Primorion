# Como funciona por dentro

Para quem quer entender ou mexer no código.

```mermaid
flowchart LR
  T[Telas<br>src/ui/app] --> S[Servidor local<br>src/api]
  S --> R[Execuções<br>src/core/runs]
  R --> F[Fluxo<br>src/workflows]
  R --> E[Quem abre as IAs<br>src/execution]
  E --> IA[Claude Code, Codex,<br>Gemini, opencode]
  R --> G[Cópia do projeto<br>src/integrations/git]
  S --> B[(Banco local<br>src/persistence)]
  J[Janela do Windows<br>programa] --> S
```

## As peças

| Peça | O que faz |
| --- | --- |
| **Janela** (`programa`) | Programa em Tauri. Abre o servidor, mostra a tela, fica perto do relógio e instala as atualizações. |
| **Servidor** (`src/api`) | Roda em Node.js, só no endereço local `127.0.0.1`, com uma chave nova a cada abertura. Não usa framework. |
| **Telas** (`src/ui/app`) | React. A pasta `nova` é a interface atual; o resto é a antiga, que vai sair aos poucos. |
| **Fluxo** (`src/workflows`) | O desenho das etapas e as regras dele, executado com LangGraph.js. |
| **Execuções** (`src/core/runs`) | Avança as etapas, guarda cada passo, para nas decisões e retoma. |
| **IAs** (`src/execution`) | Uma pasta por IA. Cada uma é aberta com limites e encerrada com tudo o que tiver iniciado. |
| **Cópia do projeto** (`src/integrations/git`) | Cria a cópia de trabalho e leva o resultado de volta. |
| **Banco** (`src/persistence`) | Um arquivo SQLite, em `%LOCALAPPDATA%\AgentHarness\dados`. |

## Regras que o código garante

1. **A pasta da pessoa só muda com um clique dela.** As IAs trabalham em uma cópia, e mudança fora do lugar combinado é desfeita.
2. **Etapa interrompida não é repetida às cegas.** Se não há prova do que aconteceu, a execução para e pergunta.
3. **IA só trabalha depois de conferida.** Se os arquivos que a iniciam mudam, a conferência é refeita.
4. **Segredos não saem.** O `.env` e as chaves ficam fora da cópia, e valores parecidos com senhas são escondidos dos registros.
5. **Atualização só com assinatura.** O programa confere a assinatura com a chave em `programa/chave-publica.pem`.

## Escolhas

- **TypeScript direto no Node**, sem etapa de compilação no servidor. Só a tela é montada, com esbuild.
- **Poucas dependências.** Antes de trazer uma, veja se o Node ou o navegador já resolvem.
- **Nomes antigos.** O programa já se chamou Agent Harness. Alguns nomes internos continuam assim para não perder os dados de quem já usa.

## Montar o instalador

Com o [Rust](https://www.rust-lang.org/tools/install) e o Tauri 2 instalados:

```
npm run preparar
npm run montar:programa
cd programa
tauri build
```
