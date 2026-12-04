# Barber-On Studio — acompanhamento da finalização

## Regras vigentes

- Preservar a organização original e a recuperação administrativa feita pelo usuário.
- Não restaurar backups antigos nem reaplicar migrações automaticamente.
- Produção: somente leitura até reconciliar o estado atual; obter backup atualizado
  antes de qualquer alteração e apresentar testes, impacto e plano de recuperação.
- A demonstração só pode ser excluída após auditoria, backup e nova autorização
  expressa. Nunca excluir contas Auth compartilhadas.
- Apresentar e obter aprovação da proposta antes de alterar estruturalmente o
  licenciamento da plataforma. Preservar os planos de serviços vendidos pela barbearia.
- Não realizar cobranças/envios externos nem testes destrutivos com dados reais.
- Não versionar dados de clientes, backups, tokens, senhas ou chaves.

## Fase atual: correções locais, desempenho e licenciamento aprovado

Requisitos adicionais recebidos em 02/12/2026. A execução anterior foi retomada
sem apagar as correções existentes. Nenhuma operação de produção ficou em
repetição automática.

### Verificado nesta retomada

- Branch local: `main`, commit `c002c31`, com os commits funcionais `b0381c5` e
  `8d4794d` preservados.
- A main e a branch `codex/essential-fixes-2026-12-02` no GitHub apontam para
  `c002c31` (consulta remota nesta retomada).
- Vercel: deployment Ready `dpl_4aHhJXEmeLguenSQijjk3c36pcai`, criado após o
  push da main. Correspondência exata do SHA ainda será conferida por metadados.
- Há quatro arquivos avulsos não rastreados, preexistentes e fora do escopo do
  último commit. Foram preservados: três SQL de suporte e um gerador de guia.
- O backup anterior dos dados públicos foi escrito em 02/12 às 15:14 BRT.
  Ele NÃO inclui Auth/storage e NÃO pode ser restaurado sobre o estado atual.
- Evidência anterior à aplicação das 32 migrações: na organização original,
  o backup contém dois OWNER suspended e dois EMPLOYEE active. A origem da
  suspensão ainda não foi determinada; a migração posterior não a iniciou.
- O código atual restringe organizações a vínculos ativos. Na ausência deles,
  encaminha ao onboarding. A ativação inicial exige proprietário ativo e a
  reativação de membros exige licença, formando o bloqueio circular relatado
  em organizações legadas sem assinatura. A recuperação manual será preservada.

### Em verificação

- Persistência da licença Pro manual e dos proprietários reativados.
- Histórico remoto de migrações, funções, triggers e RLS após a intervenção.
- Auditoria e rotinas que possam explicar a suspensão original.
- Organização selecionada, cookies e comportamento com múltiplos vínculos.
- Lentidão: ainda não há novas métricas p50/p95; não declarar melhoria sem medir.

### Estado recuperado confirmado por leitura remota

- Organização original preservada, com dois proprietários ativos e dois
  funcionários ativos. A licença manual Pro está vigente e não foi alterada.
- A organização temporária também permanece existente, sem exclusão executada.
- Há novo agendamento desde o backup anterior: restaurar aquele snapshot causaria
  perda de dados novos e está proibido.
- O histórico remoto continua com 58 versões; não houve reaplicação.
- Nenhuma tabela pública aparece sem RLS. As seis funções prioritárias mantêm
  SECURITY DEFINER e search_path definido; comparar seus corpos ainda é necessário.
- A inspeção do CLI somente leitura respeitou a restrição de execução dos helpers
  internos; a vigência foi conferida por SELECT, sem ampliar privilégios.

## Fases e próximos passos

1. Reconciliação: em andamento.
2. Backup/preparação: atualizar schema e dados públicos, validar integridade e
   ensaiar numa cópia isolada; documentar as exclusões de Auth/storage.
3. Correções críticas: criar regressões para organizações legadas, vínculos
   suspensos, licença ausente e recuperação administrativa autorizada.
4. Desempenho: medir todas as opções/subopções antes e depois, cache frio/quente,
   desktop/mobile e redes simuladas; preservar autorização e isolamento.
5. Funcionalidades: ampliar a matriz anterior sem reescrever módulos estáveis.
6. Segurança/UX: retestar permissões, isolamento e responsividade, incluindo as
   quatro telas com transbordamento anteriormente documentadas.
7. Licenciamento: proposta concreta e aprovação antes da mudança estrutural.
8. Testes completos: registrar os resultados realmente obtidos nesta etapa.
9. Demonstração: auditar dependências, simular exclusão e apresentar relatório;
   aguardar autorização expressa para exclusão real.
10. Publicação: apresentar impacto e recuperação antes da próxima alteração.
11. Validação final: relatório técnico, funcional, desempenho e pendências.

## Referências de continuidade

- `docs/PUBLICACAO_2026-12-02.md`: publicação anterior e seus limites.
- `docs/VALIDACAO_LOCAL_2026-12-02.md`: testes anteriores; 252 aprovados naquele
  momento, não uma nova execução nesta retomada.
- Evidências privadas e backups: `.test-artifacts/`, ignorado pelo Git.

## Checkpoint — reconciliação e preparação

- Correspondência exata confirmada pela API Vercel: deployment ativo Ready,
  origem GitHub main e SHA `c002c318890afc7a3ab01d18dfa5fa6ecb9d38e1`.
- Região de execução registrada no deployment: iad1; Supabase: sa-east-1.
  Possível impacto de latência será medido, não presumido como causa única.
- Evento de ativação da licença recuperada contém os marcadores administrativos
  informados pelo usuário. Não há faturas nem eventos de pagamento de provedor
  associados à licença original nos registros consultados.
- Nenhum trigger público não interno está desativado. Existem três cron jobs;
  ainda é necessário seguir as funções chamadas, sem executar nenhum job.
