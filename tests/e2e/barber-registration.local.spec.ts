import sharp from "sharp";
import { test, expect, q } from "../helpers/browser-audit";

test("proprietário cadastra, remove e reativa barbeiro na equipe e na página inicial", async ({ page, request, audit, baseURL }) => {
  test.setTimeout(90_000);
  const org = await audit.query("SELECT id FROM organizations WHERE slug='barber-on-local'");
  const name = `Barbeiro de cadastro ${audit.marker}`;
  const email = `cadastro-${audit.marker}@example.invalid`;
  const phone = "(82) 99999-1212";
  const list = "/dashboard/equipe/funcionarios";
  const landingTeam = page.locator("#barbeiros");
  const photo = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#23456a" } }).png().toBuffer();

  try {
    await audit.login();
    await page.context().addCookies([{ name: "barber_active_org", value: org, url: baseURL! }]);
    await page.goto(list);
    await page.getByRole("link", { name: "Cadastrar barbeiro" }).click();
    await page.getByLabel("Nome completo").fill(name);
    await page.getByLabel("E-mail de contato").fill(email);
    await page.getByLabel("Telefone profissional").fill(phone);
    await page.getByLabel("Data de entrada").fill("2026-12-01");
    await page.getByLabel("Foto de perfil").setInputFiles({ name: "perfil.png", mimeType: "image/png", buffer: photo });
    await page.getByRole("button", { name: "Cadastrar barbeiro" }).click();
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
    await expect(page.getByText(email, { exact: true })).toBeVisible();
    await expect(page.getByText(phone, { exact: true })).toBeVisible();
    const detail = new URL(page.url()).pathname;
    const membershipId = detail.split("/").at(-1)!;
    const avatar = `/api/barber-avatar/${membershipId}`;
    expect(await audit.query(`SELECT banned_until > now() FROM auth.users u JOIN memberships m ON m.user_id=u.id WHERE m.id=${q(membershipId)}`)).toBe("t");

    await page.getByRole("link", { name: "Voltar para funcionários" }).click();
    await page.getByPlaceholder("Nome ou e-mail...").fill(email);
    await page.getByRole("button", { name: "Filtrar" }).click();
    await expect(page.getByRole("row").filter({ hasText: email })).toContainText(name);
    await page.goto("/");
    await expect(landingTeam.getByRole("heading", { name, exact: true })).toBeVisible();
    await expect(landingTeam.getByRole("img", { name, exact: true })).toHaveAttribute("src", avatar);
    await expect(landingTeam).not.toContainText(email);
    await expect(landingTeam).not.toContainText(phone);
    const image = await request.get(avatar);
    expect(image.ok()).toBe(true);
    expect(image.headers()["content-type"]).toBe("image/webp");
    await audit.query(`UPDATE employee_profiles SET is_available_for_booking=false WHERE membership_id=${q(membershipId)}`);
    await page.reload();
    await expect(landingTeam.getByRole("heading", { name, exact: true })).toHaveCount(0);
    expect((await request.get(avatar)).status()).toBe(404);
    expect((await page.request.get(avatar)).status()).toBe(200);
    await audit.query(`UPDATE employee_profiles SET is_available_for_booking=true WHERE membership_id=${q(membershipId)}`);
    await page.goto("/dashboard/profissionais");
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();

    await page.goto(`${list}/novo`);
    await page.getByLabel("Nome completo").fill(name);
    await page.getByLabel("E-mail de contato").fill(email.toUpperCase());
    await page.getByRole("button", { name: "Cadastrar barbeiro" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Este e-mail já está cadastrado" })).toBeVisible();

    await page.goto(detail);
    await page.getByRole("button", { name: "Remover barbeiro" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Confirmar remoção" }).click();
    await expect(page.getByRole("button", { name: "Reativar barbeiro" })).toBeVisible();
    await page.goto("/");
    await expect(landingTeam.getByRole("heading", { name, exact: true })).toHaveCount(0);
    expect((await request.get(avatar)).status()).toBe(404);
    await page.goto("/dashboard/profissionais");
    await expect(page.getByRole("heading", { name, exact: true })).toHaveCount(0);

    await page.goto(detail);
    await page.getByRole("button", { name: "Reativar barbeiro" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Confirmar reativação" }).click();
    await expect(page.getByRole("button", { name: "Remover barbeiro" })).toBeVisible();
    await page.goto("/");
    await expect(landingTeam.getByRole("heading", { name, exact: true })).toBeVisible();
    expect((await request.get(avatar)).status()).toBe(200);
  } finally {
    // Only the synthetic local test identities are removed, including any unused retry identity.
    await audit.query(`DELETE FROM auth.users WHERE email LIKE '%@barberon-staff.invalid' AND raw_user_meta_data->>'full_name'=${q(name)}`);
  }
});

test("cadastro aceita foto vazia e é reservado ao proprietário", async ({ page, audit }) => {
  const name = `Barbeiro sem foto ${audit.marker}`;
  const email = `sem-foto-${audit.marker}@example.invalid`;
  const form = "/dashboard/equipe/funcionarios/novo";
  await audit.login(1);
  await page.goto(form);
  await expect(page.getByRole("heading", { name: "Cadastrar barbeiro" })).toHaveCount(0);

  try {
    await audit.login();
    await page.goto(form);
    await page.getByLabel("Nome completo").fill(name);
    await page.getByLabel("E-mail de contato").fill(email);
    await page.getByRole("button", { name: "Cadastrar barbeiro" }).click();
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
    expect(await audit.query(`SELECT count(*) FROM employee_profiles e JOIN barber_profile_photos p USING (membership_id) WHERE e.organization_id=${q(audit.org)} AND e.professional_email=${q(email)}`)).toBe("0");
  } finally {
    await audit.query(`DELETE FROM auth.users WHERE email LIKE '%@barberon-staff.invalid' AND raw_user_meta_data->>'full_name'=${q(name)}`);
  }
});
