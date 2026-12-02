# Correções da auditoria — revisão local

Data: 01/12/2026; revisão ampliada em 02/12/2026. Referência: auditoria técnica de 30/11/2026, com 26 achados (5 críticos, 15 altos e 6 médios).

As correções de código e dezoito migrations corretivas estão preparadas no workspace para revisão. Não houve commit, push, publicação no GitHub/Vercel, execução de migration em produção ou envio de mensagens a clientes. Os testes usam PostgreSQL isolado em memória, por PGlite, e Supabase local em Docker para os fluxos pelo navegador.

**Esta entrega não encerra todos os riscos no ambiente publicado.** Revogação de credenciais, reconciliação do histórico do banco existente e testes com provedores e dispositivos continuam pendentes. As alterações SQL ainda não protegem o banco remoto, pois não foram aplicadas nele.

## Resultado das verificações

| Verificação | Resultado observado |
| --- | --- |
| Build web / TypeScript | `npm run local:build` aprovado com o banco local, incluindo a checagem TypeScript do Next.js. |
| Regressões Vitest | 166 testes aprovados em 28 arquivos. Incluem schemas, identidade, criptografia, webhooks, exportação Excel, autorização de IA, regras SQL, isolamento de empresas, criação financeira transacional, profissionais de comandas, cache público, isolamento da prévia, preparação do ambiente funcional local e ausência de padrões literais de credenciais nos fontes distribuídos. |
| Chrome / Playwright / PostgreSQL local | 10 testes aprovados: quatro verificações públicas, quatro fluxos autenticados em desktop/celular, navegação em 88 rotas e uma verificação com cinco disputas financeiras simultâneas no PostgreSQL. Login e gravações somente no banco local, com dados fictícios. |
| Histórico SQL vazio | 50 migrations executadas no PostgreSQL isolado; 50 versões distintas. |
| Catálogo de permissões | As 71 permissões literais usadas nas ações existem no banco reconstruído. |
| ESLint | 0 erros e 0 avisos. Antes: 399 erros e 141 avisos. |
| TypeScript mobile | Aprovado separadamente em `apps/mobile`. |
| Bundle Android | Exportação Expo/Hermes concluída: aproximadamente 6,1 MB, gerado novamente após a refatoração. Não equivale a APK, teste em dispositivo ou publicação em loja. |
| npm audit web | 0 vulnerabilidades reportadas na verificação desta entrega. |
| npm audit mobile | 0 vulnerabilidades reportadas na verificação desta entrega. |

Os 71 avisos remanescentes foram resolvidos: variáveis sem uso foram removidas preservando chamadas necessárias, os formulários passaram a usar useWatch, a navegação interna foi ajustada e imagens passaram a usar o componente do Next.js. Nenhuma regra foi desativada para ocultar avisos. O lint agora reprova qualquer aviso. A configuração Vitest foi convertida para ESM explícito, removendo o aviso de carregamento futuro.

## Refatoração complementar — cinco pontos resolvidos

1. **Permissões:** falhas na consulta de papéis, permissões ou exceções individuais interrompem a autorização. Uma falha de consulta não transforma uma proibição individual em permissão. Há regressões para erros de consulta, grants e denies.
2. **Cobrança:** o estado de cada pagamento SaaS tem identidade própria, independente da notificação. Repetições e estados terminais são reconhecidos; um pagamento antigo não reduz um período renovado nem um estorno antigo pausa um período posterior já pago. Webhook e reconciliação usam a mesma transação SQL.
3. **Suporte administrativo:** seis scripts foram refeitos com um módulo comum. Eles exigem IDs por ambiente, verificam usuário existente no Auth, usam o papel EMPLOYEE e não fabricam perfis. Importar os scripts em testes não executa operações administrativas. Nenhum desses scripts foi executado contra banco remoto.
4. **Tipos e contratos:** geração local reproduzível cobre 111 tabelas, 17 views e 140 funções. Clientes web/mobile e RPCs usam o schema gerado. Consultas legadas, campos incorretos e resoluções paralelas de organização foram reconciliados. Criação de empresa/proprietário e ativação inicial são transacionais; uma assinatura existente não é reativada pelo onboarding. Os relatórios usam campos reais, inclusive datas de fechamento e contadores de IA.
5. **Qualidade:** zero erros e zero avisos de lint, com falha automática se qualquer aviso reaparecer. O comando npm run check verifica tipos gerados, TypeScript web/mobile, lint e testes; o workflow local também confere deriva do schema. Nada foi enviado ao GitHub.