- Não há auditoria de equipe suficiente para atribuir a suspensão antiga.
- Novo backup público capturado fora do OneDrive com ACL do usuário/SYSTEM e
  hashes SHA-256. Auth/storage não estão abrangidos; ponteiro e manifestos são
  privados em `.test-artifacts/finalization/`.
- Restauração validada em `barber_finalization_20261202`, banco separado no
  Docker local: organização original e demonstração presentes, proprietários e
  funcionários ativos, licença válida, agendamento novo preservado e nenhum
  trigger deixado desativado. Nada foi restaurado em produção.
- Infraestrutura de benchmark adicionada: `npm run local:serve`, build Next em
  modo produção com Supabase local e instrumentação privada, sem mudar o código
  funcional antes da medição de referência.
- Novo teste optativo `dashboard-performance.local.spec.ts` percorre os links
  reais da sidebar, coleta feedback/conteúdo/requisições e preservação do layout
  em desktop/mobile, redes simuladas e cache de roteador frio/aquecido.
- Corpos, search_path e SECURITY DEFINER das seis funções prioritárias do
  snapshot atual coincidem com as migrações, normalizando somente CRLF/LF.
  A recuperação relatada não alterou essas definições.
- Instrumentação validada em quatro rotas reais: medição de referência completa
  iniciada com três repetições por cenário. Resultados parciais não são aceitos
  como conclusão de desempenho.
- Proposta administrativa preparada em `docs/PROPOSTA_LICENCIAMENTO_ADMINISTRATIVO.md`.
  Aprovação do modelo e identificação do primeiro administrador foram solicitadas;
  nenhuma licença ou privilégio de produção foi alterado nesta retomada.
- Atualização: o usuário aprovou a proposta e indicou expressamente a conta para
  o primeiro super_admin. Verificar existência/confirmação dessa conta e validar
  a implementação antes de provisionar produção. Não registrar e-mail ou ID
  pessoal neste arquivo. A demonstração ainda NÃO tem autorização de exclusão.

Próxima tarefa: validar a instrumentação, coletar a referência completa e então
implementar as correções de acesso/performance com regressões, sem alterar a
recuperação administrativa nem publicar automaticamente.

## Checkpoint — acesso, navegação e licenciamento

- Branch de trabalho: `codex/finalization-recovery-2026-12-02`, a partir de
  `c002c31`; nenhuma nova publicação nesta etapa.
- Referência concluída: 47 destinos reais, três repetições, cache de roteador
  frio/aquecido e quatro cenários de tela/rede: 1.128 amostras sem erros.
  Mais 12 carregamentos iniciais com TTFB/LCP/CLS e interações sintéticas.
  São medições locais com Postgres real isolado; não constituem SLA de produção.
- Vínculos suspensos agora têm caminho de regularização; contas existentes não
  são enviadas automaticamente à criação de empresa. A falha de consulta é
  explícita e mantém os cookies de sessão. Troca de empresa acessível no celular.
- Feedback de navegação, loading de conteúdo, consultas independentes em paralelo
  e cache React por requisição para entitlements repetidos. Sem cache global privado.
- Migração 202612020011 aplicada somente ao Docker local: sete indicadores da
  agenda em uma consulta. Seis regressões incluem DST, mês, isolamento e >1.000
  registros. Falha de indicador não exibe receita zero fictícia.
- Primeiro checkpoint de código: 264 testes, tipos e build local aprovados.
  Benchmark posterior em andamento; licenciamento adicionado depois desse build
  ainda precisa de geração de tipos, testes, ensaio do snapshot e novo build.
- Proposta de licença aprovada e conta inicial confirmada em consulta somente
  leitura. Nenhum privilégio concedido em produção. Implementação local inclui
  concessão, renovação, permanência, suspensão, recuperação de OWNER existente,
  exceções auditadas e registro de pagamentos externos sem cobrança.
- A demonstração permanece existente e sem autorização de exclusão.

## Checkpoint — exclusão autorizada da demonstração e operações reais

- O usuário autorizou separadamente a exclusão de `barber-on-studio-demonstracao`.
  A conferência remota repetida encontrou as mesmas dependências do relatório.
  Novo backup público protegido fora do OneDrive, hashes e restauração isolada
  validados; Auth/storage continuam fora do escopo do backup.
- A demonstração foi excluída em produção numa transação restrita ao ID e slug
  aprovados. As verificações interromperiam a exclusão se dependências ou hashes
  da organização original divergissem. Usuários Auth e perfis compartilhados
  foram preservados; evento registrado em `platform_audit_logs`.
- A ação não aplicou migrações novas: produção permanece com 58 versões. A
  atualização de aplicação/licenciamento e o primeiro super_admin continuam
  pendentes da validação e publicação do pacote local.
- Navegador: regularização e troca de empresa no celular passaram. Foi necessário
  recriar o conteúdo ao trocar o tenant; atualizar só o cabeçalho mantinha listas
  client-side antigas. A sidebar permanece montada nas navegações normais.
- Fluxo administrativo de licenças passou no navegador local: concessão temporária
  e permanente, renovação, suspensão/reativação, exceções, pagamento externo e
  consulta limitada do papel support. Nenhuma cobrança externa foi feita.
- A suíte havia chegado a 286 testes aprovados antes do novo núcleo de estoque e
  quitação financeira. Indicadores financeiros/estoque agora usam agregações
  consistentes; validar novamente tudo após os últimos arquivos adicionados.
- Estoque: saída com delta negativo falhava antes do ON CONFLICT; transferência
  tinha duas chamadas separadas e contagem calculava delta fora da transação.
  Migração local 018 corrige o núcleo e agrega idempotência/locks. Regressões
  passaram inclusive falha forçada no destino com rollback da origem.
- Recebimentos/pagamentos agora têm quitação transacional com taxas e alocação;
  regressões do núcleo passaram. Controles de interface estão sendo conectados
  aos endpoints e ainda precisam de testes completos no navegador.

