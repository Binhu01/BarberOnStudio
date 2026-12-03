# Organização de demonstração — auditoria antes de exclusão

**Exclusão expressamente autorizada e concluída em produção em 02/12/2026.**
Foram feitos nova conferência, backup atualizado, restauração e ensaio isolados
antes da transação real. A empresa original, seus registros e a identidade Auth
compartilhada foram preservados. O evento foi registrado na auditoria da plataforma.

Alvo exclusivo: `59c5cfc9-0972-4dcf-af3e-e5bf634d5422`, slug
`barber-on-studio-demonstracao`. A organização original `minha-barbearia`
permanece fora do escopo.

O levantamento foi realizado na restauração isolada do backup público atual
capturado em 02/12/2026. Antes da execução real, as contagens e dependências foram
conferidas novamente em produção e foi capturado um backup atualizado.

A conferência repetida em produção encontrou exatamente as dependências abaixo.
O novo backup passou pela restauração local e por outro ensaio com rollback.
A transação real repetiu as contagens e a busca de referências de outras empresas,
comparou hashes de todas as tabelas da organização original, dos perfis e do
registro original da empresa, e conferiu a preservação dos usuários Auth antes de
confirmar. A validação posterior confirmou a ausência somente da demonstração;
o histórico de migrações permaneceu com 58 versões, sem migrações novas nesta ação.

| Tabela | Registros da demonstração no snapshot |
| --- | ---: |
| audit_logs | 1 |
| barber_schedules | 6 |
| departments | 9 |
| financial_accounts | 1 |
| financial_categories | 14 |
| memberships | 1 |
| organization_roles | 4 |
| pipeline_stages | 7 |
| pipelines | 1 |
| role_permissions | 419 |
| sales_channels | 1 |
| subscription_events | 1 |
| subscriptions | 1 |
| warehouses | 1 |

Não foram encontrados agendamentos ou assinaturas vinculadas a um identificador
de provedor de pagamento nessa organização. O levantamento das chaves estrangeiras
simples entre tabelas com `organization_id` não encontrou referências de outra
empresa aos registros da demonstração. Isso não substitui a verificação de
dependências novas antes da execução.

**Uma identidade Auth é compartilhada com outra organização. Ela deve ser
preservada.** Não serão excluídos usuários Auth, perfis compartilhados ou planos
globais da plataforma.

## Ensaio e recuperação

A exclusão do registro da organização pelo ID e slug exatos foi simulada dentro
de uma transação no banco Docker restaurado e depois desfeita com `ROLLBACK`.
Foram comparados hashes em 103 verificações: tabelas da organização original,
perfis e identidades locais usadas na restauração. Todos permaneceram iguais;
a licença original continuou válida. O retorno da demonstração após o rollback
também foi confirmado.

As identidades do banco de ensaio são placeholders: o backup não contém as
credenciais Auth nem os arquivos do Storage. Essa limitação impede apresentar o
snapshot público como recuperação completa desses serviços.

O backup público atual e os anteriores foram preservados em pasta privada fora
do OneDrive, com controle de acesso e hashes. Os ponteiros ficam em arquivos
ignorados de `.test-artifacts/`; nenhum dado de cliente integra este relatório.

Na execução autorizada foram confirmados o alvo e suas dependências, salvo o
novo backup e validada a preservação da empresa original antes do commit SQL.
A restauração seletiva do alvo exige
revisão do estado atual; não restaurar o backup inteiro sobre dados novos.
