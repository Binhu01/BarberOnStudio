# Validação local — 2 de dezembro de 2026

Atualização posterior: a publicação e a reconciliação do banco estão registradas
em `PUBLICACAO_2026-12-02.md`. Este relatório preserva a cobertura e as limitações
da etapa de testes local, anterior à autorização para commit e deploy.

Testes em Chrome instalado, Supabase Docker isolado e localhost. Nenhum commit,
push, deploy, teste em produção, cobrança ou envio externo foi realizado.

## Resultado

- Check completo: tipos do banco, TypeScript web/mobile, ESLint e 252 testes passaram.
- Build de produção com variáveis locais passou. Após a última correção de leads,
  TypeScript e o teste de conversão passaram; check e build foram repetidos.
- 88 rotas estáticas do dashboard abriram com sucesso em 1440 e 390 px.
- Landing desktop/mobile: seções, imagens, atributos dos links, abertura/fechamento
  acessível do modal e restauração da rolagem passaram.
- Login: validações, senha incorreta, persistência, redirecionamento e saída passaram.
- Cadastro de usuário e organização, plano inicial, agendamento público completo,
  slug inválido, termos, privacidade e planos passaram nos retestes.
- Catálogo/CRM/vendas: serviços, produtos, clientes, orçamento convertido,
  pedido/desconto inválido e lead ganho convertido passaram nos retestes.
- Financeiro/compras/assinaturas: oito cenários aprovados. Caixa desktop/mobile,
  produto vinculado à comanda, baixa e liberação de reserva, fornecedor, compra,
  recebimento parcial/rejeitado/final, planos e ciclo de contrato.
- Estoque/fidelidade/campanhas: oito cenários aprovados. Depósitos, categorias,
  exportação CSV, bloqueios, expedientes, perfil profissional, campanha sem
  duplicação e pontos/histórico/KPIs consistentes.
- Equipe/configurações: seis cenários aprovados. Departamentos, convites,
  cargos/permissões, aprovações, tarefas, preferências/notificações e integrações.

As aprovações acima combinam execuções finais de cada cenário; não representam
uma única execução integral sem falhas intermediárias. Interrupções do servidor
compartilhado e seletores/esperas incorretos dos testes foram retestados.

## Correções finais relevantes

Recebimento e cancelamento atômicos, estoque das comandas, contexto de organização
em compras, botões existentes sem ação, notificações e preferências, metadados de
cargos, destinatários de campanhas sem duplicação e agregados de fidelidade sem
multiplicação por transações. Detalhes de pedidos/orçamentos agora usam botão de
impressão cliente. Onboarding recarrega o layout autenticado após criar o primeiro
vínculo. A edição do lead mantém status e etapa coerentes e valida organização e
pipeline antes da mudança.

Migrações 202612020006 a 202612020010 foram aplicadas somente no banco local.
As migrações anteriores da auditoria também fazem parte do conjunto pendente de
reconciliação com o banco remoto; não aplicar o diretório inteiro às cegas.

## Limites e pendências para publicação

1. Validar o estado das migrações remotas e preparar aplicação das ausentes antes
   de publicar código que depende das novas RPCs. O SQL Editor de produção não foi usado.
2. Conferir variáveis e segredos no provedor de hospedagem e a revogação das
   credenciais históricas apontadas na auditoria anterior. Não incluir .env ou
   .test-artifacts no commit; ambos estão ignorados e não rastreados.
3. Pagamento externo, webhook do provedor, WhatsApp, email e execução real de IA
   continuam sem homologação externa. Integração configurada fica pendente até
   conexão efetiva. Os testes locais bloqueiam essas chamadas.
4. Há transbordamento horizontal em 390 px em configurações, estoque, reativação
   e relatórios. As rotas funcionaram; a responsividade dessas quatro telas precisa
   de ajuste e reteste. A agenda pública teve seu link longo corrigido.
5. Operações financeiras de registrar/alocar/estornar/transferir foram exercitadas
   por SQL/RPC local com leitura na UI, pois não há controles dessas ações na tela.
   Entradas/saídas/ajustes/transferências manuais de estoque não têm entrada na UI.
6. Não existem fluxos completos de interface para editar tarefas, arrastar Kanban,
   aceitar convites, atribuir cargos personalizados ou gerenciar todos os estados
   de membros. Campos de IA sem implementação ficaram desabilitados.
7. Variantes de produto e o fluxo completo do widget de reserva da landing não
   receberam a mesma cobertura funcional do catálogo básico e da página pública
   /agendar/[slug]. Não classificar a cobertura como todas as funções existentes.

## Evidências

Diretório ignorado: `.test-artifacts/browser-audit-2026-12-02/`.

- `root-verified.json`: dez casos aprovados; cadastro e lead tiveram retestes posteriores.
- `onboarding-final.json` e `lead-confirmed.json`: retestes aprovados.
- `catalog-final.json`: navegação desktop/mobile aprovada, inventários de 88 rotas.
- `payments/final`, `payments/essential-recheck`, `payments/purchase-final`.
- `inventory/verified`, `inventory/depot-final`, `inventory/loyalty-final`.
- `team-results.json` e `team-confirmed-results.json`.

O código está disponível para revisão e versionamento com estas limitações
documentadas. A publicação em produção depende da compatibilidade do banco e da
configuração dos serviços externos; o build local não prova esses pré-requisitos.