## Retomada de 03/12/2026 — reconciliação

- GitHub main e domínio ativo do Vercel correspondem ao SHA `c002c318890afc7a3ab01d18dfa5fa6ecb9d38e1`. O deployment `dpl_4aHhJXEmeLguenSQijjk3c36pcai` está READY. A branch local de finalização contém mudanças ainda em revisão e não tem referência homônima no remoto BarberOn.
- Consulta somente leitura ao projeto principal confirmou a organização original presente, demonstração ausente, 58 migrações até `202612020010` e zero tabelas públicas sem RLS. No Docker local há 67 migrações até `202612020019`.
- Última etapa identificada: as ações de estoque e financeiro estão ligadas às telas, e as nove migrações já estão instaladas no banco funcional local. A exclusão da demonstração foi concluída na etapa anterior. Próxima validação: compilar a versão atual e conferir as operações pelo navegador com dados fictícios.

### Compilação e operações locais

- `npm run check` passou, incluindo comparação dos tipos do banco, TypeScript web/mobile, lint e 294 testes em 51 arquivos. A compilação otimizada local concluiu a geração de 120/120 páginas.
- Dois novos testes de navegador em `tests/e2e/stock-document-workflows.local.spec.ts` passaram no Chrome em 26,3 s. Em 390 px, a variante percorreu entrada, saída, contagem e transferência, terminando com 6 e 2 unidades nos respectivos depósitos e 50 no estoque base. O financeiro validou recebimento e pagamento com taxa, leitura do histórico, estorno, cancelamento e transferência. Os dois saldos finais da transferência foram R$ 476,50 e R$ 23,50. Todos esses valores pertencem a empresas fictícias do banco local.

### Backup posterior à exclusão e ensaio da atualização

- Gerado novo backup público em diretório privado fora do OneDrive, com ACL exclusiva da conta local e SYSTEM. Esquema de 626.943 bytes e dados de 170.084 bytes. SHA-256 recalculado para os dois arquivos antes da restauração. Auth e Storage estão fora dessa cópia.
- Restauração em banco local novo `barber_release_20261203`. As nove migrações 011–019 foram executadas uma única vez nessa cópia. O ensaio comparou ID, versão do plano, status, datas exatas da assinatura, IDs e estados dos vínculos, hash dos perfis e número de agendamentos. Os valores coincidiram, inclusive os 14 agendamentos e os dois proprietários ativos. A demonstração continuou ausente. A licença ficou identificada como manual e temporária. Das 118 tabelas públicas resultantes, todas têm RLS. Nenhum trigger público de aplicação ficou desativado. Evidência privada em `.test-artifacts/finalization/post-demo-rehearsal-03dec.json`.
- Pendentes a bateria ampliada do navegador, as medições após as mudanças, a revisão do plano de publicação e a verificação imediatamente anterior a qualquer alteração em produção.

### Fluxos da aplicação compilada

- Bateria inicial do Chrome com 43 cenários, 37 aprovados e seis falhas. Incluiu o cancelamento de agendamento pela lista em desktop e celular. As falhas ocorreram em fidelidade, cadastro, compras, expedientes, teste de conexão do WhatsApp e convites.
- O cadastro agora exige concessão administrativa, conforme a proposta aprovada. A expectativa antiga do teste foi corrigida. Para resgate sem saldo e convite duplicado, as mensagens esperadas agora retornam como resultados de negócio. O expediente valida os horários antes de salvar. O formulário de compras aguarda a ativação dos controles no navegador e o teste de conexão reconhece o servidor compilado apontado para o banco local.
- Foram ligados ao fluxo de navegação a recuperação de senha e o aceite de convites. A migração adicional `202612030001_verified_invitation_acceptance.sql` valida o e-mail confirmado do destinatário, a organização, o papel do emissor e a vigência do convite na transação. Só essa versão adicional foi aplicada no banco funcional local (68 versões). A nova bateria deve validar ambos os fluxos e repetir os seis cenários.
- Em tarefas, a edição usa o formulário existente. O Kanban ganhou mudança de coluna e contagem de checklist. As consultas de tarefas e Kanban deixaram de buscar o responsável individualmente por cartão. O formulário de produtos agora lê e grava atributos de variantes em JSON e exibe erro de formato. Estes pontos aguardam a validação de navegador da nova compilação.

### Nova retomada — resultado anterior recuperado

- A compilação posterior passou, seguida de 294 testes automatizados em 51 arquivos e auditoria npm das dependências de produção sem avisos. O Chrome aprovou nove dos dez cenários repetidos, incluindo os seis inicialmente reprovados, as variantes de produto, a edição e mudança de coluna de tarefas e o aceite com conta confirmada. A recuperação de senha ficou pendente no primeiro envio.
- O ensaio em `barber_release_20261203` recebeu apenas a migração adicional de convites, após as nove já conferidas. A licença continuou válida, os 14 agendamentos e os dois proprietários ativos continuaram presentes e o banco local registrou zero tabelas públicas sem RLS e zero organizações de demonstração.
- Na nova consulta, a main remota ainda aponta para `c002c31` e o Supabase principal continua com 58 versões, a organização original presente e a demonstração ausente. A branch local de finalização continua com as correções no workspace. Próxima etapa: diagnosticar a recuperação em localhost e medir o desempenho da compilação revisada.

### Validação de publicação e fluxos públicos

