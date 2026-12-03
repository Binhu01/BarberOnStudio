# Publicação da finalização do Barber-On Studio

## Estado verificado em 3 de dezembro de 2026

A produção do Vercel está em `c002c318890afc7a3ab01d18dfa5fa6ecb9d38e1`, revisão também apontada pela `main` do GitHub. O Supabase principal contabiliza 58 migrações até `202612020010`, com RLS em todas as tabelas públicas. A organização Minha Barbearia está presente. A exclusão aprovada da demonstração já consta no relatório separado.

A cópia privada posterior à exclusão abrange esquema e dados públicos. A restauração foi ensaiada num banco Docker separado. Auth e Storage exigem mecanismos de recuperação próprios. As dez versões pendentes foram aplicadas nessa cópia, incluindo a versão adicional de convites. A comparação preservou IDs, vínculos, 14 agendamentos e as datas da licença. A atualização identifica a licença recuperada como manual e temporária.

## Validação local

| Etapa | Resultado |
|---|---|
| Tipos do banco, TypeScript web e mobile, lint e Vitest | 294 testes aprovados em 51 arquivos. |
| Compilação Next.js | 124 páginas geradas. |
| Bateria inicial de navegador | 37 de 43 aprovados, com cancelamento pela lista de agendamentos em desktop e celular. |
| Regressões na compilação revisada | Os seis cenários reprovados na primeira rodada passaram após os ajustes. Também passaram variantes de produto, edição e mudança de coluna de tarefas. |
| Bateria final focalizada | 13 de 13 aprovados. Cobertura de recuperação de senha pelo Mailpit, convite, cadastro, login, dois fluxos de reserva, estoque, financeiro e concorrência com Postgres local. |
| Conjunto exato de migrações | O rollback local preservou 58 versões. O commit em outra execução local produziu 68 e preservou as verificações da empresa original. |
| Primeiro superadministrador | Concessão e auditoria confirmadas com conta fictícia e rollback no ambiente local. |

As rodadas usaram registros fictícios e a conexão isolada. O teste de recuperação percorreu a caixa local de e-mail. A entrega pelo SMTP de produção, o WhatsApp, o provedor de IA e as transações do Mercado Pago precisam de homologação própria com recursos de teste dessas integrações.

## Impacto funcional

- Organizações novas aguardam concessão administrativa. Empresas com licença vigente mantêm acesso dentro das permissões. Vínculos suspensos têm tela de regularização.
- As novas telas administrativas registram concessão, renovação, pausa, reativação, limites e recebimentos externos. Os planos de serviços para consumidores continuam no módulo de assinaturas da barbearia.
- O estoque grava movimentações, contagens e transferências de forma transacional. O financeiro registra pagamentos e alocações juntos. O usuário pode consultar histórico e estornar registros.
- Para habilitar a recuperação de senha em produção, adicionar `https://barber-on-studio.vercel.app/recuperar-senha/confirmar` à lista de **Redirect URLs** em **Authentication → URL Configuration**. A consulta à configuração hospedada encontrou a lista vazia e a URL do site em `/login`. Manter a URL existente e acrescentar a entrada exata preserva o redirecionamento padrão. O e-mail de produção deve continuar usando o link de confirmação do Supabase que encaminha ao destino solicitado. [Configuração de redirecionamentos do Supabase](https://supabase.com/docs/guides/auth/redirect-urls)
- O Vercel informa as variáveis de Supabase, Resend e cron em Production e Preview. Os valores foram mantidos ocultos. A chave de criptografia de integrações aparece em Production. A branch de finalização mantém publicação automática desativada para revisão.
- Definir `NEXT_PUBLIC_BARBER_SLUG=minha-barbearia` em Production antes da compilação do Vercel. A variável está ausente na listagem e o fallback do código procura `barber-on-studio`, slug que a consulta ao banco não encontrou. A organização correta tem reserva pública ativada e 16 serviços ativos. Essa configuração conecta os botões da Landing Page à agenda existente.

## Sequência de publicação

1. Fechar as regressões da compilação, dos fluxos públicos e do dashboard. Anexar as medições por rota e registrar metas pendentes.
2. Reconferir os hashes de referência do GitHub e Vercel, o histórico exato das 58 migrações, a licença e os vínculos da organização original. Atualizar o backup privado do banco de produção antes do corte.
3. Revisar as dez migrações, suas dependências, integridade e permissões. Ensaiar o pacote com os mesmos limites de lock e verificações da produção. Em caso de divergência, parar e identificar a alteração antes de qualquer escrita.
4. Aplicar somente as versões pendentes em transação. Confirmar o histórico, RLS, agendamentos e vigência original. Configurar a entrada de recuperação de senha no Auth.
5. Provisionar o primeiro superadministrador na conta confirmada já autorizada, usando operação auditada que verifica a ausência de um superadministrador ativo. Guardar o identificador da conta fora do Git.
6. Configurar o slug de produção, publicar o commit validado e confirmar a correspondência exata do Vercel. Acompanhar os logs e os acessos da Minha Barbearia. Usar somente leituras e páginas públicas no primeiro diagnóstico de produção, preservando agendamentos e lançamentos.

## Recuperação

- Erro durante a atualização SQL deve abortar a transação inteira e preservar o histórico anterior. Confirmar o estado antes de retentar.
- Se o deployment novo apresentar regressão, promover o deployment anterior registrado. Validar o comportamento do código anterior com o esquema atualizado no ensaio, principalmente criação de empresa, acesso dos proprietários e agendamento público.
- A revisão anterior ainda chama a ativação inicial durante o cadastro de empresas. Durante um retorno emergencial a essa revisão, conferir novas assinaturas com evento de origem onboarding durante o intervalo. Qualquer regularização deve preservar os dados da empresa e o histórico da licença.
- Se a regressão estiver no banco após a transação, identificar as funções ou permissões afetadas e aplicar uma correção específica ensaiada. O backup público serve de referência para recuperação seletiva. Preservar todas as gravações posteriores ao backup e a exclusão autorizada da demonstração.
- A recuperação ou revogação de acesso administrativo deve constar da auditoria da plataforma.
