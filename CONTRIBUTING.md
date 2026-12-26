# Como ajudar

Toda ajuda conta: relatar um problema, melhorar um texto, sugerir um agente para a Loja ou mexer no código.

## Relatar um problema

Abra uma [issue](https://github.com/Primorion-Org/Primorion/issues) com a versão (aparece no fim do menu), o que você fez, o que esperava e o que aconteceu. Uma imagem da tela ajuda. Antes de enviar, confira se não aparece nenhuma senha, chave ou nome de projeto privado.

Se o problema for de segurança, não abra uma issue pública. Use **Security > Report a vulnerability** no repositório.

## Mexer no código

1. Faça uma cópia do repositório (fork) e crie uma branch.
2. Rode `npm run preparar`.
3. Faça a mudança, com um teste que falharia sem ela.
4. Rode `npm run testar`. Se mudou alguma tela, rode também `npm run testar:telas`.
5. Abra o pull request contando o que mudou para quem usa.

Para mudanças grandes, abra uma issue antes, para combinar o caminho.

## Onde fica cada coisa

| Pasta | O que tem |
| --- | --- |
| `src/core` | As etapas de uma execução: criar, avançar, parar e retomar |
| `src/execution` | Como cada IA é aberta, limitada e encerrada |
| `src/catalog` | Projetos, agentes, skills, fluxos e a Loja |
| `src/integrations` | Git, FigCraft e atualizações |
| `src/ui/app` | As telas |
| `programa` | A janela do Windows e o instalador (Tauri) |
| `tests/telas` | Os testes das telas |
| `site` | O site |

## Combinados

- Os textos da tela são em português simples, para quem não programa. Os comentários do código são em inglês.
- Nada pode alterar a pasta da pessoa sem ela aprovar, e nenhuma IA recebe senhas.
- Não inclua chaves, senhas nem dados de projetos reais, nem em testes.
- Mudar os arquivos de `src/execution` que iniciam as IAs faz cada pessoa precisar ativá-las de novo. Mude só quando for preciso.

Ao contribuir, você aceita que a sua parte siga a licença [MIT](LICENSE).