- Reconfirmado o deployment READY do Vercel no mesmo SHA da main. A consulta de configuração do Supabase encontrou confirmação de e-mail ativa, URL principal em `/login` e nenhuma URL adicional. O ensaio da inclusão da URL de recuperação mostra uma única mudança declarada no Auth. O plano está em `docs/PUBLICACAO_FINALIZACAO_2026-12-03.md` e a branch de revisão agora desativa deployment automático.
- A nova reserva fictícia pelo modal da Landing Page passou. A conferência vinculou a reserva confirmada à agenda da organização local e ao preço do serviço no banco. O teste remove apenas seus registros locais.
- O pacote exato com as dez migrações foi ensaiado numa nova cópia do backup posterior à exclusão. A primeira transação com rollback manteve 58 versões e a estrutura anterior. A segunda aplicou 68 versões localmente e preservou a assinatura, os vínculos e o hash da agenda original. Evidência privada em `.test-artifacts/finalization/release-atomic-rehearsal-03dec.json`.
- Na recuperação, o teste passou a aguardar a navegação para o formulário novo. O serviço Auth local aceitou o pedido, o link e a troca por sessão. A próxima tela perdeu a sessão na versão ensaiada, e a rota foi ajustada para entregar os cookies diretamente na resposta de navegação. A confirmação no Chrome continua como próxima etapa.

### Navegador na compilação final e início das medições

- A rota de recuperação agora conserva a origem do pedido com redirecionamento relativo e coloca a sessão no mesmo retorno. O Chrome confirmou pedido, recebimento no Mailpit, link, troca de senha e login com a nova senha da conta fictícia.
- Bateria final focalizada: 13 aprovados, incluindo o convite, cadastro pendente de licença, login/logout, as duas variantes de reserva pública, estoque, financeiro e as concorrências de alocação, transferência, limite e resgate. A compilação gerou 124/124 páginas. O check completo anterior no mesmo conjunto de funcionalidades passou com 294 testes, além de tipos e lint.
- O provisionamento do primeiro superadministrador foi ensaiado com conta fictícia confirmada, operação auditada e rollback. A consulta de produção contabilizou zero administradores ativos, a licença ativa até 2 de janeiro de 2027, dois proprietários ativos e 14 agendamentos.
- A Landing Page de produção exige `NEXT_PUBLIC_BARBER_SLUG=minha-barbearia`: variável ausente no Vercel, slug de fallback ausente no banco e 16 serviços ativos na organização original. A configuração entrou no plano de publicação.
- Iniciada a medição da compilação final em quatro perfis e dois estados de cache. Produção segue em leitura enquanto o relatório de desempenho é gerado.

### Segurança e configuração de entrega

- O projeto Vercel usa a branch `main` e região de funções `iad1`. O banco está em `sa-east-1`. As medições de laboratório não incluem a latência entre essas duas regiões.
- A verificação npm de produção retornou zero avisos. A busca por formatos conhecidos de segredos no código atual não encontrou correspondências. A inspeção histórica, limitada aos formatos pesquisados, confirmou um JWT de serviço e um JWT público do antigo projeto de QA já excluído, além de um JWT anônimo de outro contexto ou fixture. Nenhuma chave foi exibida. Os arquivos `.env` encontrados no rastreamento ou histórico são modelos `.env.example`.
- A consulta ao Supabase não listou Edge Functions. O inventário do Vercel confirmou nomes de variáveis de Supabase, Resend e cron para produção e Preview. Testes de envio de e-mail real, WhatsApp, IA e cobranças externas permanecem fora da homologação efetuada.

### Desempenho intermediário

- As 12 amostras de carregamento inicial terminaram. Na versão revisada, o maior LCP medido foi 1.144 ms, o maior CLS foi aproximadamente 0,0097 e o maior INP sintético observado foi 48 ms.
- Desktop e celular em rede rápida completaram 564 navegações sem erro. No desktop, p95 de conteúdo de 282 ms em cache frio e 268 ms em cache aquecido, com 141/141 amostras abaixo de 300 ms em cada estado. O p95 de feedback no cenário aquecido passou de 90 ms para 4 ms. No celular em rede rápida, p95 de feedback agregado caiu de 112 ms para 7 ms e p95 de conteúdo agregado foi de 219 ms para 273 ms. As 12 ocorrências de rolagem horizontal nesse perfil chegaram a zero. Perfis em rede simulada mais lenta em execução.
- O desktop com rede simulada mais lenta completou 282 amostras sem erro e abaixo de 1.000 ms. No celular com CPU 4× mais lenta, foram registrados dois timeouts iniciais na preparação do menu antes do clique medido, em Expedientes e Bloqueios. A segunda rodada do perfil móvel lento usa `aria-expanded` para confirmar a abertura da barra lateral e preserva os resultados da primeira rodada.
- A rodada intermediária encerrou com sete testes aprovados e o perfil móvel lento reprovado pelos dois timeouts. Na compilação seguinte, o indicador de navegação mantém o espaço visual e monta o SVG animado apenas quando há uma navegação ativa. A medição final foi iniciada pelo perfil mais restrito, seguida dos demais cenários em série para evitar concorrência de CPU. Os dois resultados ficam preservados em arquivos distintos.
- No perfil móvel de CPU 4× mais lenta, a versão final completou 282/282 navegações sem falha de preparação ou rolagem horizontal. Registrou p95 de feedback de 34 ms, p95 de conteúdo frio de 851 ms e aquecido de 438 ms, ainda acima da meta preferencial de 300 ms no cenário aquecido. Seis amostras frias passaram de 1.000 ms. Os outros perfis ainda serão consolidados antes do corte.
- A medição final aprovou oito testes, com 1.128 navegações pelos 47 destinos e 12 carregamentos iniciais. Houve 1.127 feedbacks até 100 ms. Em rede rápida, todos os casos aquecidos carregaram sob 300 ms, com p95 de 250 ms no desktop e 257 ms no celular. No perfil móvel mais lento, só 3/141 casos aquecidos chegaram a 300 ms. A mediana de conteúdo aumentou em relação à referência em todos os perfis, mesmo com a redução de chamadas na agenda (16 → 10), relatório executivo (32 → 19) e relatório financeiro (27 → 15).
- Em 390 px e rede rápida, o coletor viu seis transbordamentos ao voltar da renovação para a página inicial. Uma verificação dedicada a partir de Configurações não reproduziu o problema. Repetir a sequência exata da renovação antes do corte. Relatório por rota em `docs/DESEMPENHO_DASHBOARD_2026-12-03.md`.
- Repetido o percurso Renovação → Início em Chromium. A página montada ocupou 390 px em viewport de 390 px. O teste fica registrado em `tests/e2e/dashboard-overflow.local.spec.ts`. O sinal observado durante as transições permanece no relatório de desempenho.

