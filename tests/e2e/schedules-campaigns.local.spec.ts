import { test, expect, q, noPageOverflow } from "../helpers/browser-audit";

test.setTimeout(120000);
test.use({ timezoneId: "America/Sao_Paulo", actionTimeout: 20000 });
test.afterEach(async ({ audit }) => {
  await audit.query(`DELETE FROM reactivation_recipients WHERE organization_id=${q(audit.org)}`);
});

test("bloqueios: rejeitar período invertido, criar e remover indisponibilidade", async ({ page, audit }) => {
  await audit.login();
  await page.goto("/dashboard/bloqueios");
  const title = "Folga QA " + audit.marker;
  const date = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  await page.getByRole("button", { name: "Novo Bloqueio", exact: true }).click();
  await page.getByPlaceholder("Ex: Férias, Manutenção, Folga...", { exact: true }).fill(title);
  await page.locator('input[type="datetime-local"]').nth(0).fill(date + "T14:00");
  await page.locator('input[type="datetime-local"]').nth(1).fill(date + "T13:00");
  await page.getByPlaceholder("Detalhes adicionais...", { exact: true }).fill("Indisponibilidade temporária do navegador");
  await page.getByRole("button", { name: "Criar Bloqueio", exact: true }).click();
  await expect(page.getByText(/Fim.*início|fim.*início|posterior|depois/i).first()).toBeVisible();
  expect(await audit.query(`SELECT count(*) FROM schedule_blocks WHERE organization_id=${q(audit.org)} AND title=${q(title)}`)).toBe("0");
  await page.locator('input[type="datetime-local"]').nth(1).fill(date + "T15:00");
  await page.getByRole("button", { name: "Criar Bloqueio", exact: true }).click();
  await expect(page.getByText(title, { exact: true })).toBeVisible();
  const id = await audit.query(`SELECT id FROM schedule_blocks WHERE organization_id=${q(audit.org)} AND title=${q(title)}`);
  expect(await audit.query(`SELECT to_char(start_at AT TIME ZONE 'America/Sao_Paulo','HH24:MI') FROM schedule_blocks WHERE id=${q(id)}`)).toBe("14:00");
  page.once("dialog", async dialog => { await dialog.accept(); });
  await page.getByText(title, { exact: true }).locator("../../..").getByRole("button").click();
  await expect.poll(() => audit.query(`SELECT count(*) FROM schedule_blocks WHERE id=${q(id)}`)).toBe("0");
  await page.setViewportSize({ width: 390, height: 844 });
  await noPageOverflow(page);
});

test("expedientes: editar semana, validar horários, marcar folga e persistir recarregamento", async ({ page, audit }) => {
  await audit.login();
  const ownerMembership = await audit.query(`SELECT id FROM memberships WHERE organization_id=${q(audit.org)} AND user_id=${q(audit.owner)} AND role='OWNER'`);
  const saveSchedule = page.getByRole("button", { name: "Salvar Expediente", exact: true });
  await page.goto(`/dashboard/expedientes?barber=${ownerMembership}`);
  await expect(page.getByRole("main").getByRole("link", { name: /Administrador Local/ })).toHaveCount(0);
  await expect(saveSchedule).toHaveCount(0);
  await page.goto(`/dashboard/expedientes?barber=${audit.barber}`);
  await expect(saveSchedule).toBeVisible();
  const monday = page.getByLabel("Segunda-feira", { exact: true }).locator("../../..");
  await monday.locator('input[type="time"]').nth(0).fill("18:30");
  await page.getByRole("button", { name: "Salvar Expediente", exact: true }).click();
  await expect(page.getByText(/Horario de saida deve ser posterior/)).toBeVisible();
  await monday.locator('input[type="time"]').nth(0).fill("10:00");
  await monday.locator('input[type="time"]').nth(1).fill("17:00");
  await page.getByLabel("Domingo", { exact: true }).uncheck();
  await page.getByRole("button", { name: "Salvar Expediente", exact: true }).click();
  await expect(page.getByText("Expediente salvo com sucesso!", { exact: true })).toBeVisible();
  expect(await audit.query(`SELECT start_time||':'||end_time FROM barber_schedules WHERE organization_id=${q(audit.org)} AND membership_id=${q(audit.barber)} AND day_of_week=1`)).toBe("10:00:00:17:00:00");
  expect(await audit.query(`SELECT count(*) FROM barber_schedules WHERE organization_id=${q(audit.org)} AND membership_id=${q(audit.barber)} AND day_of_week=0`)).toBe("0");
  await page.reload();
  await expect(page.getByLabel("Domingo", { exact: true })).not.toBeChecked();
  await expect(monday.locator('input[type="time"]').nth(0)).toHaveValue("10:00");
  await page.setViewportSize({ width: 390, height: 844 });
  await noPageOverflow(page);
});

