import { test, expect } from "../helpers/browser-audit";

test("a página inicial do dashboard cabe em 390 px após fechar o menu lateral", async ({ page, audit }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await audit.login();
  await page.goto("/dashboard/billing/renew");
  const menu = page.getByRole("button", { name: "Abrir menu" });
  await menu.click();
  await expect(menu).toHaveAttribute("aria-expanded", "true");
  await page.locator('aside nav a[href="/dashboard"]').click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(menu).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("heading", { name: "Olá, Bem-vindo!" })).toBeVisible();

  const layout = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const offenders = [...document.querySelectorAll("main *")].flatMap(element => {
      const bounds = element.getBoundingClientRect();
      return bounds.right > width + 1 && bounds.width > 0 ? [{
        tag: element.tagName, className: element.getAttribute("class"), right: bounds.right,
      }] : [];
    });
    return { width, scrollWidth: document.documentElement.scrollWidth, offenders: offenders.slice(0, 12) };
  });
  await info.attach("layout", { body: JSON.stringify(layout), contentType: "application/json" });
  expect(layout.scrollWidth).toBeLessThanOrEqual(layout.width + 1);
});
