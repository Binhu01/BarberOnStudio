# Registro histórico de RLS — BarberOn-QA

Este documento substitui as instruções antigas de reparo de RLS de 23/11/2026.
Não use as políticas ou os comandos daquele relatório para configurar o banco atual.

## Identificação dos ambientes

- Projeto de testes separado BarberOn-QA nos artefatos antigos: `idymvdboboixjtywhdcd`.
- Projeto principal BarberOn confirmado no painel autenticado: `ghqgskyhfdlpqdclwhdq`.
- A chave privilegiada do commit `c9c15db` corresponde ao identificador do QA.
  Ela é diferente da chave encontrada na configuração atual do projeto principal.
- A conta consultada não mostrou acesso ao projeto QA. A situação de exclusão ou
  revogação de suas credenciais não foi confirmada. Não foi feita tentativa de acesso
  à API com a chave histórica.

## Política atual de acesso público

A landing page usa projeções de dados no servidor. Não é necessário liberar leitura
anônima das tabelas completas de perfis, vínculos, organizações ou agendamentos.
As migrações oficiais em `supabase/migrations` são a referência do schema e das permissões.

Os scripts antigos `apply_rls_direct.js`, `apply_rls_via_client.js`,
`apply_rls_policies.js` e `fix_rls_policies.js` foram desativados: eles geravam
políticas públicas permissivas, carregavam credenciais de `.env.local` e alguns
faziam requisições remotas automaticamente. Seus pontos de entrada agora recusam a
execução antes de carregar credenciais, abrir conexões ou gerar SQL.

Para validar mudanças, use o banco isolado com `npm run local:migrate` e os testes
locais. A execução de migrações em produção continua dependendo de uma etapa de
publicação autorizada. Nenhuma migração remota foi executada nesta revisão.

## Credenciais históricas

Excluir uma consulta salva não revoga credenciais. A revogação, quando necessária,
deve ocorrer no projeto ao qual a chave pertence. Trocar uma chave do projeto principal
não revoga uma chave emitida para outro identificador.

Consulte a seção de troca de credenciais no README e o
[procedimento oficial do Supabase](https://supabase.com/docs/guides/security/rotate-leaked-api-keys).
O histórico Git não foi reescrito e as credenciais antigas não foram reproduzidas aqui.