A renovação de assinaturas de clientes também foi consolidada em uma rotina transacional: os dois pontos de entrada usam a mesma lógica, recebem a organização ativa e não geram outro recebível do mesmo período. A expiração passou a usar um tipo de histórico aceito pela tabela. Registros de cobrança automática permanecem em aberto até haver pagamento.

O cliente SSR Supabase foi atualizado para uma versão compatível com o SDK instalado, e cross-spawn recebeu a correção indicada pelo npm. As respostas que renovam cookies de autenticação recebem Cache-Control privado e sem armazenamento. Um cache antigo do Turbopack causou falha no processo de CSS; ele foi preservado em .test-artifacts e a compilação foi validada com cache novo.

### Comandos de manutenção local

- npm run check — valida tipos, lint e testes sem alterar o banco remoto.
- npm run db:types — reconstrói o schema em PostgreSQL isolado e regenera os tipos.
- npm run db:types:check — detecta diferenças entre migrations e tipos versionáveis.
- npm run preview:local — abre a prévia visual sem conexão ao Supabase remoto.

Os scripts de suporte leem ORG_ID, ADMIN_USER_ID e TEST_BARBER_USER_ID conforme sua finalidade. setup_admin também exige ORG_NAME e ORG_SLUG. Os valores de exemplo permanecem vazios; para uso futuro, configurar apenas alvos explícitos de homologação.

A revisão final também tipou os adaptadores de notificação. O adaptador de e-mail passou a consultar config_encrypted, validar/descriptografar a configuração no servidor e usar RESEND_FROM_EMAIL. Uma consulta com erro ou um segredo legado não provoca envio pela conta global. Novas configurações de integração são criptografadas, e a Data API autenticada não pode ler a tabela de segredos. Seis regressões com fetch e Resend simulados cobrem esses casos; não houve envio de e-mail real.

## Ambiente funcional local e ícones

Com autorização explícita do usuário, foram instalados WSL e Docker Desktop. O instalador não indicou necessidade de reinicialização; nenhuma reinicialização foi executada. O Supabase local usa o projeto independente `barber-on-functional-local`, na pasta ignorada `.test-artifacts/local-stack`, sem o vínculo do projeto remoto. As 50 migrations foram aplicadas também no PostgreSQL desse ambiente, com Auth, API e armazenamento locais.

Os comandos `local:start`, `local:dev`, `local:status`, `local:seed`, `local:migrate`, `local:build` e `local:stop` estão documentados no README. O dashboard real está em `/dashboard`, com login verificado pelo Supabase e sem bypass de autenticação. Credenciais de teste e chave de criptografia são geradas localmente, fora dos arquivos distribuídos. O lançador força endpoints locais e limpa variáveis externas herdadas. No ambiente funcional de desenvolvimento, bloqueia e-mail, WhatsApp, IA e chamadas externas de cobrança. Não inicia Edge Functions de pagamento. A compilação também usa endpoints locais e variáveis externas limpas.

Verificações pelo Chrome com o backend local:

- Login e logout reais; 14 páginas principais abriram com HTTP 200 e sem exceções JavaScript. Cadastro de cliente pelo formulário permaneceu após recarregar.
- Caixa aberto com fundo fictício de R$ 100; comanda criada, item de R$ 35 adicionado e finalizado como Pix manual. No banco: uma parcela de pagamento, recebível com R$ 35 recebidos, caixa fechado e diferença zero. Nenhuma cobrança foi enviada a um provedor.
- Agendamento criado com cliente, profissional e serviço; detalhe permaneceu disponível após recarregar. Os testes usaram dados fictícios e fuso America/Sao_Paulo.
- Dashboard verificado em 1440 e 390 pixels, sem overflow horizontal. A navegação também revelou uma chave React repetida no submenu Configurações, que foi corrigida.

Esses resultados confirmam os fluxos descritos; abrir uma página não valida todas as ações daquele módulo. Os botões financeiros legados identificados nessa inspeção foram implementados e verificados na revisão complementar descrita abaixo.

