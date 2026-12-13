import { randomInt } from "node:crypto";
import { CLUB_REQUEST_SOURCE } from "../../src/lib/club-on";
import { expect, noPageOverflow, q, test } from "../helpers/browser-audit";

test.describe.configure({ timeout: 120_000 });
test.use({ actionTimeout: 10_000, navigationTimeout: 15_000 });

test("os planos legados não aparecem na agenda pública", async ({ audit, page }) => {
  const landingOrg = await audit.query("SELECT id FROM organizations WHERE slug='barber-on-local'");
  const legacyName = "CLUB ON PRATA 89,99";
  const legacyOuroName = "CLUB ON OURO 109,99";
  const legacyId = await audit.query(`INSERT INTO barber_services(organization_id,name,price,duration_minutes)
    VALUES(${q(landingOrg)},${q(legacyName)},0.01,15) RETURNING id`);

  try {
    await audit.query(`INSERT INTO barber_services(organization_id,name,price,duration_minutes)
      VALUES(${q(audit.org)},${q(legacyOuroName)},0.01,15)`);
    await page.goto("/");
    await expect(page.getByRole("region", { name: "Club On" })).toContainText("Club On Prata");
    await expect(page.locator("#agendar")).toContainText("Corte masculino");
    await expect(page.getByText(legacyName, { exact: true })).toHaveCount(0);

    await page.goto(`/agendar/${audit.slug}`);
    await expect(page.getByRole("button", { name: new RegExp(`Corte QA ${audit.marker}`) })).toBeVisible();
    await expect(page.getByText(legacyOuroName, { exact: true })).toHaveCount(0);
  } finally {
    await audit.query(`DELETE FROM barber_services WHERE id=${q(legacyId)}`);
  }
});

for (const { width, plan, price, selectedPackage } of [
  { width: 390, plan: "Club On Prata", price: "89,99", selectedPackage: "3 cortes de cabelo e 3 barbas" },
  { width: 1440, plan: "Club On Ouro", price: "109,99", selectedPackage: "4 cortes com hidratação ou pigmentação" },
]) {
  test(`solicitação do ${plan} aparece no painel (${width}px)`, async ({ audit, page, baseURL }, info) => {
    await page.setViewportSize({ width, height: 900 });
    const organization = await audit.query("SELECT id FROM organizations WHERE slug='barber-on-local'");
    const name = width === 390 ? "Cliente de teste Prata" : "Cliente de teste Ouro";
    const number = String(randomInt(1000, 9999));
    const phone = `558290000${number}`;
    const scope = `organization_id=${q(organization)} AND phone=${q(phone)} AND source=${q(CLUB_REQUEST_SOURCE)}`;
    const subscriptionScope = `organization_id=${q(organization)}`;
    const subscriptionsBefore = await audit.query(`SELECT count(*) FROM client_subscriptions WHERE ${subscriptionScope}`);

    try {
      await page.goto("/dashboard/assinaturas/solicitacoes");
      await expect(page).toHaveURL(/\/login(?:\?|$)/);
      await page.goto("/");
      await page.getByRole("link", { name: "Ver planos Club On" }).click();
      const club = page.getByRole("region", { name: "Club On" });
      await expect(club.getByRole("heading", { name: "Club On Prata" })).toBeVisible();
      await expect(club.getByRole("heading", { name: "Club On Ouro" })).toBeVisible();
      const prata = club.getByRole("article").filter({ has: page.getByRole("heading", { name: "Club On Prata", exact: true }) });
      const ouro = club.getByRole("article").filter({ has: page.getByRole("heading", { name: "Club On Ouro", exact: true }) });
      await expect(prata).toContainText("Escolha uma opção por mês");
      await expect(prata).toContainText("6 cortes com sobrancelha");
      await expect(prata).toContainText("3 cortes de cabelo e 3 barbas");
      await expect(ouro).toContainText("Escolha uma opção por mês");
      await expect(ouro).toContainText("2 cortes com barba");
      await expect(ouro).toContainText("6 cortes com sobrancelha");
      await expect(ouro).toContainText("4 cortes com hidratação ou pigmentação");
      const card = club.getByRole("article").filter({ has: page.getByRole("heading", { name: plan, exact: true }) });
      await expect(card).toContainText(price);
      await noPageOverflow(page);
      await club.screenshot({ path: info.outputPath("landing.png") });

      const trigger = card.getByRole("button", { name: "Solicitar contratação" });
      const dialog = page.getByRole("dialog", { name: `Solicitar ${plan}` });
      const submit = dialog.getByRole("button", { name: "Enviar solicitação" });
      await trigger.click();
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole("radio", { checked: true })).toHaveCount(0);
      await dialog.getByRole("radio", { name: selectedPackage }).check();
      await dialog.getByLabel("Nome").fill(name);
      await dialog.getByLabel("Telefone / WhatsApp").fill("123");
      await submit.click();
      await expect(dialog.getByRole("alert")).toContainText("telefone válido");
      await expect(dialog.getByLabel("Nome")).toHaveValue(name);
      await expect(dialog.getByLabel("Telefone / WhatsApp")).toHaveValue("123");
      await expect(dialog.getByRole("radio", { name: selectedPackage })).toBeChecked();
      await dialog.getByLabel("Telefone / WhatsApp").fill(`(82) 90000-${number}`);
      await expect(dialog.getByRole("alert")).toHaveCount(0);
      await dialog.screenshot({ path: info.outputPath("formulario.png") });
      await submit.click();
      const success = page.getByRole("dialog", { name: "Solicitação recebida" });
      await expect(success).toContainText(plan);
      await success.screenshot({ path: info.outputPath("confirmacao.png") });
      await success.getByRole("button", { name: "Concluir" }).click();

      await trigger.click();
      await dialog.getByRole("radio", { name: selectedPackage }).check();
      await dialog.getByLabel("Nome").fill(name);
      await dialog.getByLabel("Telefone / WhatsApp").fill(`+${phone}`);
      await submit.click();
      await expect(success).toBeVisible();
      expect(await audit.query(`SELECT count(*) FROM leads WHERE ${scope}`)).toBe("1");
      expect(await audit.query(`SELECT interest FROM leads WHERE ${scope}`)).toBe(plan);
      expect(await audit.query(`SELECT club_package FROM leads WHERE ${scope}`)).toBe(selectedPackage);
      expect(await audit.query(`SELECT count(*) FROM client_subscriptions WHERE ${subscriptionScope}`)).toBe(subscriptionsBefore);

      await audit.login();
      await page.goto("/dashboard/assinaturas/solicitacoes");
      await expect(page.getByText("Nenhuma solicitação de assinatura recebida.")).toBeVisible();

      await page.context().addCookies([{ name: "barber_active_org", value: organization, url: baseURL!, sameSite: "Lax" }]);
      await page.goto("/dashboard/assinaturas");
      await page.getByRole("link", { name: "Solicitações do site" }).click();
      await expect(page.getByRole("heading", { name: "Solicitações de assinatura" })).toBeVisible();
      const request = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name, exact: true }) });
      await expect(request).toContainText(`+${phone}`);
      await expect(request).toContainText(plan);
      await expect(request).toContainText(price);
      await expect(request).toContainText(selectedPackage);
      await noPageOverflow(page);
      await page.screenshot({ path: info.outputPath("painel.png") });
      await request.getByRole("link", { name: "Ver solicitação" }).click();
      await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
      await expect(page.getByText(selectedPackage, { exact: true })).toBeVisible();
    } finally {
      await audit.query(`DELETE FROM leads WHERE ${scope}`);
    }
  });
}
