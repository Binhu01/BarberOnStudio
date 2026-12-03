# Proposta de licenciamento administrativo

Status: aprovada pelo usuário em 02/12/2026. A conta administrativa foi indicada
explicitamente na conversa; seu identificador não será versionado. A implementação
será validada antes de qualquer alteração estrutural em produção. A licença
recuperada e as contas existentes permanecem preservadas.

## Modelo proposto

1. Manter `subscriptions` como registro da licença da empresa, separado de
   `client_subscriptions` e dos planos de cortes/serviços vendidos pela barbearia.
   Não exigir Mercado Pago para utilizar uma licença concedida pelo responsável
   pela plataforma. Cobranças externas não são iniciadas por esta implementação.
2. Gerenciar em `/admin`, protegido por sessão verificada e `platform_admins`.
   `super_admin` gerencia acessos administrativos; `billing_admin` gerencia
   licenças/pagamentos registrados; `support` fica limitado à consulta/suporte.
   A criação do primeiro super_admin exige a identificação e a autorização
   expressa da conta pelo responsável. Não promover os proprietários das
   barbearias automaticamente.
3. Disponibilizar ativação, renovação, prazo temporário, licença permanente,
   suspensão e reativação. Uma flag explícita identifica permanência; ausência
   de data por erro não libera acesso. Operações exigem motivo, registram ator,
   antes/depois e identificador idempotente, com bloqueio transacional da empresa.
4. Oferecer exceções de recursos/limites por empresa em tabela administrativa
   separada, com RLS, validade opcional e auditoria. As exceções só produzem efeito
   enquanto a licença é válida. Os mesmos helpers SQL serão usados por UI, ações
   do servidor e triggers; não haverá um controle de limites apenas no navegador.
5. Registrar pagamentos feitos fora da plataforma como lançamentos administrativos
   identificados como externos/manuais, com valor, data e referência opcional.
   Não fingir confirmação de provedor e não fazer cobrança, transferência ou
   contratação. O operador deve informar que o pagamento efetivamente ocorreu.

## Recuperação e vencimento

- A licença manual já recuperada será reconhecida como administrativa preservando
  seu ID, plano, status e vigência. Uma eventual normalização do campo de provedor
  somente identificará o modo manual; não estenderá nem encerrará o período.
- Um administrador da plataforma poderá regularizar uma empresa legada sem
  depender de proprietário previamente ativo: a transação estabelece primeiro
  a licença válida e só depois, se solicitado explicitamente, reativa os vínculos
  OWNER existentes. Não cria contas Auth, não promove funcionários e respeita os
  limites de proprietários. Assim o ciclo de autorização deixa de impedir suporte.
- Expirar ou suspender uma licença não altera automaticamente memberships nem
  apaga dados. O acesso à conta, consulta do estado da licença e caminho de
  regularização permanecem disponíveis. Escritas de negócio e recursos cobertos
  pela licença são bloqueados conforme a regra validada no servidor e no banco.
- O agendamento público fica indisponível para novas reservas quando a licença
  não permite operar. Reservas existentes e os caminhos autorizados de consulta
  e cancelamento não serão apagados ou expostos a terceiros.
- O proprietário acompanha a licença e solicita regularização ao responsável,
  mas não concede Pro, recursos ilimitados ou permanência para si próprio.
- Empresas novas não recebem uma licença comercial permanente automaticamente.
  A ativação passa pelo administrador; eventual demonstração temporária será
  uma concessão explícita, com validade e auditoria.

## Implementação e validação

Migrações aditivas, sem restaurar dados antigos, sem excluir empresas, sem remover
políticas RLS e sem desativar triggers de segurança em produção. A demonstração
continua sujeita a relatório e autorização separados antes de qualquer exclusão.

Serão testados: organização legada sem licença, recuperação por administrador,
rejeição de autoativação pelo proprietário, papéis administrativos, expiração,
permanência, renovação idempotente, recursos/limites por empresa, preservação dos
dois proprietários, ausência de cobranças e isolamento entre organizações.

A publicação exige testes aprovados, novo checkpoint/backup relevante e
apresentação do impacto e do plano de recuperação. A proposta não autoriza
excluir a organização demonstrativa nem alterar as assinaturas dos consumidores.
