# Publicação — 2 de dezembro de 2026

Aplicação: https://barber-on-studio.vercel.app

Código funcional publicado: `8d4794d`, que inclui as correções essenciais de
`b0381c5` e a separação do TypeScript de build web dos testes que importam o app
mobile. A checagem integral continua cobrindo web, mobile, lint e 252 testes;
não foi usada a opção de ignorar erros de build.

Deployment promovido: `dpl_J6W7cKtCRScobfyXDCt76QcJwa3T`.
O build no Vercel chegou a Ready antes da alteração do banco e da promoção.

## Banco e configuração

- O projeto remoto foi escolhido explicitamente como `ghqgskyhfdlpqdclwhdq`.
  O vínculo legado de `supabase/.temp` não foi usado como alvo.
- Foram salvos backups locais do schema e dos dados públicos. O usuário autorizou
  expressamente a cópia pública após a revisão automática rejeitar um backup
  mais amplo. Não foram exportados dados dos schemas auth/storage nem enviados
  backups ou credenciais ao GitHub.
- A migração foi ensaiada em uma cópia Docker local dos dados públicos. As
  contagens das tabelas principais verificadas foram preservadas.
- O pacote SQL exato também passou na reconstrução isolada do schema e no teste
  de rollback, antes de ser aplicado remotamente em uma única transação.
- Foram aplicados 32 arquivos corretivos ausentes; o histórico remoto passou de
  26 para 58 versões. A reconciliação incluiu as versões legadas 0170, 027, 028,
  0280, 029 e 030, além das versões 20261201/20261202.
- Após o commit SQL, as funções necessárias foram encontradas, nenhuma das 112
  tabelas públicas ficou sem RLS e as contagens principais foram preservadas.
- Foi criada no Vercel a variável secreta `INTEGRATION_ENCRYPTION_KEY`, sem
  expor seu valor no código ou nos relatórios.

Os backups e os manifestos de execução permanecem somente no diretório ignorado
`.test-artifacts/deployment/`. O backup contém dados pessoais; preservar seu
acesso local e não compartilhar a pasta junto com o código.

## Limites desta publicação

Pagamentos online, WhatsApp, email e IA não receberam testes de transação/envio
real em produção. O projeto Supabase não tinha Edge Functions nem segredos de
provedores configurados na conferência; não foram criados endpoints de pagamento
sem uma integração configurada. Credenciais de provedores devem ser fornecidas
e homologadas para ativar esses recursos.

Permanecem os ajustes visuais e recursos sem interface descritos em
`VALIDACAO_LOCAL_2026-12-02.md`. Esta publicação corrige os pontos essenciais
verificados; não representa a implementação de todas as funcionalidades futuras.

A branch `codex/essential-fixes-2026-12-02` mantém deploy automático desativado.
A `main` permanece habilitada para as próximas publicações. Nenhum histórico Git
foi reescrito, e arquivos avulsos fora do escopo foram preservados no workspace.
