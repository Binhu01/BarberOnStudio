# Publicação da finalização do Barber-On Studio

## Migrações aplicadas em 4 de dezembro de 2026

### Código publicado em 04/12/2026

A `main` e o Vercel foram atualizados para `a5b1646`. O deployment `HCqqbQ7jY8zbPbzcWZhQwsXxWd2d` ficou Ready no domínio de produção. Página inicial, login, recuperação, agenda da Minha Barbearia e `/api/health` responderam HTTP 200. O monitor confirmou a versão e a disponibilidade do banco e da autenticação.

O deploy usou as 72 migrações existentes. A licença original continua vigente. O agendador do WhatsApp segue pausado e depende do segredo no Vault e dos modelos da Meta. O cadastro de barbeiros e o ajuste local de licença ficaram na prévia.

### Aplicação das migrações

O Supabase principal passou de 58 para 72 versões após a aplicação autorizada de 14 migrações em uma transação. Antes da aplicação, o backup atualizado de esquema e dados públicos foi restaurado no Postgres local. O pacote retornou a 58 versões no ensaio de reversão e chegou a 72 no ensaio de aplicação.

A validação de produção confirmou a sequência exata até `202612030005`, RLS em todas as tabelas públicas e a licença original ativa até 02/01/2027, com dois proprietários, 14 agendamentos e 16 serviços ativos. A página inicial, a tela de login e a agenda pública abriram. Nessa verificação, o Vercel apontava para `c002c31` e a branch de revisão no GitHub para `a5b1646`.

### Configuração de produção em 04/12/2026

O primeiro superadministrador foi provisionado na conta confirmada e autorizada, com auditoria verificada no Supabase principal. A licença da barbearia original continua ativa.

O job `barberon-whatsapp-dispatch` está cadastrado e desativado, com intervalo definido de dois minutos e a URL no Vault. Foram verificadas zero execuções. Faltam habilitar `pg_net`, configurar o segredo de cron, publicar o dispatcher atualizado e homologar os três modelos da Meta com um destinatário de teste autorizado.

O painel do Resend mostra zero domínios cadastrados. Faltam um domínio de envio com DNS administrado pelo responsável, a verificação no Resend e a configuração do SMTP no Supabase Auth. A rota pública `/recuperar-senha` respondeu HTTP 404 no Vercel, portanto o teste completo também depende da publicação do código.

## Atualização da retomada

O Supabase Auth já aceita `https://barber-on-studio.vercel.app/recuperar-senha/confirmar`. A configuração foi conferida após a alteração e a URL principal foi preservada. A entrega de e-mail e o fluxo hospedado poderão ser validados depois da publicação do código que atende a rota.

O backup mais recente cobre esquema e dados das tabelas públicas, com ACL restrita e hashes verificados. A restauração local comprovou o pacote único das 14 versões, com rollback em 58 e aplicação em 72. Os dados verificados da barbearia original foram preservados. O perfil confirmado do primeiro superadministrador foi encontrado em produção, e o roteiro com auditoria passou em ensaio com conta fictícia.