Os ícones antigos tinham apenas 1 pixel. A logo existente foi usada no SVG da aba e exportada para um ICO com seis resoluções, PNGs de 192/512 pixels, Apple Touch Icon e ícone maskable. O cache do service worker recebeu nova versão para atualizar os arquivos. O conteúdo da marca foi preservado.

Evidências locais: `.test-artifacts/local-stack/functional-check.json`, `.test-artifacts/local-stack/operational-flow.json` e capturas em `.test-artifacts/preview`. Nenhum commit, push ou deploy foi realizado.

## Cancelamento direto na agenda

O cartão de agendamento envolvia os botões e modais em um link de detalhes. O clique no campo do motivo podia ativar a navegação do cartão. O link agora envolve somente as informações do agendamento; cancelar e remarcar são ações independentes. Os modais usam o componente de diálogo existente, com foco no campo, navegação por teclado e rótulos acessíveis. Após confirmar, `router.refresh()` atualiza a lista atual sem recarregar o documento inteiro.

Dois testes Playwright optativos, em 1440 e 390 pixels, validam abertura dos detalhes pelo cartão, edição do motivo sem redirecionamento, motivo obrigatório, desistência sem cancelamento, abertura da remarcação e fechamento por Escape, cancelamento confirmado na própria lista e persistência do motivo após consultar/recarregar os detalhes. Os testes alteram somente agendamentos fictícios criados no banco local pelo próprio teste. TypeScript e lint dos arquivos alterados foram aprovados. Nenhuma alteração em produção.

## Pendências do dashboard resolvidas

1. **Isolamento de clientes por empresa:** `requireOrganizationPermission` devolve a mesma organização cuja permissão foi verificada pela função SQL `has_permission`. Um cookie de empresa com vínculo suspenso não desvia consultas ou gravações. Todas as consultas e alterações de clientes incluem a organização autorizada; estatísticas rejeitam uma organização diferente enviada pelo chamador. Erros de sessão ou de consulta de permissões interrompem a operação.
2. **Financeiro:** Nova Conta, Novo Recebível e Nova Despesa abrem formulários com validação, erros visíveis e proteção durante o envio. O recebível permite buscar clientes ativos da empresa, incluindo registros fora da lista inicial. Recebíveis e despesas começam em aberto; criar o registro não executa cobrança ou pagamento. A migration `202612010014_atomic_financial_account.sql` grava conta, saldo inicial e auditoria na mesma transação, com repetição segura do identificador da solicitação. Foi aplicada somente ao banco local.
3. **Profissional da comanda:** o seletor lista vínculos ativos da empresa. O servidor verifica novamente a empresa, situação e papel do profissional antes de criar a comanda.
4. **E-mail opcional:** valores vazios ou somente com espaços são normalizados para `null`; endereços inválidos continuam rejeitados. O formulário também encerra o estado de envio quando uma ação falha.
5. **Ações da agenda:** lista e detalhes usam o mesmo componente de cancelamento e remarcação. Os modais preservam o foco e atualizam os dados com `router.refresh()`, sem recarregar o documento inteiro. A remarcação converte o horário escolhido em um instante ISO com fuso, valida que o término é posterior ao início e preserva o identificador do agendamento e seu histórico.

A revisão final restringiu o service worker a uma lista de arquivos públicos e aos recursos estáticos do Next.js. Páginas, navegações, respostas da API e conteúdo autenticado não são mais armazenados nem recuperados pelo cache offline. A ativação remove o cache anterior. Cinco regressões verificam os limites desse cache e sua limpeza.

Os testes optativos `dashboard-workflows.local.spec.ts`, em 1440 e 390 pixels, exercitam os cadastros e conferem sua persistência no PostgreSQL local, simulam uma empresa com vínculo suspenso e verificam a atribuição do profissional. A versão desktop também confirma remarcação e cancelamento pelos detalhes sem navegação completa. As empresas auxiliares dos testes são removidas por identificador, slug e proprietário; os dados fictícios da empresa local ficam disponíveis para revisão. Integrações externas e operações no ambiente publicado continuam fora dessas verificações.

## Revisão ampliada do projeto — 02/12/2026

Os cinco bugs apontados na revisão anterior foram corrigidos e receberam regressões. A busca de funcionários aplica os filtros antes de paginar e devolve o total filtrado, inclusive em páginas vazias. O detalhe profissional respeita a relação de um único perfil por vínculo.

