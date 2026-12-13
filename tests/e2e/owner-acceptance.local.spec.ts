import type { Page } from "@playwright/test";
import { test, expect, noPageOverflow, q, type AuditSession } from "../helpers/browser-audit";

test.describe.configure({ timeout: 120_000 });
test.use({ timezoneId: "America/Sao_Paulo" });

function appointmentDay() {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(
    new Date(Date.now() + 48 * 60 * 60 * 1000),
  );
}

async function createAppointment(page: Page, audit: AuditSession, title: string, startsAt: string, endsAt: string) {
  await page.goto("/dashboard/agenda/novo");
  await page.getByLabel("Título *", { exact: true }).fill(title);
  await page.getByLabel("Início *", { exact: true }).fill(startsAt);
  await page.getByLabel("Fim *", { exact: true }).fill(endsAt);
  await page.getByLabel("Serviço", { exact: true }).selectOption(audit.service);
  await page.getByLabel("Profissional", { exact: true }).selectOption(audit.barber);
  await page.getByLabel("Cliente", { exact: true }).selectOption(audit.customer);
  await page.getByRole("button", { name: "Criar agendamento", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard\/agenda$/);
  const row = page.getByRole("article").filter({ has: page.getByRole("heading", { name: title, exact: true }) });
  await expect(row).toBeVisible();
  return row;
}

test("proprietário remarca, conclui e registra falta; relatório confere com a agenda", async ({ page, audit, baseURL }, info) => {
  await audit.login();
  const day = appointmentDay();
  const title = `Atendimento concluído ${audit.marker}`;
  const noShowTitle = `Cliente faltou ${audit.marker}`;
  await createAppointment(page, audit, noShowTitle, `${day}T11:00`, `${day}T11:30`);
  const row = await createAppointment(page, audit, title, `${day}T09:00`, `${day}T09:30`);
  const eventId = await audit.query(`SELECT id FROM calendar_events WHERE organization_id=${q(audit.org)} AND title=${q(title)}`);
  expect(eventId).toMatch(/^[a-f0-9-]{36}$/);

  await row.getByRole("button", { name: "Remarcar agendamento" }).click();
  const dialog = page.getByRole("dialog", { name: "Remarcar agendamento" });
  const start = dialog.getByLabel("Nova data e horário de início *", { exact: true });
  const end = dialog.getByLabel("Nova data e horário de término *", { exact: true });
  const confirm = dialog.getByRole("button", { name: "Confirmar remarcação" });
  const reason = "Cliente pediu outro horário pela manhã";
  await start.fill(`${day}T10:00`);
  await end.fill(`${day}T10:30`);
  await dialog.getByLabel("Motivo da remarcação (opcional)").fill(reason);
  await confirm.click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/dashboard\/agenda$/);
  await expect(row.getByText("10:00", { exact: true })).toBeVisible();
  await row.getByRole("link").click();
  await expect(page.getByText(reason, { exact: true })).toBeVisible();

  const redirects: { action: string; location: string; originMatches: boolean }[] = [];
  async function changeStatus(label: string, id: string, status: string) {
    const responsePromise = page.waitForResponse(response => response.request().method() === "POST" &&
      new URL(response.url()).pathname === `/dashboard/agenda/${id}/status`, { timeout: 10_000 });
    const [response] = await Promise.all([
      responsePromise,
      page.getByRole("button", { name: label, exact: true }).click({ timeout: 10_000 }),
    ]);
    expect(response.status()).toBe(303);
    expect(await audit.query(`SELECT status FROM calendar_events WHERE id=${q(id)}`)).toBe(status);
    const location = await response.headerValue("location");
    const expected = new URL(`/dashboard/agenda/${id}`, baseURL);
    redirects.push({ action: label, location: location ?? "", originMatches: !!location && new URL(location, baseURL).origin === expected.origin });
    expect(location, `Destino após marcar ${label}`).toBe(expected.pathname);
    await expect(page).toHaveURL(expected.href);
  }

  try {
    for (const [label, status] of [
      ["Confirmado", "confirmed"], ["Cliente chegou", "arrived"],
      ["Em andamento", "in_progress"], ["Concluído", "completed"],
    ]) {
      await changeStatus(label, eventId, status);
    }
    await expect(page.getByText("Concluído em", { exact: true })).toBeVisible();
    await page.getByRole("link", { name: "Voltar para agenda" }).click();
    await expect(row).toHaveCount(0);
    await page.getByRole("article").filter({ hasText: noShowTitle }).getByRole("link").click();
    const noShowId = await audit.query(`SELECT id FROM calendar_events WHERE organization_id=${q(audit.org)} AND title=${q(noShowTitle)}`);
    await changeStatus("Não compareceu", noShowId, "no_show");

    await page.goto("/dashboard/relatorios/agendamentos");
    const main = page.getByRole("main");
    for (const [label, value] of [["Total agendados", "2"], ["Concluídos", "1"], ["No-shows", "1"]]) {
      await expect(main.getByText(label, { exact: true }).locator("..").getByText(value, { exact: true })).toBeVisible();
    }
    await expect(main.getByText("Receita total", { exact: true }).locator("..")).toContainText(/R\$\s*35,00/);
  } finally {
    await info.attach("status-redirects", { body: JSON.stringify(redirects), contentType: "application/json" });
  }
});

