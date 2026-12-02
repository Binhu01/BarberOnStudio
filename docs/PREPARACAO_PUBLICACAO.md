# Correções essenciais — revisão para publicação

Atualização: a aplicação e o banco foram publicados após os passos abaixo.
Veja o resultado em `PUBLICACAO_2026-12-02.md`. As instruções deste documento
continuam sendo pré-requisitos para futuras migrações e integrações.

Este conjunto reúne as correções de segurança e funcionamento verificadas no
ambiente local durante a auditoria. Inclui autorização no servidor, isolamento
entre organizações, proteção de credenciais, webhooks, integridade de valores,
operações financeiras/estoque atômicas e correções de login e agendamentos.
Os ajustes anteriores necessários para compilar e testar web/mobile acompanham
o conjunto; não foram separados dos contratos e migrações de que dependem.

## Branch de revisão

`codex/essential-fixes-2026-12-02` é destinada à revisão no GitHub. O arquivo
`vercel.json` desativa os deploys automáticos dessa branch, preservando o ambiente
publicado. A regra é específica dessa branch; não desativa os deploys da `main`.

Referência: https://vercel.com/docs/project-configuration/git-configuration#git.deploymentenabled

## Antes de mesclar em uma branch que publica

1. Comparar o histórico do banco remoto com as migrações versionadas. Há versões
   antigas duplicadas que foram renomeadas para permitir reconstrução local;
   reconciliar o histórico existente antes de executar qualquer push de banco.
   As migrações novas usam o prefixo `20261201`/`20261202`. Os testes reconstruíram
   o banco local; não provaram equivalência com o banco atualmente publicado.
2. Fazer backup e revisar/aplicar apenas as migrações corretivas ausentes no alvo
   escolhido. A execução de 02/12/2026 consta no relatório de publicação.
3. Configurar as variáveis do servidor conforme `.env.example`. Chaves secretas
   não podem usar prefixo `NEXT_PUBLIC_`. Conferir revogação/rotação de credenciais
   encontradas no histórico Git pela auditoria; removê-las do código não as revoga.
4. Homologar pagamentos/webhooks, email, WhatsApp e IA com os respectivos ambientes
   de teste. Estes provedores foram bloqueados nos testes locais.
5. Conferir o relatório `VALIDACAO_LOCAL_2026-12-02.md`, que lista cobertura real,
   recursos sem entrada na interface e quatro pendências visuais de responsividade.

## Validação reproduzível

`npm ci`, `npm --prefix apps/mobile ci`, `npm run check`.

Para o banco Docker isolado: `npm run local:start`, `npm run local:build`.
Os testes reais de navegador são optativos e exigem as configurações descritas no
README. Não executar a bateria com URL ou credenciais de produção.

Arquivos `.env`, acessos locais, relatórios brutos e caches não fazem parte do
commit. Os scripts SQL avulsos legados que abriam políticas foram desativados;
usar o histórico oficial de migrações após revisão do alvo.
