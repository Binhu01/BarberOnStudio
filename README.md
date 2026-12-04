# Barber-On — Plataforma SaaS Multi-Tenant para PMEs Brasileiras

Barber-On é uma plataforma completa de gestão empresarial (ERP + CRM) desenvolvida com **Next.js 16**, **Supabase** e **TypeScript**, projetada para micro, pequenas e médias empresas brasileiras.

## Stack Tecnológica

### Dashboard completo com Supabase local

Requer Node.js 22+, Supabase CLI 3.1+ e Docker Desktop em execução com contêineres Linux. No Windows, o Docker depende do WSL 2. A instalação desses componentes pode exigir permissão de administrador e reinicialização.

1. Execute `npm run local:start` para iniciar o Supabase isolado, aplicar as migrations e criar usuários e registros fictícios persistentes.
2. Encerre a prévia visual que estiver usando a porta 3000 e execute `npm run local:dev`.
3. Abra `http://127.0.0.1:3000/login` e use o acesso gerado em `.test-artifacts/local-stack/credentials.json`.

Este modo usa as telas reais de `/dashboard` e autenticação Supabase, sem bypass de login. O banco, as credenciais locais e os volumes persistem entre reinicializações. `npm run local:stop` encerra os serviços sem pedir remoção dos dados. `npm run local:status` mostra somente os endereços locais. O Studio fica em `http://127.0.0.1:54323` e a caixa de e-mails de autenticação em `http://127.0.0.1:54324`.

O CLI é executado exclusivamente em `.test-artifacts/local-stack`, sem copiar o vínculo remoto em `supabase/.temp`. O lançador rejeita API fora de loopback/porta 54321 e impede que as variáveis de produção de `.env.local` sejam herdadas pelo Next. Envios de e-mail/WhatsApp, chamadas de IA e cobranças SaaS externas são bloqueados neste modo; Edge Functions de pagamento não são iniciadas. Isso permite testar cadastros e lançamentos internos sem enviar mensagens ou movimentar dinheiro real.

`npm run local:prepare` prepara somente os arquivos, sem iniciar serviços. `npm run local:seed` adiciona novamente fixtures ausentes, preservando registros já editados. Após mudanças de schema, execute `npm run local:migrate` para aplicar apenas as migrations pendentes na instância local. Os comandos fornecidos não fazem push ou reset remoto. `npm run local:build` verifica a compilação com as credenciais do banco local e as variáveis externas limpas; encerre o servidor de desenvolvimento antes e execute `npm run local:dev` depois da compilação.

O teste Playwright `tests/e2e/appointment-cancellation.local.spec.ts` verifica cancelamento pela lista em desktop e celular. É optativo: exige `BARBER_LOCAL_E2E=1`, `E2E_BASE_URL=http://127.0.0.1:3000` e os acessos gerados pelo ambiente local. Ele cria seus próprios agendamentos fictícios, valida que o motivo é salvo e impede autenticação em servidor remoto. Configure `PLAYWRIGHT_EXECUTABLE_PATH` se usar um Chrome já instalado.

`tests/e2e/dashboard-workflows.local.spec.ts` usa a mesma opção para validar cadastro sem e-mail, isolamento entre empresas, contas com saldo inicial, recebíveis, despesas, profissional na comanda e ações de agendamento pelos detalhes. Esse teste requer Docker Desktop no Windows e usa exclusivamente o contêiner `supabase_db_barber-on-functional-local`. Ele cria uma empresa fictícia para simular vínculo suspenso e remove somente essa empresa ao terminar.

O teste optativo tests/e2e/dashboard-navigation.local.spec.ts percorre 88 rotas do proprietário local, verificando erros de hidratação e estruturas laterais duplicadas. Ele exclui administração da plataforma, diagnósticos desativados e o recebimento que exige uma ordem existente. tests/e2e/financial-concurrency.local.spec.ts verifica cinco disputas simultâneas no PostgreSQL local, usando uma empresa fictícia removida ao final.

### Componentes

| Camada | Tecnologia |
|--------|-----------|
| Frontend | Next.js 16 (App Router), React 19, Tailwind CSS v4 |
| Backend | Supabase (Auth, Database, RLS, Edge Functions) |
| Linguagem | TypeScript strict mode |
| Validação | Zod schemas em todos os server actions |
| Pagamentos | Mercado Pago (clientes + billing SaaS) |
| IA | Anthropic Claude API (assistente inteligente) |
| Mobile | React Native + Expo SDK 58 |
| Deploy | Vercel (web) + EAS Build (mobile) |

## Fases Implementadas

### ✅ Fase 01 — Fundação & Autenticação
- Auth multi-tenant com Supabase SSR
- Criação de organizações e memberships
- Middleware de proteção de rotas
- Onboarding guiado

### ✅ Fase 02 — CRM (Clientes, Leads & Pipeline)
- CRUD completo de clientes com timeline de interações
- Gestão de leads com pipeline Kanban
- Conversão lead → cliente
- Interações: notas, ligações, emails, reuniões