As consultas de equipe verificam permissões específicas. O resumo não consulta auditoria sem audit.view. Suspensão, reativação, remoção, convites e alteração de exceções individuais respeitam a hierarquia. A substituição de permissões de papéis e membros valida o conjunto inteiro e grava os dados e a auditoria na mesma transação; falhas preservam a configuração anterior. O hash de convite deixou de integrar a listagem.

Resumo financeiro e saldo de conta usam agregações SQL, sem depender do teto da Data API. Uma função comum percorre todas as páginas das consultas que calculam totais ou devolvem listas completas, incluindo relatórios e o resumo mobile. Uma página com erro interrompe o cálculo. Os filtros incluem todo o último dia e usam o fuso configurado da barbearia; parcelas avançam por dias do calendário. Os testes cobrem mais de 1.000 lançamentos, virada do dia UTC, último dia do mês, ano bissexto e horário de verão histórico.

Cancelamento financeiro exige edição e trava o registro ao verificar pagamentos. Alocações travam pagamento e destino, rejeitando registros cancelados, pagamentos estornados, direção incompatível e valores acima do saldo. Transferências travam ambas as contas em ordem constante antes de verificar fundos. Arquivamento e novos lançamentos compartilham o bloqueio da conta. Uma proteção no banco impede também arquivar com saldo pela edição direta, inclusive um centavo. Cinco disputas simultâneas foram exercitadas em conexões PostgreSQL separadas, em uma empresa fictícia removida ao final.

Lista e detalhe de agendamentos compartilham consulta e transformação de dados; a lista não trunca mais o período em 200 registros. Foram preservados preços iguais a zero, nomes de clientes e horários no fuso da organização. Agenda Pública, Assinaturas, Fidelidade, Recorrências e Reativar passaram a usar somente a estrutura do dashboard fornecida pelo layout. Foram removidas consultas repetidas de perfil e contexto, a consulta duplicada na troca de empresa e tratamentos redundantes após centralizar a paginação. Seis gerenciadores atualizam os dados com router.refresh().

Na Agenda Pública, a leitura do endereço ficou consistente entre servidor e navegador, eliminando a falha de hidratação. O link respeita o public_slug configurado, a cópia informa erros e a gravação preserva antecedência mínima zero. Há regressões para hidratação e envio desse valor.

A IA usa a organização ativa verificada. A exclusão de conversa valida proprietário e empresa antes de acionar a cascata do banco, sem apagar mensagens antecipadamente por um identificador recebido do cliente. Conversas novas são criadas no primeiro envio, sem gravar durante renderização ou pré-carregamento. O endpoint é o único gravador da resposta do assistente; o histórico recente fica cronológico e inclui a mensagem atual uma vez. O envio exige ai.manage, verifica a mensagem salva e informa falhas de persistência ou interrupção do stream. Abrir uma conversa por ID não depende das 50 conversas recentes da listagem. A validação usou provedor simulado, sem chamadas externas.

No mobile, erros de consulta chegam à interface. A troca de conta limpa o cache, respostas atrasadas após logout são descartadas, a organização selecionada precisa pertencer à sessão e a consulta de vínculos pode ser repetida depois de falhar. Três testes de componentes cobrem esses cenários. O Metro inclui o utilitário compartilhado de paginação; a exportação Android passou com essa configuração, sem instalar novas dependências.

As migrations novas desta rodada são 202612010015, 202612010016, 202612020001 e 202612020002. O histórico contém 50 versões únicas e o schema gerado cobre 111 tabelas, 17 views e 140 funções. As quatro migrations foram executadas somente na instância local. Nenhum commit, push, publicação ou alteração no banco de produção foi realizado.

A verificação de navegação cobre 88 rotas do proprietário local e confere hidratação, erros de execução e uma única estrutura lateral. Ela exclui administração da plataforma, diagnósticos desativados, páginas parametrizadas e o formulário de recebimento que exige uma ordem de compra existente. Abrir essas rotas não equivale a executar todas as operações de cada módulo. Pagamentos, e-mails, WhatsApp e IA externos, bem como execução em aparelho físico, continuam fora desta validação. As pendências operacionais do ambiente publicado descritas no início deste relatório permanecem separadas das correções locais.
