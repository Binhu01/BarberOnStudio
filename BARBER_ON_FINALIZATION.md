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
