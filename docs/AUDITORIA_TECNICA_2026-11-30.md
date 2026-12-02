# Auditoria técnica do Barber-On

Data: 30 de novembro de 2026, America/Sao_Paulo.

O projeto compila para produção, mas contém falhas críticas de autorização e exposição de dados. Recomendo corrigir os itens críticos antes de ampliar o uso em produção. O funcionamento visual ou um build aprovado não demonstra isolamento entre organizações nem integridade financeira.

Foram registrados **26 achados: 5 críticos, 15 altos e 6 médios**. As gravidades refletem o impacto técnico potencial no código entregue; não representam incidentes comprovados na implantação.

## Escopo e evidências

A referência é o arquivo `youthful-maxwell-7cebc1.zip`, com SHA-256 `C688F46C718AE45470F10D394FC33B3C2E00654E935F12C762F2CB4286561649`. Os 379 arquivos de aplicação, configuração e Supabase comparados com o workspace foram idênticos. O commit local de referência é `5b454ec`, acompanhado das alterações locais que já existiam.

O inventário encontrou 287 arquivos TypeScript/TSX em `src`, aproximadamente 63.954 linhas, 123 páginas, 11 Route Handlers, 12 arquivos no código mobile, 32 migrations e duas Edge Functions. A avaliação abrangeu autenticação, autorização, isolamento entre organizações, RLS, RPCs, agendamento, caixa, pagamentos, notificações, IA, configuração, dependências e testes. Foram usados análise estática, compilação, testes existentes e reproduções locais com dependências simuladas.

Os achados de SQL descrevem o comportamento definido pelos arquivos entregues. O esquema e os privilégios efetivamente instalados no Supabase de produção não foram consultados. Uma auditoria da implantação ainda precisa comparar migrations, grants, políticas e logs com o ambiente real. Não foram executados pagamentos, alterações de permissões ou criação de agendamentos em produção.

## Verificações executadas

| Verificação | Resultado | Interpretação |
| --- | --- | --- |
| Comparação ZIP e workspace | 379 arquivos iguais | O workspace representa o código auditado do ZIP. |
| TypeScript web | Aprovado | `tsc --noEmit --incremental false`, código de saída 0. |
| Build de produção | Aprovado | `npm run build` no Next.js 16.4.6; aviso de depreciação de `middleware`. |
| Testes unitários | 35 aprovados em dois arquivos | Cobrem schemas de compras e billing. Não cobrem os fluxos críticos encontrados. |
| ESLint do repositório | 399 erros e 141 avisos | 86 arquivos com erros. Web: 365 erros; mobile: 10; demais arquivos: 24. |
| TypeScript mobile | Reprovado | Erros de sintaxe em nove arquivos e dependência local de configuração Expo ausente. |
| Dependências via npm audit | 11 entradas vulneráveis | Uma alta e dez moderadas; parte das entradas representa propagação da mesma vulnerabilidade transitiva. |
| Playwright existente, três testes de navegação | Interrompido antes de navegar | Falta o Chromium headless esperado pela instalação do Playwright. |
| Chrome instalado, servidor local de produção | Duas verificações aprovadas | Formulário de login visível e dashboard sem sessão redirecionado ao login. |
| Página inicial no Chrome | Inconclusiva | A navegação aguardando `networkidle` excedeu 30 segundos. A causa não foi isolada. |
| Reproduções locais de segurança e negócio | Problemas confirmados | Cabeçalho forjado preservado; ativação de assinatura sem identidade; verificação de assinatura incompatível; total de comanda não finito; conflito de agenda ignorado. |

A suite E2E completa não foi executada porque inclui credenciais administrativas fixas e criação de dados em um Supabase externo. Os resultados de testes que o Playwright substituiu foram repostos. O código da aplicação não foi corrigido nesta auditoria.

## Achados críticos

**C01 — Identidade e organização podem ser forjadas por cabeçalho HTTP.**

Em `src/lib/supabase/middleware.ts:5`, `NextResponse.next({ request })` captura os cabeçalhos antes de o código escrever `x-barber-org-data`, nas linhas 169 e 170. A reprodução com o Next.js instalado confirmou que um valor fornecido pelo cliente permanece em `x-middleware-request-x-barber-org-data`, inclusive quando o objeto request depois recebe o valor legítimo. Em rota pública, o valor enviado por um visitante sem sessão também é preservado. `getOrgFromHeader`, em `src/lib/organizations.ts:257`, apenas decodifica o JSON, e numerosas operações usam esse contexto com service role. Isso quebra a fronteira de confiança que deveria determinar usuário e organização. Também compromete a chegada do cabeçalho legítimo nas requisições normais.

