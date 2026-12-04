# Avisos automáticos por WhatsApp

## Configuração no Barber-On

Em **WhatsApp → Configurações**, informe o Phone Number ID, o WABA ID e o token da conta da barbearia. O teste de conexão consulta o número na Meta. O token fica criptografado e os modelos e horários podem ser editados sem digitá-lo de novo.

Cadastre na Meta três modelos de utilidade em `pt_BR`, com variáveis posicionais no corpo e sem cabeçalhos ou botões que exijam parâmetros. Use os nomes aprovados na tela do Barber-On. [Documentação da Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview/)

| Aviso | Exemplo de corpo e ordem das variáveis |
|---|---|
| Confirmação | Olá, {{1}}! Seu agendamento de {{2}} foi confirmado para {{3}}. Se precisar alterar, fale com a barbearia. |
| Lembrete | Olá, {{1}}! Este é um lembrete do seu atendimento de {{2}}, marcado para {{3}}. Até breve! |
| Vencimento | Olá, {{1}}! Seu plano {{2}} vence em {{3}}. Fale com a barbearia se tiver dúvidas sobre a renovação. |

Os padrões para novas configurações são 1 hora antes do serviço e 3 dias antes do vencimento. O vencimento é programado para as 8h do dia correspondente, no fuso da organização. A confirmação entra na fila após o agendamento ser confirmado. Para evitar mensagens antigas, a ativação considera apenas confirmações feitas a partir da configuração dos modelos. O lembrete tem uma tolerância máxima de 15 minutos após o horário previsto e perde a validade quando o serviço começa.

A autorização é opcional e começa desmarcada. Para agendamentos internos e assinaturas, registre a autorização no cadastro do cliente e desmarque se ele pedir para parar. Trocar o número exige registrar uma nova autorização. Nas reservas públicas, o cliente pode aceitar no formulário e a equipe pode desativar os avisos dessa reserva na tela de detalhes. O servidor confere a autorização, o número, o status e o horário novamente antes de enviar. [Política do WhatsApp Business](https://whatsappbusiness.com/policy/)

## Agendador de produção

A chamada diária do Vercel em `vercel.json` fica como redundância. Após a publicação autorizada e a aplicação da migração, configure o **Supabase Cron** para chamar `/api/cron/notification-dispatch` em intervalos curtos. O exemplo usa dois minutos. As extensões Supabase Cron e `pg_net` precisam estar habilitadas. [Supabase Cron](https://supabase.com/docs/guides/cron/quickstart) · [pg_net](https://supabase.com/docs/guides/database/extensions/pg_net)

No Vault, crie `barberon_whatsapp_dispatch_url` com a URL completa desse endpoint de produção e `barberon_whatsapp_dispatch_cron_secret` com o valor **rotacionado** do `CRON_SECRET` que o Vercel usa. Mantenha o segredo fora do SQL salvo, do Git e do chat. Confira se o job já existe antes de criá-lo. [Supabase Vault](https://supabase.com/docs/guides/database/vault)

```sql
select cron.schedule(
  'barberon-whatsapp-dispatch',
  '*/2 * * * *',
  $job$
  select net.http_post(
    url := endpoint.decrypted_secret,
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || auth_secret.decrypted_secret,
      'Content-Type', 'application/json'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  )
  from vault.decrypted_secrets endpoint
  cross join vault.decrypted_secrets auth_secret
  where endpoint.name = 'barberon_whatsapp_dispatch_url'
    and auth_secret.name = 'barberon_whatsapp_dispatch_cron_secret';
  $job$
);
```

Homologue com um número de teste autorizado e três registros de teste. Verifique a chegada no telefone e confira **WhatsApp → Histórico**. O estado “Enviado” registra que a Meta aceitou a solicitação e retornou um identificador. A confirmação de entrega ao aparelho exige observação no telefone ou uma integração de status por webhook. Se o retorno da Meta for inconclusivo, confira o histórico antes de reprocessar para evitar duplicidade.