## Corte preparado em 03/12/2026

- Novo backup público de corte salvo fora do OneDrive às 08:32, com hashes conferidos, e restaurado em `barber_cutover_20261203`. O pacote foi ensaiado novamente nessa cópia com rollback e com commit local. O histórico remoto conferiu exatamente com as 58 versões esperadas, e os hashes dos dez arquivos pendentes coincidem com os ensaiados.
- O check da revisão final voltou a passar (294 testes). A tabela por rota e o plano de impacto e recuperação foram disponibilizados antes da publicação. O próximo passo é versionar a revisão validada, aplicar apenas o pacote conferido, configurar os destinos públicos de recuperação e agendamento, conceder a conta administrativa autorizada e validar a correspondência GitHub/Vercel.

## Publicação aguardando autorização específica do banco

- Commit `b3914e13235f4e4bf01747a502a95a25bb6c718f` criado e confirmado na branch remota `codex/finalization-recovery-2026-12-02`. O índice passou na verificação de conteúdo sensível antes do commit. Os quatro arquivos avulsos preexistentes continuam fora da publicação.
- A revisão automática bloqueou a tentativa de aplicar as dez migrações ao Supabase principal por exigir autorização expressa para esse pacote em produção. O comando de escrita não foi executado. Foi solicitada autorização específica para as versões 202612020011–202612020019 e 202612030001.
- A promoção da `main` e o deployment dependem do banco compatível. Também aguardam o ponto de corte as configurações de recuperação/landing e a concessão da primeira conta administrativa.

### Reconferência do ponto de corte em 03/12/2026

- A última etapa efetivamente concluída foi o envio de `b3914e1` à branch de revisão. Consulta nova ao GitHub confirmou a branch nesse commit e a `main` em `c002c31`. O domínio de produção também confirmou `c002c31` no deployment READY `dpl_4aHhJXEmeLguenSQijjk3c36pcai`.
- Leitura do Supabase principal confirmou 58 migrações até `202612020010`, todas as tabelas públicas com RLS, zero administradores ativos da plataforma e zero organizações de demonstração. A Minha Barbearia tem licença ativa até 02/01/2027, dois proprietários ativos e 14 agendamentos.
- Conferidos novamente os hashes dos dez arquivos de migração e dos dois arquivos do backup de corte. O ensaio registrado terminou com 58 versões após rollback e 68 após o commit local. Nenhuma migração foi repetida nesta reconferência.
- Próximo passo depende da autorização de escrita solicitada para o pacote exato. Com a confirmação, verificar se o backup e o estado de produção ainda estão atuais antes de aplicar o pacote. Depois conferir a organização original, completar o provisionamento e as configurações e publicar a revisão compatível.

### Revisão local solicitada antes da publicação

- O usuário pediu para verificar o projeto antes de qualquer novo commit, push ou publicação no Vercel. A publicação e as alterações de configuração, licença e esquema de produção ficam suspensas durante esta revisão. O commit anterior `b3914e1` já estava na branch de revisão quando o pedido chegou. A `main` e o domínio de produção permanecem em `c002c31`.
- A revisão usa o banco funcional local, com dados fictícios e chamadas externas bloqueadas. As migrações já conferidas nesse banco devem ser preservadas.
- A compilação foi aberta em `http://127.0.0.1:3000` com as 68 versões já instaladas no Docker local. Três testes de conferência passaram, com Landing Page em 1440 e 390 px e login, persistência e logout no Chrome. O servidor ficou disponível para revisão. As credenciais fictícias continuam no arquivo local ignorado `.test-artifacts/local-stack/credentials.json`.

### Correções da nova auditoria em 03/12/2026