test("campanhas: criar, pesquisar, carregar destinatários sem duplicar e excluir", async ({ page, audit }) => {
  // Historical data fixture only: session-local trigger suspension stays inside
  // this transaction/psql connection, never affecting application connections.
  await audit.query(`BEGIN; SET LOCAL session_replication_role='replica'; INSERT INTO orders(organization_id,customer_id,document_number,status,created_by,subtotal,total,created_at) VALUES(${q(audit.org)},${q(audit.customer)},${q('QA-INACTIVE-'+audit.marker)},'completed',${q(audit.owner)},35,35,now()-interval '60 days'); COMMIT;`);
  await audit.login();
  await page.goto("/dashboard/reativar");
  await expect(page.getByText("Cliente QA " + audit.marker, { exact: true })).toBeVisible();
  const name = "Retorno QA " + audit.marker;
  await page.getByRole("button", { name: "Nova Campanha", exact: true }).click();
  await page.getByPlaceholder("Ex: Retorno Pós-Férias", { exact: true }).fill(name);
  await page.locator("textarea").fill("Olá {nome}, mensagem de teste local sem envio.");
  await page.getByRole("button", { name: "Criar Campanha", exact: true }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  const id = await audit.query(`SELECT id FROM reactivation_campaigns WHERE organization_id=${q(audit.org)} AND name=${q(name)}`);
  await page.getByPlaceholder("Buscar campanhas...", { exact: true }).fill(name);
  const card = page.getByRole("heading", { name, exact: true }).locator("../../..");
  const messages: string[] = [];
  page.on("dialog", async dialog => { messages.push(dialog.message()); await dialog.accept(); });
  await card.getByTitle("Carregar destinatários", { exact: true }).click();
  await expect.poll(() => audit.query(`SELECT count(*) FROM reactivation_recipients WHERE campaign_id=${q(id)}`)).toBe("1");
  await expect.poll(() => messages.some(message => /clientes adicionados/.test(message))).toBe(true);
  await card.getByTitle("Carregar destinatários", { exact: true }).click();
  await expect.poll(() => messages.filter(message => /clientes adicionados/.test(message)).length).toBe(2);
  expect(await audit.query(`SELECT count(*) FROM reactivation_recipients WHERE campaign_id=${q(id)}`)).toBe("1");
  await page.screenshot({ path: ".test-artifacts/browser-audit-2026-12-02/inventory/campanha-populada.png", fullPage: true });
  await card.getByTitle("Excluir", { exact: true }).click();
  await expect.poll(() => audit.query(`SELECT count(*) FROM reactivation_campaigns WHERE id=${q(id)}`)).toBe("0");
});

test("profissionais: listar barbeiro, abrir perfil e seguir para expediente", async ({ page, audit }) => {
  await audit.login();
  await page.goto("/dashboard/profissionais");
  await expect(page.getByText("Barbeiro QA", { exact: true }).first()).toBeVisible();
  const profile = page.getByRole("link", { name: "Editar perfil", exact: true }).first();
  await profile.click();
  await expect(page).toHaveURL(/\/dashboard\/equipe\/funcionarios\/[0-9a-f-]+$/);
  await expect(page.getByRole("heading", { name: "Informações profissionais", exact: true })).toBeVisible();
  await page.goto("/dashboard/profissionais");
  await page.getByRole("link", { name: "Expediente", exact: true }).first().click();
  await expect(page).toHaveURL(/\/dashboard\/expedientes\?barber=/);
  await expect(page.getByRole("button", { name: "Salvar Expediente", exact: true })).toBeVisible();
});