### ✅ Fase 03 — Vendas (Pedidos, Orçamentos & Canais)
- Catálogo de produtos integrado a pedidos
- Orçamentos com conversão para pedido
- Canais de venda (loja física, online, WhatsApp, etc.)
- Status flow: draft → confirmed → preparing → delivered

### ✅ Fase 04 — Produtos & Estoque
- Cadastro de produtos com SKU, preço de custo/venda
- Múltiplos depósitos/warehouses
- Ajustes de estoque (entrada/saída/perda)
- Transferências entre depósitos
- Saldo disponível = quantity_on_hand - quantity_reserved

### ✅ Fase 05 — Financeiro (Contas, Recebíveis, Pagáveis)
- Contas financeiras múltiplas
- Contas a receber e a pagar
- Registro de pagamentos e recebimentos
- Fluxo de caixa projetado
- Categorias financeiras hierárquicas
- Transações com conciliação

### ✅ Fase 06 — Compras & Fornecedores
- Cadastro de fornecedores
- Ordens de compra com itens
- Recebimento parcial e total
- Integração com estoque (entrada automática)

### ✅ Fase 07 — Equipe, Permissões & Auditoria
- Departamentos e cargos profissionais
- Convites por email com token seguro
- Matriz de permissões granular (~60 permissões)
- Roles customizáveis com herança
- Overrides individuais (grant/deny)
- Aprovações multi-owner para operações críticas
- Audit log imutável

### ✅ Fase 08 — Business Intelligence & Relatórios
- Views materializadas no Supabase
- Dashboard financeiro consolidado
- Relatórios de vendas, estoque, CRM
- Exportação para Excel/CSV

### ✅ Fase 09 — Tarefas, Agenda & Notificações
- Sistema de tarefas com prioridade e prazo
- Calendário integrado
- Notificações in-app
- Kanban board

### ✅ Fase 10 — Inteligência Artificial
- Assistente IA com streaming SSE
- Tool-use para consultar dados da plataforma
- Configurações admin (limites, roles permitidas)
- Histórico de conversas por organização

### ✅ Fase 11 — App Mobile (React Native + Expo)
- Dashboard mobile com métricas em tempo real
- Navegação por abas (Home, Vendas, Clientes, Tarefas, Mais)
- Auth compartilhado com web app
- Tema claro/escuro

### ✅ Fase 12 — Integração Mercado Pago (Clientes)
- Checkout transparente para vendas
- Webhook de confirmação de pagamento
- Conciliação automática com pedidos

### ✅ Fase 13 — Planos, Assinaturas & Administração SaaS
- Catálogo de planos com versionamento imutável (FREE/PRO/BUSINESS)
- Sistema de entitlements com enforcement via RPC
- Assinaturas recorrentes via Mercado Pago
- Webhook idempotente para eventos de pagamento
- Página comercial `/planos` com tabela comparativa
- Área "Minha Assinatura" com uso, faturas e histórico
- Painel Barber-On Admin (`/admin/*`) completo
- Tickets de suporte
- Audit log da plataforma
- Proteção de owners (mínimo 2 garantidos)

## Estrutura do Projeto

```
src/
├── app/
│   ├── (public)/          # Rotas públicas (landing, planos)
│   ├── admin/             # Painel Barber-On Admin (platform admins)
│   ├── api/               # API routes (webhooks, AI chat)
│   ├── auth/              # Login, cadastro, onboarding
│   └── dashboard/         # App principal (multi-tenant)
│       ├── billing/       # Minha Assinatura
│       ├── clientes/      # CRM
│       ├── compras/       # Compras & Fornecedores
│       ├── equipe/        # Equipe, Permissões, Auditoria
│       ├── estoque/       # Produtos & Estoque
│       ├── financeiro/    # Contas, Recebíveis, Pagáveis
│       ├── intelligence/  # Assistente IA
│       ├── relatorios/    # BI & Relatórios
│       ├── tarefas/       # Tarefas & Agenda
│       └── vendas/        # Pedidos, Orçamentos, Canais
├── lib/
│   ├── ai/                # Provider Anthropic + tools
│   ├── billing/           # Entitlements + Mercado Pago adapter
│   ├── crm/               # Conversão + interações
│   ├── supabase/          # Client SSR + middleware
│   ├── organizations.ts   # Context helpers
│   └── permissions.ts     # Authorization service
└── types/                 # TypeScript interfaces por módulo

supabase/migrations/
├── 001_initial_schema.sql
├── 002_crm_schema.sql
├── 003_sales_schema.sql
├── 004_inventory_schema.sql
├── 005_financial_schema.sql
├── 006_team_permissions.sql
├── 007_bi_views.sql
├── 008_purchases_schema.sql
├── 009_tasks_calendar_notifications.sql
├── 010_ai_intelligence.sql
└── 011_billing_subscriptions_admin.sql

apps/mobile/               # React Native + Expo
docs/                      # Documentação por fase
```

