import { test, expect, q } from "../helpers/browser-audit";
test.setTimeout(120000);

test("cria tarefa atribuída, apresenta detalhe e Kanban para proprietário e colaborador", async ({ page, audit }) => {
  await audit.login();
  await page.goto("/dashboard/tarefas/novo");
  const title = "Conferir agenda " + audit.marker;
  await page.getByLabel("Título *", { exact: true }).fill(title);
  await page.getByLabel("Status", { exact: true }).selectOption("in_progress");
  await page.getByLabel("Prioridade", { exact: true }).selectOption("high");
  await page.getByLabel("Responsável", { exact: true }).selectOption(audit.barber);
  await page.getByLabel("Descrição", { exact: true }).fill("Revisão funcional de tarefa");
  await page.getByRole("button", { name: "Criar tarefa", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard\/tarefas$/);
  await page.getByRole("link", { name: title, exact: true }).click();
  await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
  await expect(page.getByText("Revisão funcional de tarefa", { exact: true })).toBeVisible();
  const task = await audit.query(`SELECT id FROM tasks WHERE organization_id=${q(audit.org)} AND title=${q(title)}`);
  expect(task).toMatch(/^[0-9a-f-]{36}$/);
  await page.getByRole("link", { name: "Editar tarefa" }).click();
  await page.getByLabel("Descrição", { exact: true }).fill("Revisão concluída pelo responsável");
  await page.getByRole("button", { name: "Atualizar tarefa" }).click();
  await expect(page).toHaveURL(/\/dashboard\/tarefas$/);
  expect(await audit.query(`SELECT description FROM tasks WHERE id=${q(task)}`)).toBe("Revisão concluída pelo responsável");
  await page.goto("/dashboard/tarefas/kanban");
  await expect(page.getByRole("link").filter({ has: page.getByRole("heading", { name: title, exact: true }) })).toBeVisible();
  await page.getByRole("combobox", { name: "Mover tarefa " + title }).selectOption("done");
  await expect.poll(() => audit.query(`SELECT status FROM tasks WHERE id=${q(task)}`)).toBe("done");
  await audit.login(1);
  await page.goto(`/dashboard/tarefas/${task}`);
  await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
  await page.goto("/dashboard/notificacoes");
  await expect(page.getByText(title, { exact: true })).toBeVisible();
});

test("salva, altera e desconecta configuração de integração sem alegar validação externa", async ({ page, audit }) => {
  await audit.login();
  await page.goto("/dashboard/integracoes");
  const card = page.locator("div.relative.rounded-xl").filter({ has: page.getByRole("heading", { name: "Resend (Email)", exact: true }) });
  await card.getByRole("button", { name: "Conectar", exact: true }).click();
  let dialog = page.getByRole("dialog", { name: "Conectar Resend (Email)", exact: true });
  await dialog.getByLabel("Nome da conexão").fill("Email QA " + audit.marker);
  await dialog.getByRole("textbox", { name: "Configuração (JSON)", exact: true }).fill('{"api_key":"local-test-only"}');
  await dialog.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(card.getByText("Pendente", { exact: true })).toBeVisible();
  const row = JSON.parse(await audit.query(`SELECT json_build_object('id',id,'status',status,'config',config_encrypted) FROM integration_connections WHERE organization_id=${q(audit.org)} AND provider='resend'`));
  expect(row.status).toBe("pending");
  expect(JSON.stringify(row.config)).not.toContain("local-test-only");
  await card.getByRole("button", { name: "Configurar", exact: true }).click();
  dialog = page.getByRole("dialog", { name: "Configurar Resend (Email)", exact: true });
  await expect(dialog.getByLabel("Nova configuração (JSON)")).toHaveValue("");
  await dialog.getByLabel("Nome da conexão").fill("Email QA atualizado " + audit.marker);
  await dialog.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  expect(await audit.query(`SELECT name FROM integration_connections WHERE id=${q(row.id)}`)).toBe("Email QA atualizado " + audit.marker);
  await card.getByRole("button", { name: "Desconectar", exact: true }).click();
  await page.getByRole("dialog", { name: "Desconectar Resend (Email)", exact: true }).getByRole("button", { name: "Confirmar desconexão" }).click();
  await expect(card.getByRole("button", { name: "Conectar", exact: true })).toBeVisible();
  expect(await audit.query(`SELECT is_active FROM integration_connections WHERE id=${q(row.id)}`)).toBe("f");
});

test("WhatsApp e IA informam indisponibilidade externa; configurações de IA suportadas persistem", async ({ page, audit }) => {
  await audit.login();
  await page.goto("/dashboard/whatsapp/configuracoes");
  await page.getByPlaceholder("Ex: 1234567890", { exact: true }).fill("1234567890");
  await page.getByPlaceholder("Ex: 987654321", { exact: true }).fill("987654321");
  await page.getByPlaceholder("Token permanente da API", { exact: true }).fill("local-test-only-token");
  await page.getByRole("button", { name: "Próximo", exact: true }).click();
  await page.getByRole("button", { name: "Testar Conexão", exact: true }).click();
  await expect(page.getByText("Integrações externas desativadas no ambiente local de testes.", { exact: true })).toBeVisible();
  expect(await audit.query(`SELECT count(*) FROM whatsapp_config WHERE organization_id=${q(audit.org)}`)).toBe("0");
  await page.goto("/dashboard/intelligence");
  await expect(page.getByRole("heading", { name: "Configuração pendente", exact: true })).toBeVisible();
  await page.goto("/dashboard/intelligence/configuracoes");
  await page.getByLabel("Limite diário de consultas por usuário", { exact: true }).fill("7");
  await page.getByLabel("Tokens máximos por resposta", { exact: true }).fill("2048");
  await expect(page.getByLabel("Instruções personalizadas", { exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Salvar configurações", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Operação concluída");
  expect(await audit.query(`SELECT daily_limit||':'||max_tokens_per_request FROM ai_settings WHERE organization_id=${q(audit.org)}`)).toBe("7:2048");
});

test("WhatsApp salva os três modelos e permite editar prazos com o token já salvo", async ({ page, audit }) => {
  await audit.login();
  await page.route("**/api/whatsapp/test-connection", route => route.fulfill({
    json: { success: true, phone_number: "+55 11 99999-9001", display_name: "Meta simulada" },
  }));
  await page.goto("/dashboard/whatsapp/configuracoes");
  await page.getByPlaceholder("Ex: 1234567890", { exact: true }).fill("1234567890");
  await page.getByPlaceholder("Ex: 987654321", { exact: true }).fill("987654321");
  await page.getByPlaceholder("Token permanente da API", { exact: true }).fill("local-test-only-token");
  await page.getByRole("button", { name: "Próximo", exact: true }).click();
  await page.getByRole("button", { name: "Testar Conexão", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Configurações de Envio" })).toBeVisible();
  await expect(page.getByLabel("Lembretes de agendamento (horas antes)")).toHaveValue("1");
  await expect(page.getByLabel("Aviso de vencimento de assinatura (dias antes)")).toHaveValue("3");
  await expect(page.getByRole("button", { name: "Ativar WhatsApp" })).toBeDisabled();
  await page.getByLabel("Confirmação de agendamento", { exact: true }).fill("reserva_confirmada");
  await page.getByLabel("Lembrete de agendamento", { exact: true }).fill("reserva_lembrete");
  await page.getByLabel("Aviso de vencimento", { exact: true }).fill("plano_vencendo");
  await page.getByRole("button", { name: "Ativar WhatsApp" }).click();
  await expect(page.getByRole("heading", { name: "Configuração salva" })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Editar Configurações" }).click();
  await page.getByLabel("Aviso de vencimento de assinatura (dias antes)").fill("4");
  await page.getByRole("button", { name: "Ativar WhatsApp" }).click();
  await expect(page.getByRole("heading", { name: "Configuração salva" })).toBeVisible();
  expect(await audit.query(`SELECT reminder_hours_before || ':' || expiry_reminder_days || ':' || expiry_template
    FROM whatsapp_config WHERE organization_id=${q(audit.org)} AND transactional_enabled_at IS NOT NULL
      AND access_token_encrypted <> 'local-test-only-token'`)).toBe("1:4:plano_vencendo");

  await audit.query(`INSERT INTO notification_logs (organization_id, channel, recipient_type, event_type, status)
    VALUES (${q(audit.org)}, 'whatsapp', 'customer', 'appointment_reminder', 'cancelled')`);
  await page.goto("/dashboard/whatsapp/historico");
  const notice = page.getByRole("row").filter({ hasText: "Lembrete de atendimento" });
  await expect(notice).toContainText("Cancelado");
});