Correção: obter a identidade de sessão validada na camada de acesso a dados; conferir membership ativa e organização em cada operação. Remover cabeçalhos internos recebidos do cliente e construir a resposta com os cabeçalhos de request finais. Um cabeçalho interno deve ser apenas uma otimização de contexto, sem substituir autorização.

**C02 — RPCs SECURITY DEFINER permitem operar sobre IDs de outras organizações sem validar o chamador.**

Exemplos: `register_payment`, em `supabase/migrations/005_financial_schema.sql:218`; `change_appointment_status`, em `019_appointment_status_flow.sql:116`; e `add_payment_to_order`, em `020_comandas_payments_stock.sql:93`. Recebem IDs fornecidos na chamada e executam alterações com privilégios do dono da função. Usar `auth.uid()` apenas para preencher um autor não valida acesso. Nas migrations, somente `query_receivables_aging` restringe explicitamente EXECUTE. Conforme os privilégios padrão, funções assim podem ser chamadas diretamente pela API, contornando as verificações da interface. `create_public_calendar_event`, da migration 030, também aceita organização, profissional, autor e preço sem validar suas relações.

Correção: revisar todas as RPCs expostas; restringir grants em PUBLIC, anon e authenticated e validar `auth.uid()`, organização, permissão e relações entre registros dentro da função. Funções públicas de agendamento precisam de contrato limitado e validação própria. A [documentação do Supabase](https://supabase.com/docs/guides/database/functions) confirma que SECURITY DEFINER pode ultrapassar RLS e requer validação de acesso e privilégios explícitos.

**C03 — Políticas públicas expõem dados pessoais, tokens de agendamento e permitem alterações sem provar posse do token.**

A migration `027_public_landing_policies.sql` usa SELECT `USING (true)` em `profiles` e `public_bookings`. O comentário sobre publicar somente nome e avatar não limita colunas: o perfil inclui email, e bookings incluem contatos e confirmation_token. A policy de UPDATE da migration `014_public_bookings_blocks.sql:43` só exige `confirmation_token IS NOT NULL`; não compara um token fornecido pelo visitante. Com as políticas entregues, a leitura pública pode revelar reservas de todas as organizações e a atualização pode alterar reservas sem demonstrar posse de segredo. A policy pública de produtos também revela colunas internas, como custo, se concedido SELECT na tabela.

Correção: retirar leitura pública das tabelas completas e expor somente projeções permitidas. Confirmação e cancelamento devem passar por uma função que receba e valide token, expiração, estado e campos alteráveis. Validar com usuários anon e authenticated em duas organizações.

**C04 — Ativação e reativação de plano PRO não exigem autenticação ou autorização.**

`activateSubscription`, em `src/app/dashboard/billing/actions.ts:116`, é uma função exportada de um módulo `use server`. Recebe qualquer organizationId e cria ou reativa uma assinatura com service role, sem conferir identidade, membership, pagamento ou permissão. A função também aparece no manifesto gerado de Server Actions; `startTrialSubscription` a reexpõe. Uma chamada local com cliente de banco simulado reativou uma assinatura expirada com zero consultas de identidade.

Correção: tornar a lógica interna, sem exportação como ação pública. A entrada de onboarding deve validar o usuário e a organização recém-criada; reativações precisam de autorização administrativa e regra de cobrança verificável.

**C05 — O ZIP contém credenciais privilegiadas e credenciais administrativas fixas.**

O pacote inclui `.env.local` e `.env.vercel-prod` com valores não vazios para SUPABASE_SERVICE_ROLE_KEY, tokens Vercel, CRON_SECRET e chave Resend. O JWT local identifica o papel service_role. Os testes também incluem email e senha administrativos literais. A atividade e a validade dessas credenciais não foram testadas, e seus valores não são reproduzidos aqui. Compartilhar o pacote transfere esses segredos para quem o recebe; `.gitignore` não protege arquivos já incluídos em um ZIP.

Correção: substituir os segredos compartilhados conforme sua validade e distribuição, remover credenciais dos pacotes e dos testes e exportar por lista de arquivos permitidos. Publicar somente um `.env.example` com valores fictícios. Revisar também o script de exportação, que tem caminhos fixos e não exclui todas as variantes de arquivos de ambiente.

## Achados de gravidade alta

**A01 — A maioria das operações administrativas ignora as permissões granulares.**

Os módulos de financeiro, produtos, clientes, compras, agenda e outros usam service role com contexto de organização, mas sem `requirePermission` ou verificação equivalente de papel. Por exemplo, `src/app/dashboard/financeiro/actions.ts:30` cria o contexto sem conferir permissão financeira. A matriz de permissões na interface e os controles do módulo de equipe não protegem automaticamente outras ações. Mesmo após corrigir C01, membros com acesso básico podem alcançar operações privilegiadas.

Correção: impor autorização no servidor por ação e testar negações para EMPLOYEE, MANAGER e usuários suspensos. Manter o acesso comum com sessão e RLS sempre que possível.

**A02 — A rota pública de diagnóstico devolve perfis com service role.**

`src/app/api/diag/route.ts:8` não exige autenticação e consulta até três perfis com cliente administrativo, devolvendo id e nome. Também expõe nomes de organizações e informações do ambiente. O middleware só exige sessão para os prefixos dashboard e admin.

Correção: remover a rota da distribuição de produção ou protegê-la com uma autorização administrativa real. O endpoint público de saúde deve retornar somente estado operacional mínimo.

**A03 — O primeiro onboarding depende de um contexto de organização que ainda não existe.**

`DashboardAuthGate`, em `src/app/dashboard/_components/dashboard-auth-gate.tsx:37`, redireciona para login quando falta o cabeçalho de organização. O layout também envolve o onboarding. Ao mesmo tempo, o middleware manda usuários autenticados sem organização para onboarding, e `createOrganization`, em `src/app/dashboard/onboarding/actions.ts:29`, exige userId obtido desse mesmo cabeçalho. Um usuário novo pode ficar sem caminho válido para criar a primeira organização.

Correção: colocar o onboarding em uma área autenticada que independa de membership existente e obter seu usuário diretamente da sessão. Testar cadastro, confirmação de email quando habilitada e criação da primeira organização.

**A04 — As duas verificações de assinatura do Mercado Pago são incompatíveis com o protocolo documentado.**

`src/lib/billing/mercado-pago.ts:331` compara HMAC do body com o cabeçalho inteiro. A Edge Function `pagamento-webhook` também interpreta o cabeçalho inteiro como hexadecimal. O Mercado Pago documenta extração de ts e v1 de x-signature e HMAC de um manifesto com data.id e x-request-id. A reprodução local rejeitou uma assinatura nesse formato. Além disso, o adaptador SaaS aceita qualquer assinatura quando falta MP_SAAS_WEBHOOK_SECRET, sem limitar isso ao desenvolvimento.

Correção: aplicar o protocolo oficial, comparar em tempo constante e rejeitar notificações quando falta configuração obrigatória. Validar com exemplos e notificações de teste do fornecedor. Referência: [validação de notificações do Mercado Pago](https://www.mercadopago.com.br/developers/pt/docs/checkout-api-orders/optional-notifications).

**A05 — O webhook SaaS processa notificações sem sessão usando um cliente sujeito a RLS.**

`processMpWebhookEvent`, em `src/lib/billing/mercado-pago.ts:358`, cria o cliente SSR comum. Notificações legítimas do fornecedor não trazem cookies de usuário. A consulta de subscriptions pode, portanto, retornar sem dados, e o código encerra o processamento enquanto a rota devolve 200. Várias atualizações também ignoram o objeto error. Uma confirmação HTTP pode ocorrer sem atualizar a assinatura.

Correção: após validar a assinatura, executar o processamento com cliente administrativo restrito ao evento validado, conferir cada erro e persistir estado de processamento. Garantir idempotência e recuperação se a atualização falhar depois da gravação do evento.

**A06 — O checkout e o webhook de clientes não correspondem ao esquema de pagamentos versionado.**

`supabase/functions/criar-pagamento/index.ts` consulta `order_items.product_name`, enquanto a migration 003 define description e a 004 acrescenta product_name_snapshot. O webhook grava status e payment_method `mercado_pago` em order_payments, mas a migration 020 não define status, exige organization_id e restringe payment_method a cash, pix, debit, credit e other. O upsert usa um índice parcial de external_payment_id sem declarar seu predicado. O código ainda usa `ignoreDuplicates: true`, que impede aplicar mudanças posteriores ao mesmo pagamento, como estorno, e devolve 200 em falhas de persistência.

Correção: definir um modelo próprio para pagamentos do provedor, compatibilizar campos e constraints, processar mudanças de estado e conferir valor, moeda e pedido. Usar retries ou fila durável quando a persistência falhar.

**A07 — A inclusão de itens de comanda gera payload incompatível e total não finito.**

`addComandaItem`, em `src/app/dashboard/comandas/actions.ts:175`, não envia organization_id, obrigatório em order_items, e envia notes, coluna ausente nas migrations dessa tabela. A consulta do pedido seleciona somente id, status, subtotal e total, mas o cálculo posterior usa discount e tax, que não foram carregados. A reprodução local confirmou total não finito. `createComanda` também envia estado open para um esquema de orders cuja constraint versionada não aceita open, além de depender de campos obrigatórios do modelo anterior.

Correção: reconciliar o contrato da comanda com o esquema real, calcular totais no banco e inserir item e atualização do pedido na mesma transação. Exigir contexto de organização para as relações vinculadas.

**A08 — O gatilho de recebíveis usa colunas ausentes no modelo financeiro.**

`generate_receivable_from_completed_order`, em `supabase/migrations/021_financial_closing_integration.sql:64`, insere `amount` e `allocated_at` em payment_allocations; a migration 005 define allocated_amount e created_at e exige payment_id. A função também atualiza received_at, coluna não definida na tabela receivables entregue. O gatilho é acionado ao completar pedidos; no fluxo à vista, a execução pode falhar e reverter o fechamento inteiro.

Correção: criar o pagamento financeiro e sua alocação com os campos reais, dentro de uma transação. Validar o fechamento em uma base reconstruída apenas pelas migrations.

**A09 — Taxas de recebimento são descontadas duas vezes no livro financeiro.**

`register_payment`, em `supabase/migrations/005_financial_schema.sql:218`, calcula líquido como bruto menos taxa, registra esse líquido como receita e ainda registra outra transação negativa para a taxa. Um recebimento de R$ 100 com taxa de R$ 3 resulta em R$ 94 de saldo, em vez de R$ 97.

Correção: registrar receita bruta e despesa de taxa, ou registrar somente a receita líquida conforme o modelo contábil escolhido. Testar saldo, alocação e estorno com a mesma política.

**A10 — A prevenção de conflito de agenda é ignorada e a gravação pública não é atômica.**

`createAppointment`, em `src/app/dashboard/agenda/actions.ts:274`, recebe uma lista da RPC check_appointment_conflict, mas consulta has_conflict como se o retorno fosse um objeto com esse campo. A função SQL retorna linhas com conflict_type. A reprodução local criou um evento mesmo recebendo um conflito. A consulta e o INSERT também estão separados, sem usar a RPC transacional com lock já existente. No fluxo público, booking e calendar_event são gravados separadamente; falhas do segundo não impedem confirmação ao cliente. Sem preferência de barbeiro, o widget ignora o profissional resolvido na busca de slots e pode enviar null, levando a evento sem profissional ou falha de created_by obrigatório.

Correção: concentrar validação e gravação em uma única transação, com lock ou constraint de exclusão por profissional e período. Validar o formato real da RPC, falhar diante de erros de consulta e persistir booking e evento com vínculo explícito e consistente.

**A11 — O token do WhatsApp fica em texto simples e pode ser lido por membros comuns.**

`src/app/dashboard/whatsapp/actions.ts:541` e a rota de configuração gravam o token diretamente em access_token_encrypted. `src/lib/notifications/whatsapp-sender.ts:158` o utiliza sem descriptografia. A migration 017 permite SELECT em whatsapp_config para qualquer membro, abrangendo o segredo inteiro, e a ação de atualização não exige papel administrativo.

Correção: guardar o segredo em armazenamento restrito do servidor ou cofre, restringir leitura e escrita, remover o token das projeções acessíveis ao navegador e exigir autorização para gerenciar a integração.

**A12 — O aplicativo mobile não compila por erro sintático no nome do tema.**

Nove arquivos usam `Barber-OnTheme` como identificador TypeScript. O hífen não é permitido nesse identificador. O compilador confirmou erros em `apps/mobile/src/contexts/theme-context.tsx:3` e nos imports das telas. O TypeScript web exclui apps e por isso não detecta a falha. O ambiente também não contém a configuração Expo referenciada, e app.json mantém um projectId fictício.

Correção: corrigir o identificador em todas as referências, instalar e validar as dependências específicas do mobile e configurar EAS e variáveis de ambiente. Executar o check mobile separado antes de tentar gerar APK ou iOS.

**A13 — A diferença no fechamento do caixa ignora todas as movimentações.**

`closeCashSession`, em `src/app/dashboard/comandas/cash-actions.ts:222`, considera expectedAmount igual somente ao valor de abertura. Vendas, depósitos, retiradas e estornos não entram no cálculo. Um caixa aberto com R$ 100 e mais R$ 200 em vendas pode indicar sobra de R$ 200 ao fechar corretamente com R$ 300. Pagamentos eletrônicos também precisam ser separados do dinheiro contado.

Correção: calcular o saldo esperado com as movimentações da sessão e sua forma de pagamento, dentro da transação de fechamento. Cobrir vendas, retirada, depósito, estorno e pagamentos mistos.

**A14 — O histórico de migrations não tem versões únicas e a reconstrução não está validada.**

Existem duas migrations com prefixo 017 e duas com prefixo 028. Isso gera colisão no versionamento usual do Supabase CLI. Há também várias correções SQL avulsas fora da cadeia e contratos incompatíveis entre tabelas e funções, como os descritos em A06 a A08. Um build de Next.js não verifica esses contratos de SQL. A migration de correção de memberships ainda inclui consulta à própria tabela dentro da policy de gerenciamento, exigindo teste específico de recursão.

Correção: comparar a base implantada com o histórico, atribuir versões únicas e produzir migrations corretivas sem reescrever silenciosamente o histórico aplicado. Exigir reconstrução de uma base vazia e teste de políticas em homologação. Não executar os scripts de correção avulsos em produção sem essa reconciliação.

**A15 — Dependências incluem vulnerabilidade alta conhecida em Zod.**

O pacote instalado é Zod 3.25.76. O npm audit encontrou uma entrada alta e dez moderadas, incluindo a cadeia transitiva de minimatch. O advisory de Zod descreve esgotamento de memória na validação de coleções grandes e indica correção a partir de 4.6.6. A atualização cruza versão principal e precisa de migração e testes. As dez entradas moderadas não equivalem a dez falhas independentes; várias vêm da propagação da mesma dependência.

Correção: planejar migração de Zod e atualização das cadeias de lint e shadcn, limitar entradas antes de validar e conferir novamente o lockfile. Não aplicar atualização forçada sem revisar compatibilidade. Referências: [advisory de Zod](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) e [advisory de minimatch](https://github.com/advisories/GHSA-g3hv-75wg-m249).

## Achados de gravidade média

**M01 — A seleção de vários serviços grava somente o primeiro.**

O widget calcula preço e duração pela soma de selectedServices, em `src/app/_components/landing-booking-widget.tsx:165`, mas solicita disponibilidade e cria booking com `selectedServices[0].id`, nas linhas 121 e 220. O cliente pode ver vários serviços, enquanto o banco reserva somente a duração e o preço do primeiro.

Correção: aceitar uma lista de serviços no contrato do servidor e calcular duração e valor ali, ou limitar explicitamente a interface a um serviço.

**M02 — Horários misturam UTC com o fuso da barbearia e permitem sobreposição com almoço.**

`src/app/actions.ts:389` concatena a data e a hora escolhidas com `+00:00`. As RPCs convertem date e time para timestamptz segundo o fuso de sessão, enquanto barbershop_settings já possui default_timezone. Usar substrings UTC para exibir horários não estabelece uma conversão consistente. Na migration 029, o intervalo de almoço é filtrado pelo início do slot; um serviço que começa antes e termina durante o almoço pode ser oferecido.

Correção: definir o fuso de cada barbearia, converter explicitamente horário civil para instante e validar sobreposição de intervalos completos. Testar 09h em America/Sao_Paulo, virada de dia e serviço atravessando almoço.

**M03 — A troca de organização não governa o contexto principal.**

`switchOrganization`, em `src/app/dashboard/actions.ts`, grava barber_active_org, mas o middleware usa a primeira membership encontrada, sem ler esse cookie e sem filtrar status ativo na consulta principal. Ele também fornece allOrgs com apenas um item. Vários contextos paralelos usam `.single()` por user_id, falhando quando o usuário possui mais de uma membership. O usuário pode selecionar uma organização e continuar operando em outra.

Correção: usar uma resolução única de organização ativa, validar membership ativa, respeitar a seleção e devolver a lista completa de organizações permitidas.

**M04 — As verificações existentes não protegem os fluxos críticos.**

Os 35 testes unitários validam apenas schemas de compras e billing. Não há testes existentes de isolamento, RPCs, autorização por papel, webhooks, concorrência, caixa ou onboarding. O lint tem 399 erros e 141 avisos, com 340 ocorrências de no-explicit-any. Não foi encontrada configuração de CI no diretório .github. A suite E2E fixa credenciais e ambiente externo e permite continuar o teste de agendamento quando não há slots, sem provar que todos os casos foram criados.

Correção: estabelecer pipeline obrigatório para build, checks web e mobile, lint e testes em banco isolado. Priorizar regressões dos achados críticos e financeiros; usar tipos do banco nos clientes para detectar contratos inválidos.

**M05 — A fila de notificações não faz reserva atômica de trabalho.**

`src/app/api/cron/notification-dispatch/route.ts` seleciona itens queued ou failed. `src/lib/notifications/whatsapp-sender.ts:107` depois os marca como sending sem condicionar a atualização ao estado anterior nem verificar se outro processo já os reservou. Duas execuções sobrepostas podem enviar o mesmo item. Não foi localizado um fluxo de recuperação dos itens que ficam em sending após interrupção.

Correção: reservar itens por transação e lock, ou usar atualização condicional com conferência do resultado, além de prazo de reserva e recuperação. Tratar a identificação do envio no provedor quando disponível.

**M06 — O assistente de configuração do WhatsApp não fornece o tipo de sessão esperado pela rota.**

O wizard faz fetch para `/api/whatsapp/config` com cookies normais e Content-Type. A rota cria um cliente supabase-js comum e repassa Cookie como cabeçalho, em vez de usar o cliente SSR que decodifica a sessão. Sem Authorization explícito, `auth.getUser()` não recebe a sessão SSR como esperado, podendo devolver 401 para usuário conectado. A rota escolhe ainda a membership mais recente, sem respeitar a organização ativa.

Correção: reutilizar o cliente SSR do servidor, resolver organização ativa e conferir permissão administrativa. Validar o fluxo completo de salvar e testar integração em homologação.

## Ordem recomendada de correção

1. **Conter os caminhos de acesso indevido:** C01 a C04, A01 e A02. Corrigir o contexto de identidade, as RPCs e as políticas de dados antes de confiar nas permissões da interface.
2. **Revisar os segredos distribuídos:** C05 e A11, removendo-os dos pacotes e restringindo acesso aos tokens de integração.
3. **Reconstruir e validar o banco em homologação:** A14, C02, C03, A06 a A08. Gerar tipos e conferir constraints, grants, políticas e funções com duas organizações distintas.
4. **Corrigir os fluxos de negócio:** onboarding, pagamentos, totais de comanda, taxas, caixa e agenda transacional.
5. **Restabelecer as verificações de entrega:** mobile compilável, dependências atualizadas, lint tratado e testes automatizados de regressão.

## Critérios mínimos para nova avaliação

- Um usuário de uma organização não consegue ler nem alterar registros de outra, inclusive chamando RPCs e ações diretamente.
- Um visitante sem sessão acessa somente a projeção pública prevista; contatos, tokens, custos e perfis completos ficam protegidos.
- EMPLOYEE, MANAGER, ADMIN, OWNER e usuários suspensos obedecem à matriz de permissões no servidor.
- O onboarding de um novo usuário conclui sem membership anterior e sem cabeçalho fornecido pelo cliente.
- Webhooks válidos atualizam dados uma vez; notificações inválidas são rejeitadas; falhas de persistência são recuperáveis e estornos alteram o pagamento corretamente.
- Duas tentativas simultâneas de reservar o mesmo profissional e intervalo não geram sobreposição.
- A inclusão de itens, os pagamentos, o estoque, as comissões e os recebíveis mantêm consistência após erro e repetição de requisição.
- O saldo e a diferença do caixa batem com as movimentações e formas de pagamento.
- Uma base vazia é reconstruída pela cadeia versionada, e os checks web e mobile passam em CI.

## Limites da avaliação

A auditoria não atesta ausência de outras falhas. Não foram realizados teste de carga, inspeção visual de todas as 123 páginas, execução nativa em Android ou iOS, verificação jurídica de LGPD ou comparação de logs e configurações efetivas de Vercel, Supabase, Mercado Pago e Meta. A segurança e a integridade do ambiente de produção precisam ser reavaliadas após as correções, usando contas e dados de teste controlados.