## Variáveis de Ambiente

Copie `.env.example` para `.env.local` e configure:

```env
# Supabase (obrigatório)
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=your-publishable-key
SUPABASE_SECRET_KEY=your-server-secret-key

# Compatibilidade com ambientes locais/legados: usados somente sem a nova chave
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=

# Aplicação
NEXT_PUBLIC_APP_URL=http://localhost:3000
NEXT_PUBLIC_APP_NAME=Barber-On

# Mercado Pago SaaS Billing (obrigatório para assinaturas)
MP_SAAS_ACCESS_TOKEN=APP_USR-xxxx...
MP_SAAS_WEBHOOK_SECRET=webhook-secret

# Anthropic AI (obrigatório para assistente IA)
ANTHROPIC_API_KEY=sk-ant-xxxx...
ANTHROPIC_MODEL=claude-sonnet-4-20250514
```

## Desenvolvimento

```bash
# Instalar dependências
npm install

# Rodar migrations
supabase db push

# Dev server
npm run dev

# Type check
npx tsc --noEmit

# Build
npm run build
```

## Segurança

### Troca das credenciais expostas

A chave privilegiada encontrada no histórico do Git pertence ao projeto de testes separado
BarberOn-QA, `idymvdboboixjtywhdcd`, conforme os artefatos antigos. O `.env.local`
conferido em 02/12/2026 aponta para `ghqgskyhfdlpqdclwhdq`, com outra chave;
esse é também o projeto principal BarberOn acessível no painel autenticado.
O estado de exclusão ou revogação das credenciais do QA não foi confirmado.
Em verificação separada do ZIP original, a chave `service_role` do `.env.local`
coincidiu com a chave legada que o painel de gerenciamento do Supabase principal
listou em 03/12/2026. A comparação não fez uma requisição com a chave exposta.
O Vercel de produção ainda lista `SUPABASE_SERVICE_ROLE_KEY`. A troca da credencial
exposta precisa abranger os consumidores em uso antes de desativar a chave legada.
O ZIP também contém `RESEND_API_KEY` e `CRON_SECRET`. A rotação dessas duas
credenciais hospedadas não foi comprovada.

1. No projeto afetado, consulte **Settings > API Keys** e **Authentication > Users/Logs**.
   Se o projeto foi excluído ou a chave já foi revogada, confirme esse estado;
   não considere a existência de um JWT no Git como prova de acesso ainda válido.
2. Crie chaves publishable/secret novas e guarde os valores no ambiente apropriado,
   sem colocá-los no código, histórico, relatório ou chat. Web e cron preferem
   `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` e `SUPABASE_SECRET_KEY`; mobile usa
   `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`.
3. As Edge Functions leem `SUPABASE_PUBLISHABLE_KEYS` e `SUPABASE_SECRET_KEYS`,
   os mapas JSON fornecidos pelo Supabase. O nome padrão é `default`; para uma
   chave nova nomeada, configure `BARBER_SUPABASE_SECRET_KEY_NAME` ou
   `BARBER_SUPABASE_PUBLISHABLE_KEY_NAME`. Um mapa inválido não reutiliza a chave antiga.
4. Confirme que cada versão em uso (web, app distribuído, funções, cron e integrações)
   usa as novas chaves. A mudança da chave pública exige recompilar os clientes.
   Qualquer publicação continua dependendo de autorização; nenhuma foi feita nesta etapa.
5. Após a substituição, desative as chaves legadas no projeto afetado e siga a
   migração de JWT signing keys para revogar também o segredo JWT legado.
   Não reative uma chave exposta para contornar falhas de configuração.
6. Troque as senhas das contas afetadas e confira sessões e logs. O script
   `scripts/reset_admin_password.js` aceita usuário e senha por variáveis de ambiente,
   valida o UUID e não executa ao ser importado. Ele só deve ser executado contra
   o projeto e usuário explicitamente selecionados.

O histórico Git permanece intacto enquanto houver a restrição de não criar commits.
Apagar arquivos ou reescrever o histórico não substitui a revogação das credenciais.
As configurações de funções em `supabase/config.toml` mantêm autenticação no handler:
sessão verificada no checkout e assinatura HMAC no webhook.

Referências: [rotação de chave exposta](https://supabase.com/docs/guides/security/rotate-leaked-api-keys)
e [migração para publishable/secret](https://supabase.com/docs/guides/getting-started/migrating-to-new-api-keys).

### Controles da aplicação

- **RLS (Row Level Security)** em todas as tabelas tenant-scoped
- **SECURITY DEFINER** functions com `SET search_path = public`
- **Zod validation** em todos os server actions de mutação
- **Middleware** protege `/dashboard/*` e `/admin/*`
- **Platform Admin** separado de org OWNER/ADMIN
- **Audit logs** imutáveis para todas as operações críticas
- **Webhook signature verification** para Mercado Pago
- **Idempotência** via constraints UNIQUE em payment events

## Licença

Proprietário — Todos os direitos reservados.
