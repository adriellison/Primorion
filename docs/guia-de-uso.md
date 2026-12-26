# Guia de uso

Do primeiro projeto até o resultado na sua pasta.

## 1. Cadastrar um projeto

Em **Projetos**, escolha a pasta. O Primorion só lê a pasta: lê `README.md`, `AGENTS.md` e `CLAUDE.md` para entender o projeto. Pode ser uma pasta comum ou um repositório Git.

Se o front, o back e o banco ficam em pastas separadas, use **Configurar > Vincular outra pasta** para juntar tudo no mesmo projeto.

## 2. Ativar uma IA

Em **Diagnóstico**, clique em **Ativar** ao lado da IA. O Primorion confere, em uma pasta vazia, se consegue controlar aquela IA neste computador. Isso é feito uma vez e termina com uma pergunta curta, que usa um pouco da sua cota.

| IA | Onde precisa estar instalada no Windows |
| --- | --- |
| Claude Code | No próprio Windows |
| Codex, Gemini e opencode | No Ubuntu do WSL, onde dá para impedir que leiam o resto do computador |

Falta instalar alguma coisa? A linha dela tem um botão. O Primorion mostra os comandos oficiais, abre a janela do terminal e confere no fim. Senhas e contas são digitadas só naquela janela.

Não sabe qual escolher? Na primeira abertura, diga qual conta você já tem, e ele recomenda uma.

## 3. Pedir algo

No **Início**, escreva o que você quer, em português. Depois escolha:

- **O que entregar:** só documentação, documentação e código, ou só código.
- **Onde parar:** a cada etapa, só quando precisar de você, ou só no fim. Dá para mudar durante a execução.
- **Real ou simulação:** a simulação mostra o caminho todo sem acionar nenhuma IA.

## 4. Acompanhar e decidir

![Tela de uma execução](imagens/execucao.webp)

A execução mostra as etapas, a decisão que espera você e a conversa. Em **O que mudou**, veja cada arquivo antes e depois. Não gostou de um trecho? Comente nele: a IA corrige ou explica o motivo.

Aprovar não mexe na sua pasta. O resultado entra quando você traz:

- **Pasta comum:** clique em **Aplicar na pasta**. Se algum arquivo mudou nesse meio-tempo, nada é gravado.
- **Repositório Git:** o resultado fica em uma branch `harness/r-…`. A tela mostra o comando para juntar.

## 5. Montar do seu jeito

![Tela Fluxos](imagens/fluxos.webp)

- **Fluxos:** os componentes do trabalho, quem faz cada um e para onde vai se der errado.
- **Agentes:** os papéis da equipe, como engenharia, qualidade e revisão, e a IA que cada um usa.
- **Skills:** textos com o jeito certo de fazer algo, que os agentes seguem.
- **Loja:** fluxos, agentes, skills e temas prontos, grátis. Você lê tudo antes de instalar, e desinstala ali mesmo.
- **Exportar:** em Loja, Meus itens, qualquer item vira um arquivo (`.pfluxo`, `.pagente`, `.pskill` ou `.ptema`). Quem recebe abre com dois cliques.

![Tela da Loja](imagens/loja.webp)

## 6. Aparência e temas de época

![Tela Início com o tema de Natal](imagens/natal.webp)

Em **Loja > Temas > Criar tema**, você escolhe as cores e os enfeites de cada canto, animados ou parados.

Em algumas datas, o Primorion se veste para a ocasião, por cima do seu tema. Em **Configurações > Aparência**, dá para desligar, ou escolher o que aparece e o que se mexe.

## Bom saber

- As IAs não têm acesso ao terminal nem à internet do seu computador e ficam presas à cópia do projeto.
- Os **testes** do projeto não têm esse limite: eles rodam código escrito pela IA com o seu acesso. Por isso o Primorion pede autorização antes, a menos que você escolha ir até o fim.
- **MCPs** ainda é só cadastro: os agentes não usam os servidores por enquanto.
- **Conversas** livres com uma IA, fora de uma execução, ainda não existem.