O painel do Resend não encontrou domínios verificados. O Supabase Auth ainda usa o SMTP padrão, cujo envio é limitado aos membros da equipe Supabase. Para habilitar recuperação e convites para clientes, confirmar um domínio administrado pelo responsável, verificá-lo no Resend e configurar o SMTP do Auth. Para notificações do dashboard, configurar o remetente verificado no Vercel e uma chave do Resend com permissão de envio. O código usa `noreply@barberon.com.br` como remetente padrão. A titularidade do domínio precisa ser confirmada antes de vinculá-lo. [SMTP do Supabase](https://supabase.com/docs/guides/auth/auth-smtp) · [Domínios do Resend](https://resend.com/docs/dashboard/domains/introduction)

O redeploy de `c002c31` carrega `NEXT_PUBLIC_BARBER_SLUG=minha-barbearia`, a chave publicável do Supabase e a `SUPABASE_SECRET_KEY` em Production. As chaves de API legadas foram desativadas, e a assinatura anterior HS256 aparece como revogada. A chave atual é ECC P-256. Depois da revogação, página inicial, tela de login e agenda pública da organização original responderam HTTP 200. O projeto BarberOn-QA foi excluído pelo usuário, e a revisão funcional continua localmente com dados fictícios. A troca de Resend e `CRON_SECRET`, as migrações e o provisionamento administrativo continuam pendentes. O corte deve reconfirmar a linha de base e a atualidade do backup. Commit, push e publicação aguardam a revisão da prévia. [Variáveis de ambiente no Vercel](https://vercel.com/docs/environment-variables/managing-environment-variables)

## Situação após a rodada de segurança

A revisão do WhatsApp acrescentou a versão `202612030005` ao pacote local. O banco funcional local passou a 72 versões. Na cópia isolada do ensaio, a migração manteve RLS nas tabelas públicas, restringiu as rotinas ao servidor e deixou as configurações existentes sem ativação automática. O rollback restaurou a cópia ao estado de 71 versões. A ativação dos avisos depende dos modelos aprovados e do agendador descritos no [guia do WhatsApp](./WHATSAPP_AVISOS.md).

A revisão permanece local por solicitação do usuário. O GitHub ainda aponta a `main` para `c002c31` e a revisão para `b3914e1`. O Vercel confirmou `c002c31` em `main` e está READY. O Supabase principal mantém as 58 versões esperadas. A consulta de produção foi somente leitura.

O conjunto atual tem **14 versões pendentes**, `202612020011` a `202612020019` e `202612030001` a `202612030005`. O ensaio anterior partiu das 58 versões do backup e chegou a 68. A rodada seguinte clonou essa cópia e aplicou apenas as três versões adicionais, primeiro com rollback em 68 e depois com confirmação em 71. Foram conferidos os hashes dos arquivos do backup e das migrações. A licença, os proprietários e os 14 agendamentos da Minha Barbearia foram preservados. Essa rodada também comparou clientes, pedidos, pagamentos e notificações. Qualquer corte futuro precisa de um pacote revisado para o conjunto atual e de um backup atualizado.

### Pendências de produção

1. **Trocar as credenciais de Resend e do agendador.** O `service_role` exposto no ZIP inicial já foi substituído na implantação web. As chaves de API legadas estão desativadas, e a assinatura anterior foi revogada. As entradas do Resend e do agendador no export do ZIP estão mascaradas. A troca dessas credenciais e a conferência dos consumidores continuam no plano. Os tokens OIDC arquivados tinham expiração e estavam vencidos. [Rotação do Supabase](https://supabase.com/docs/guides/security/rotate-leaked-api-keys) · [Validade dos tokens OIDC do Vercel](https://vercel.com/docs/oidc/reference)
2. **Habilitar e homologar a recuperação.** O Auth exige confirmação de e-mail, tem expiração de 3.600 segundos e limite de verificação configurado em 30. A entrada de retorno já está cadastrada. Quatro regressões de recuperação, convite e troca de organização passaram no Chrome com o serviço de e-mail local. A entrega para clientes depende da publicação da rota, da configuração do SMTP com domínio verificado e do teste com uma conta autorizada. [Limites do Auth](https://supabase.com/docs/guides/auth/rate-limits) · [URLs de redirecionamento](https://supabase.com/docs/guides/auth/redirect-urls)
3. **Reconfirmar o ponto de corte após autorização.** Revalidar o estado do banco e criar um backup atualizado antes de preparar e aplicar o conjunto definitivo. Conferir o slug da Landing Page, ausente na configuração Production, e o provisionamento do primeiro superadministrador. A conferência atual encontrou zero superadministradores ativos e zero notificações pendentes ou elegíveis para reenvio.

## Estado verificado em 3 de dezembro de 2026

O registro abaixo descreve o ensaio anterior das dez migrações e documenta as validações que foram preservadas.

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
- A entrada `https://barber-on-studio.vercel.app/recuperar-senha/confirmar` está cadastrada em **Authentication → URL Configuration**. O e-mail de produção deve continuar usando o link de confirmação do Supabase que encaminha ao destino solicitado. [Configuração de redirecionamentos do Supabase](https://supabase.com/docs/guides/auth/redirect-urls)
- O Vercel informa as variáveis de Supabase, Resend e cron em Production e Preview. Os valores foram mantidos ocultos. A chave de criptografia de integrações aparece em Production. A branch de finalização mantém publicação automática desativada para revisão.
- `NEXT_PUBLIC_BARBER_SLUG=minha-barbearia` está cadastrado em Production para a próxima compilação do Vercel. A organização correspondente tem reserva pública ativada e, na conferência, 16 serviços ativos. Essa configuração conecta os botões da Landing Page à agenda existente.

## Sequência de publicação

1. Fechar as regressões da compilação, dos fluxos públicos e do dashboard. Anexar as medições por rota e registrar metas pendentes.
2. Reconferir os hashes de referência do GitHub e Vercel, o histórico exato das 58 migrações, a licença e os vínculos da organização original. Atualizar o backup privado do banco de produção antes do corte.
3. Reconferir a compatibilidade do pacote ensaiado de 14 migrações, suas dependências, integridade e permissões. Em caso de divergência, identificar a alteração antes de qualquer escrita.
4. Aplicar somente as versões pendentes em transação. Confirmar o histórico, RLS, agendamentos e vigência original.
5. Provisionar o primeiro superadministrador na conta confirmada já autorizada, usando operação auditada que verifica a ausência de um superadministrador ativo. Guardar o identificador da conta fora do Git.
6. Configurar o slug de produção, publicar o commit validado e confirmar a correspondência exata do Vercel. Acompanhar os logs e os acessos da Minha Barbearia. Usar somente leituras e páginas públicas no primeiro diagnóstico de produção, preservando agendamentos e lançamentos.

## Recuperação

- Erro durante a atualização SQL deve abortar a transação inteira e preservar o histórico anterior. Confirmar o estado antes de retentar.
- Se o deployment novo apresentar regressão, promover o redeploy de `c002c31` registrado como `ASr5Bn8BSxykogq6BfGUYjvmdGp1`, que já recebeu as novas chaves do Supabase. Os deployments anteriores à troca podem depender de credenciais que serão desativadas. Validar o comportamento do código anterior com o esquema atualizado no ensaio, principalmente criação de empresa, acesso dos proprietários e agendamento público.
- A revisão anterior ainda chama a ativação inicial durante o cadastro de empresas. Durante um retorno emergencial a essa revisão, conferir novas assinaturas com evento de origem onboarding durante o intervalo. Qualquer regularização deve preservar os dados da empresa e o histórico da licença.
- Se a regressão estiver no banco após a transação, identificar as funções ou permissões afetadas e aplicar uma correção específica ensaiada. O backup público serve de referência para recuperação seletiva. Preservar todas as gravações posteriores ao backup e a exclusão autorizada da demonstração.
- A recuperação ou revogação de acesso administrativo deve constar da auditoria da plataforma.