- O usuário confirmou que a consulta de tabelas públicas sem RLS retornou zero linhas e aprovou a rodada de correções. A análise das políticas continua necessária com RLS habilitada.
- A versão `202612030002` vincula a concessão e a listagem de acesso administrativo ao e-mail do Auth, limita o catálogo, protege notificações e reserva a fila de envios para o servidor. A busca de clientes usa argumentos SQL separados.
- A versão `202612030003` calcula o preço de serviços na agenda pelo catálogo, exige permissão de recebimento para pagamentos manuais, separa eventos do Mercado Pago de licenças administrativas e valida a elegibilidade de bônus de campanha. Apenas essas duas versões foram instaladas no banco local, que passou de 68 para 70 versões.
- As telas da agenda e da comanda foram ajustadas para explicar a origem do valor e o registro manual. O e-mail escapa conteúdo de texto e a IA devolve resultados em blocos próprios do provedor, com validação de argumentos e dados limitados à sessão.
- A versão `202612030004` fecha o acesso direto a regras, campanhas e destinatários que alimentam a fila de notificações. Foi a única migração aplicada na segunda verificação do banco local, que passou a 71 versões.
- A compilação local e `npm run check` passaram com 301 testes em 51 arquivos. A rota pública `/planos` consulta o catálogo a cada acesso, com uma consulta ao Supabase local, para refletir imediatamente mudanças de publicação. A sessão no Chrome usa dados fictícios e bloqueia dependências externas.
- A primeira sessão de navegador aprovou 33 de 36 cenários. Três cenários financeiros procuravam o rótulo existente “Forma de Pagamento”. O rótulo foi restaurado e recebeu uma explicação sobre confirmar o recebimento antes do registro manual.
- O monitor local retornava HTTP 503 porque consultava uma tabela protegida com a sessão anônima. A verificação agora consulta o banco por meio do servidor e verifica o serviço de login, com resposta pública limitada ao estado e à latência. A nova compilação está disponível no endereço local para a segunda sessão no Chrome.
- A revisão das consultas restantes padronizou a representação de termos com pontuação em leads, produtos, fornecedores, contas a pagar e tarefas. A checagem interna de duplicidade no CRM usa a mesma codificação. A mudança preserva os filtros de organização e conta com a [gramática oficial do PostgREST](https://docs.postgrest.org/en/stable/references/api/url_grammar.html).
- A segunda sessão no Chrome aprovou os 37 cenários funcionais. Depois da revisão dos filtros, a nova compilação e `npm run check` passaram novamente com 301 testes. No Chrome, a compilação final aprovou mais uma rodada de nove cenários comerciais, incluindo busca com vírgulas, aspas e parênteses, e quatro perfis de carregamento inicial. Nas 12 amostras locais do dashboard, o maior LCP foi 1.072 ms, o maior CLS foi aproximadamente 0,0095 e o maior INP sintético observado foi 32 ms.
- O banco local registra 71 versões até `202612030004` e zero tabelas públicas com RLS desativada. O monitor da compilação final respondeu HTTP 200 com banco e autenticação disponíveis. A revisão permanece disponível em `http://127.0.0.1:3000/dashboard`. Git permanece em `b3914e1`, com as correções na cópia local e sem publicação.
- Antes da publicação autorizada, verificar a compatibilidade do esquema atual e das alterações administrativas em produção, revisar itens antigos ainda pendentes na fila, conferir limites e expiração do Supabase Auth e validar a revogação ou a rotação das credenciais históricas e dos segredos presentes no ZIP original. O ensaio local usa integrações externas bloqueadas.

### Retomada das verificações de entrega em 03/12/2026

- O GitHub confirmou a `main` em `c002c31` e a branch de revisão em `b3914e1`. O Vercel confirmou o mesmo identificador de deployment anteriormente verificado, em estado READY para produção.
- Uma transação somente leitura no Supabase principal confirmou a lista exata das 58 migrações de referência, zero tabelas públicas sem RLS, zero demonstrações, dois proprietários ativos, 14 agendamentos e licença ativa até 02/01/2027. Na consulta, havia zero registros na fila pendente ou disponíveis para reenvio e zero superadministradores ativos.
- Os hashes dos dois arquivos do backup privado e das dez migrações já ensaiadas coincidiram com os manifestos existentes. Uma cópia isolada do ensaio de 68 versões recebeu apenas as três versões novas. O rollback manteve 68 e a aplicação local produziu 71, com as versões exatas. A licença, os vínculos, os agendamentos, clientes, pedidos, pagamentos e notificações comparados mantiveram os mesmos hashes. A cópia de ensaio e a evidência privada ficam fora da publicação. O backup cobre esquema e dados públicos. Auth e Storage ficam fora da cópia.
- A configuração hospedada do Auth confirmou e-mail obrigatório, expiração de 3.600 segundos, oito dígitos para OTP e limite de verificação configurado em 30. A lista de retornos adicionais está vazia. A compilação local aprovou quatro testes no Chrome, incluindo recuperação pelo Mailpit, convite, vínculo suspenso e troca de empresa.
- A chave `service_role` do `.env.local` no ZIP inicial pertence ao projeto principal e coincide com a chave legada retornada no inventário de gerenciamento do Supabase. A coincidência foi confirmada sem usar a chave exposta para acessar a aplicação. O Vercel lista variáveis de Resend e cron, cujos valores aparecem mascarados no export do ZIP. Os tokens OIDC do ZIP estavam vencidos. O QA antigo não apareceu na conta consultada. A listagem por si só não distingue exclusão do projeto de falta de acesso.
- O Vercel confirmou o SHA `c002c31` para o deployment READY da `main`. `NEXT_PUBLIC_BARBER_SLUG` continua ausente em Production. A sequência revisada de rotação, configuração do Auth, reconciliação e publicação está em `docs/PUBLICACAO_FINALIZACAO_2026-12-03.md`. As 13 versões pendentes foram ensaiadas na cópia ao longo das duas rodadas. A publicação continua aguardando a revisão do usuário e autorização para as alterações hospedadas.

### Acabamento da barra de rolagem na prévia

- O menu lateral ganhou trilho escuro e controle arredondado em tom dourado. A alteração usa as cores existentes do dashboard. A compilação e a prévia locais foram atualizadas. No Chrome a 390 px, a barra ocupou 10 px, a rolagem com a roda funcionou, a tela coube na largura disponível e o modo de alto contraste manteve a barra nativa.

### Paleta do dashboard da barbearia

- O dashboard local agora usa azul nos controles principais e na navegação ativa, prata nos rótulos e na barra lateral, e fundo preto com cartões em grafite azulado. A paleta também alcança os diálogos do dashboard. As cores de alerta mantêm sua função. A alteração é limitada à área ilustrada pelo usuário e à prévia correspondente.
- A compilação local passou. No Chrome, a tela de Produtos foi conferida em larguras de 1.280 e 390 px, com menu rolável e contraste de 5,92:1 no botão “Novo Produto”. A prévia foi atualizada sem commit, push ou publicação.

### Avisos transacionais por WhatsApp

- A confirmação de agendamento, o lembrete por horário e o aviso de vencimento por ciclo passaram a usar modelos da Meta e autorização explícita. A configuração orienta o cadastro dos modelos e a equipe pode revogar avisos de reservas públicas. A migração `202612030005` amplia o pacote local de revisão.
- A fila revalida autorização e agendamento antes de enviar. O Supabase Cron precisa ser ativado no ambiente hospedado, com o segredo rotacionado, e a entrega precisa ser confirmada com um número de teste. O roteiro está em `docs/WHATSAPP_AVISOS.md`.
- O banco funcional local chegou a 72 versões. Na cópia de ensaio, o rollback manteve as 71 versões anteriores, as rotinas ficaram restritas ao servidor e nenhuma configuração antiga foi ativada automaticamente.
- A verificação completa passou com 304 testes, e 13 cenários passaram no Chrome, incluindo o cadastro dos três modelos e a revogação em uma reserva pública. A compilação final e o teste direcionado do histórico também passaram. A prévia local foi atualizada com a Meta simulada. A rodada ficou sem commit, push, implantação ou envio real.

### Retomada das três pendências de publicação

- O GitHub confirmou a `main` em `c002c31` e a branch de revisão em `b3914e1`. O Supabase principal confirmou as 58 versões da linha de base, nenhuma tabela pública sem RLS e a barbearia original com dois proprietários ativos, 14 agendamentos e licença ativa até 02/01/2027.
- O backup atualizado do esquema e dos dados públicos foi guardado com ACL restrita e hashes SHA-256 verificados. A restauração em outro Postgres local passou. O pacote único das 14 migrações manteve 58 versões após rollback e chegou a 72 após aplicação na cópia. A conferência preservou a licença, proprietários, agendamentos, clientes, reservas públicas e notificações existentes da barbearia original.
- O Supabase Auth agora tem a URL exata de retorno de recuperação de senha. A comparação posterior confirmou a configuração aplicada e a URL principal preservada. A validação do e-mail e da página em produção depende da publicação do código.
- A conta autorizada para o primeiro superadmin tem e-mail confirmado e perfil no Supabase. O roteiro atualizado para as 72 versões provisionou uma conta fictícia com auditoria e reverteu a operação em ensaio. A concessão real fica para o corte.
- O Supabase lista chaves publishable e secret e as duas chaves legadas. O painel do Vercel pediu login. A rotação dos segredos, a configuração do slug e a publicação continuam pendentes. Nenhuma migração foi aplicada em produção nesta retomada e o Git local segue sem commit novo ou push.

### Configuração do Vercel após o login

- A sessão autenticada confirmou que `barber-on-studio` está vinculado a `Binhu01/BarberOnStudio` e que a produção continua em `c002c31`. Os arquivos públicos da página de login confirmaram o mesmo projeto Supabase do ensaio.
- O Vercel confirmou `NEXT_PUBLIC_BARBER_SLUG=minha-barbearia` e `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` em Production. As duas variáveis estão disponíveis para a próxima compilação. Nenhuma implantação foi acionada.
- A chave `service_role` legada e as entradas de Resend e `CRON_SECRET` ainda aparecem no projeto. O Resend pediu login para continuar a troca da chave de e-mail. A revogação será feita após instalar e validar as substitutas, com conferência dos ambientes e dos consumidores legados.

### Diagnóstico de e-mail após o login no Resend

- A conta do Resend abriu com uma chave `RESEND_API_KEY` de acesso total marcada como sem atividade e zero domínios verificados. A correspondência entre essa chave e a variável protegida no Vercel não pôde ser confirmada. A revisão do ZIP mostrou a mesma marca de mascaramento nos campos de Resend, cron e URL do Supabase do export. A evidência de exposição confirmada se refere à `service_role` do `.env.local`.
- O painel do Supabase Auth mostrou SMTP personalizado desativado. A recuperação de senha chama o Supabase Auth diretamente. A rotina de notificações, por sua vez, usa a integração Resend da organização ou a chave do Vercel e adota `noreply@barberon.com.br` quando o remetente não é configurado. O domínio tem DNS delegado à Cloudflare. A administração do domínio permanece sem confirmação.
- O envio para clientes depende de confirmar o domínio de envio, verificá-lo no Resend e então instalar uma chave com permissão de envio. O SMTP do Supabase precisa ser configurado para os e-mails de autenticação. Nenhuma chave foi gerada, revogada ou usada para enviar mensagens nesta conferência.

### Domínio de envio e preparação da rotação

- O painel Domains do Vercel confirmou somente `barber-on-studio.vercel.app` neste projeto. Esse endereço pode continuar como URL do site. A verificação do remetente no Resend requer um domínio de envio com DNS administrado pelo responsável. O SMTP padrão continua em uso até a escolha e verificação desse domínio.
- A consulta somente leitura encontrou três agendamentos internos ativos no Supabase, nenhum ligado ao cron da aplicação ou com marcador de chave administrativa, nenhuma integração Resend ativa e fila sem itens a processar. O Vault está habilitado e `pg_net` ainda precisa ser habilitado para o agendador hospedado do WhatsApp. O endpoint público de assinatura publicou uma chave assimétrica EC.
- A sessão local de API do Vercel retornou 403 na consulta de conta e projeto. A sessão do navegador funcionou. Foram deixados prontos o formulário da chave exclusiva `barberon_vercel_production` no Supabase e o formulário Secret `SUPABASE_SECRET_KEY` em Production no Vercel para preenchimento manual. A chave legada continua ativa. A revogação depende da validação da substituta após a publicação autorizada.

### Conferência do redeploy com a nova chave

- O Supabase confirmou a chave exclusiva `barberon_vercel_production`. O Vercel mostrou `SUPABASE_SECRET_KEY` do tipo Secret em Production e o redeploy feito pelo usuário como Ready, com o domínio de produção e o commit `c002c31`.
- A página inicial, o login e a agenda pública da barbearia original responderam HTTP 200. A agenda exibiu o seletor de serviços a partir de leituras com o cliente administrativo. O código implantado dá preferência a `SUPABASE_SECRET_KEY`. A chave publicável nova apareceu nos arquivos públicos do login. Nenhuma credencial foi exibida e nenhuma reserva ou mensagem foi criada.
- O monitor `/api/health` retornou HTTP 503 porque a versão publicada usa o cliente anônimo para consultar `organizations` e recebeu permissão negada. A correção já validada localmente faz a sondagem administrativa no servidor. Preview ainda tem somente as variáveis legadas do Supabase e precisa ser conferido antes de desligá-las. O redeploy não levou as correções locais nem as migrações ao ar.

### Conferência das prévias hospedadas e da revisão local

- A implantação Preview mais recente no painel é da branch `qa/barber-on-e2e`, com commit `edc0de1`. O Vercel mostrou Standard Protection com autenticação ativa. Uma visita anônima à prévia recebeu redirecionamento para o login do Vercel. A sessão do painel abriu a tela de login da aplicação. O inventário do Supabase mostrou o BarberOn principal e nenhum projeto BarberOn QA acessível. O banco usado por cada prévia antiga não foi comprovado.
- A consulta somente leitura no Supabase confirmou que as 58 versões são idênticas ao histórico-base do manifesto. Os 14 arquivos pendentes mantêm os hashes do ensaio. A licença segue ativa, com dois proprietários ativos, 14 agendamentos, nenhuma tabela pública sem RLS, fila vazia e nenhum superadmin ativo. O GitHub segue com `c002c31` na `main` e `b3914e1` na branch de revisão. A prévia local respondeu com banco e Auth disponíveis.
- Falta decidir se a prévia antiga de QA pode sair de uso ou se deve ser migrada para um banco isolado. A chave legada continua ativa. A autorização anterior para revisão local segue em vigor para commit, push e deploy do código novo.

### Encerramento do ambiente BarberOn-QA

- O usuário confirmou que excluiu o projeto Supabase BarberOn-QA por não precisar mais dele. A revisão continua no ambiente funcional local com dados fictícios. A existência de deployments antigos no Vercel não indica que o projeto QA ainda exista.
- O painel do Supabase principal mostra ECC P-256 como chave de assinatura atual e HS256 como chave anterior, substituída há 20 dias conforme a interface. O painel ainda oferece desativar as chaves de API legadas em conjunto. A desativação precisa levar em conta eventuais clientes móveis já distribuídos ou integrações externas que ainda usem essas credenciais. Após desativar as chaves legadas, o próximo passo da rotação é revogar a assinatura HS256 anterior e repetir as verificações do site. Nenhuma credencial ou implantação foi alterada nesta conferência.

### Validação do login antes da desativação das chaves legadas

- O usuário confirmou que a barbearia usa somente o site do Vercel e apresentou a tela autenticada da organização Minha Barbearia com o papel Proprietário após testar o login. A consulta agregada dos logs das últimas 24 horas encontrou 360 eventos da API e nenhum indicador típico de cliente móvel. Os logs não registram o cabeçalho `apikey` e não identificam a credencial usada em cada evento.
- A desativação das chaves `anon` e `service_role` no projeto principal permanece como intervenção manual. Depois dela, repetir o login e a leitura do site e da agenda. A assinatura JWT antiga é revogada em uma ação separada.

### Validação após desativar as chaves de API legadas

- O usuário desativou as chaves legadas `anon` e `service_role` pelo painel do Supabase principal. A captura do painel confirmou a operação. No domínio de produção, página inicial, login e agenda pública da organização original responderam HTTP 200. A agenda exibiu o seletor de serviços e o login ainda usa a chave publicável moderna. Nenhuma reserva foi criada durante a verificação.
- O monitor `/api/health` continuou retornando HTTP 503 pela mesma falta de permissão na sondagem anônima do commit `c002c31`. Falta repetir o login autenticado com as chaves de API desativadas e revogar a assinatura anterior HS256 no Supabase. A assinatura atual ECC P-256 deve permanecer em uso.
- O usuário confirmou que o painel voltou a abrir normalmente depois da desativação. A revogação da assinatura anterior continua pendente.

### Rotação das chaves legadas concluída

- O usuário revogou a assinatura anterior no Supabase principal. Após recarregar o painel, `HS256 (Shared Secret)` apareceu em `Revoked keys` e `ECC (P-256)` em `Current`. O endpoint público de chaves de autenticação respondeu HTTP 200 com ES256.
- Depois da revogação, a página inicial, a tela de login e a agenda pública voltaram HTTP 200. A página inicial apontou para a organização original e a agenda mostrou o seletor de serviços. O login autenticado foi confirmado pelo usuário após desativar as chaves de API e antes da revogação. A rodada posterior à revogação verificou somente páginas públicas.
- O endpoint `/api/health` manteve o HTTP 503 já conhecido da sondagem anônima de `organizations`. O código corrigido continua na prévia local. As 14 migrações, o primeiro superadmin, o domínio de envio do Resend, a troca de credenciais do cron e a publicação permanecem no plano de entrega.

### Versão local preparada para a entrega

- `npm run check` aprovou a geração de tipos, TypeScript web e mobile, lint e 304 testes. O Chrome aprovou 14 cenários de licenciamento administrativo, landing page, cadastro, login, agenda pública e integrações simuladas. O monitor da prévia local também passou.
- A lista privada da entrega inclui as alterações da aplicação e as 14 migrações com os hashes do ensaio. Os arquivos avulsos e os artefatos privados ficaram fora da lista. A triagem de padrões de credenciais nos arquivos selecionados não retornou correspondências.
- O banco principal continua com as 58 versões esperadas, licença ativa, dois proprietários e 14 agendamentos da organização original. A fila estava vazia. O usuário foi consultado sobre o domínio de envio e a aprovação de publicação após a revisão local. A produção foi consultada em leitura e o índice do Git ficou intacto.

### Envio autorizado da branch de revisão

- O usuário autorizou commit e push para o GitHub e solicitou verificar o Resend em seguida. O destino é a branch `codex/finalization-recovery-2026-12-02` de `Binhu01/BarberOnStudio`, cuja implantação automática está desabilitada. A preparação preserva a `main`, o deployment atual e as 58 migrações instaladas em produção.