test("remarcação para horário ocupado mantém o horário anterior e explica o conflito", async ({ page, audit }) => {
  await audit.login();
  const day = appointmentDay();
  const title = `Remarcação com conflito ${audit.marker}`;
  await createAppointment(page, audit, `Horário ocupado ${audit.marker}`, `${day}T11:00`, `${day}T11:30`);
  const row = await createAppointment(page, audit, title, `${day}T09:00`, `${day}T09:30`);
  const persisted = () => audit.query(`SELECT start_at::text||'/'||end_at::text FROM calendar_events WHERE organization_id=${q(audit.org)} AND title=${q(title)}`);
  const previous = await persisted();
  expect(previous).toContain(day);
  await row.getByRole("button", { name: "Remarcar agendamento" }).click();
  const dialog = page.getByRole("dialog", { name: "Remarcar agendamento" });
  await dialog.getByLabel("Nova data e horário de início *", { exact: true }).fill(`${day}T11:00`);
  await dialog.getByLabel("Nova data e horário de término *", { exact: true }).fill(`${day}T11:30`);
  await dialog.getByRole("button", { name: "Confirmar remarcação" }).click();
  const alert = dialog.getByRole("alert");
  await expect(alert).toBeVisible();
  expect(await persisted()).toBe(previous);
  await expect(alert).toHaveText("Horário indisponível. Escolha outro horário dentro do expediente.");
  await dialog.getByLabel("Nova data e horário de início *", { exact: true }).fill(`${day}T10:00`);
  await dialog.getByLabel("Nova data e horário de término *", { exact: true }).fill(`${day}T10:30`);
  await dialog.getByRole("button", { name: "Confirmar remarcação" }).click();
  await expect(dialog).toBeHidden();
  await expect(row.getByText("10:00", { exact: true })).toBeVisible();
});

test("proprietário salva, desativa e reativa a agenda pública pelo painel", async ({ page, request, audit }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await audit.login();
  await page.goto("/dashboard/agenda-publica");
  const main = page.getByRole("main");
  const toggle = main.getByText(/^Agendamento público está (ATIVO|DESATIVADO)$/).locator("../..").getByRole("button");
  const save = main.getByRole("button", { name: "Salvar Configurações", exact: true });
  const publicPath = `/agendar/${audit.slug}`;
  await expect(main.getByRole("link", { name: "Abrir", exact: true })).toHaveAttribute("href", publicPath);
  expect((await request.get(publicPath)).status()).toBe(200);

  await main.getByText("Antecedência mínima (horas)", { exact: true }).locator("..").getByRole("spinbutton").fill("2");
  await toggle.click();
  await save.click();
  const settings = () => audit.query(`SELECT booking_enabled::text||':'||min_advance_hours FROM barbershop_settings WHERE organization_id=${q(audit.org)}`);
  await expect.poll(settings).toBe("false:2");
  await page.reload();
  await expect(main.getByText("Agendamento público está DESATIVADO", { exact: true })).toBeVisible();
  expect((await request.get(publicPath)).status()).toBe(404);

  await toggle.click();
  await save.click();
  await expect.poll(settings).toBe("true:2");
  expect((await request.get(publicPath)).status()).toBe(200);
  await noPageOverflow(page);
});

test("proprietário consulta valor e vigência da licença manual e abre renovação", async ({ page, audit }) => {
  const now = new Date();
  const year = now.getUTCFullYear() + (now.getUTCMonth() > 0 ? 1 : 0);
  const expiresAt = `${year}-02-06T02:59:59Z`;
  await audit.query(`UPDATE subscriptions SET billing_provider='manual', license_is_permanent=false, manual_license_amount=60, current_period_end=${q(expiresAt)} WHERE organization_id=${q(audit.org)}`);
  await audit.login();
  await page.goto("/dashboard/billing");
  const main = page.getByRole("main");
  await expect(main.getByText("Valor acordado da licença", { exact: true }).locator("..")).toContainText(/R\$\s*60,00/);
  await expect(main.getByText("Fim da vigência", { exact: true }).locator("..")).toContainText(`05/02/${year}`);
  await expect(main.getByText("Licença administrativa com prazo definido", { exact: true })).toBeVisible();
  await page.goto("/dashboard/billing/renew");
  await expect(main.getByRole("heading", { name: "Renovar / Alterar Plano" })).toBeVisible();
  await expect(main.getByText(/Valor acordado.*60,00/)).toBeVisible();
  await expect(main.getByText(/O responsável pela plataforma registra a renovação/)).toBeVisible();
  expect(await audit.query(`SELECT count(*) FROM subscription_payment_events WHERE organization_id=${q(audit.org)}`)).toBe("0");
});
