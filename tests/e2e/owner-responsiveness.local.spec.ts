import type { Page } from "@playwright/test";
import { test, expect, q } from "../helpers/browser-audit";

const viewports = [
  { width: 320, height: 568 }, { width: 360, height: 800 },
  { width: 390, height: 844 }, { width: 430, height: 932 },
  { width: 844, height: 390 },
];

const dashboardRoutes = [
  "/dashboard/agenda", "/dashboard/agenda/novo", "/dashboard/expedientes",
  "/dashboard/comandas", "/dashboard/caixa", "/dashboard/financeiro/receber",
  "/dashboard/equipe/funcionarios", "/dashboard/equipe/funcionarios/novo",
  "/dashboard/clientes", "/dashboard/estoque", "/dashboard/relatorios/agendamentos",
  "/dashboard/agenda-publica", "/dashboard/whatsapp/configuracoes", "/dashboard/billing",
];

function layout(page: Page) {
  return page.evaluate(() => {
    const root = document.documentElement;
    const width = root.clientWidth;
    const overflow = root.scrollWidth - width;
    const protruding = overflow > 1 ? [...document.querySelectorAll("main *")].flatMap(element => {
      const box = element.getBoundingClientRect();
      if (!box.width || box.right <= width + 1) return [];
      return [{ tag: element.tagName, text: element.textContent?.trim().slice(0, 70), right: Math.round(box.right) }];
    }).slice(0, 8) : [];
    return { path: location.pathname, width, overflow, protruding };
  });
}

for (const viewport of viewports) {
  test.describe(`${viewport.width} × ${viewport.height}`, () => {
    test.use({ viewport, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });

    test("vitrine, reserva e dashboard cabem no celular e aceitam toque", async ({ page, audit }, info) => {
      test.setTimeout(120_000);
      const samples: Awaited<ReturnType<typeof layout>>[] = [];
      async function checkLayout(label: string) {
        const result = await layout(page);
        samples.push(result);
        expect.soft(result.width, label).toBe(viewport.width);
        expect.soft(result.overflow, `${label} ganhou rolagem horizontal`).toBeLessThanOrEqual(1);
        if (result.overflow > 1) {
          await page.screenshot({ path: info.outputPath(`rolagem-horizontal-${samples.length}.png`), fullPage: true });
        }
      }

      try {
        await page.goto("/");
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await checkLayout("Vitrine");
        await page.locator("#agendar").getByRole("button", { name: /Corte masculino/ }).first().tap();
        const dialog = page.getByRole("dialog", { name: "Agendar horário" });
        await expect(dialog).toBeVisible();
        const bounds = await dialog.boundingBox();
        expect.soft(bounds!.x, "lado esquerdo do modal").toBeGreaterThanOrEqual(0);
        expect.soft(bounds!.x + bounds!.width, "lado direito do modal").toBeLessThanOrEqual(viewport.width + 1);
        await page.screenshot({ path: info.outputPath("reserva.png") });
        await dialog.getByRole("button", { name: "Fechar agendamento" }).tap();
        await expect(dialog).toBeHidden();

        await page.goto("/login");
        await expect(page.getByRole("button", { name: "Entrar", exact: true })).toBeVisible();
        await checkLayout("Login");
        await audit.login();
        const sidebar = page.locator("aside nav");
        if (viewport.width < 768) {
          const menu = page.getByRole("button", { name: "Abrir menu", exact: true });
          await menu.tap();
          await expect(menu).toHaveAttribute("aria-expanded", "true");
          await sidebar.getByRole("link", { name: "Agendamentos", exact: true }).tap();
          await expect(page).toHaveURL(/\/dashboard\/agenda$/);
          await expect(menu).toHaveAttribute("aria-expanded", "false");
        } else {
          await expect(sidebar.getByRole("link", { name: "Agendamentos", exact: true })).toBeVisible();
        }

        for (const route of dashboardRoutes) {
          await test.step(route, async () => {
            const response = await page.goto(route);
            expect.soft(response?.status(), route).toBe(200);
            expect.soft(new URL(page.url()).pathname, route).toBe(route);
            await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toBeVisible();
            await checkLayout(route);
          });
        }

        await page.goto("/dashboard/comandas");
        const notes = `Comanda em tela pequena ${audit.marker}`;
        await page.getByLabel("Profissional", { exact: true }).selectOption(audit.barber);
        await page.getByPlaceholder("Nome do cliente, preferências...").fill(notes);
        await page.getByRole("button", { name: "Abrir Comanda", exact: true }).tap();
        await expect.poll(() => audit.query(`SELECT id FROM orders WHERE organization_id=${q(audit.org)} AND notes=${q(notes)}`)).toMatch(/^[a-f0-9-]{36}$/);
        await expect(page.getByRole("main").getByRole("link", { name: /Aberta.*Barbeiro/ })).toBeVisible();
        await checkLayout("Comandas com dados");
        await page.getByRole("main").getByRole("link", { name: "Finalizadas", exact: true }).tap();
        await expect(page).toHaveURL(/\/dashboard\/comandas\?status=completed$/);
        await expect(page.getByText("Nenhuma comanda encontrada")).toBeVisible();
        await page.getByRole("main").getByRole("link", { name: "Abertas", exact: true }).tap();
        await expect(page.getByRole("main").getByRole("link", { name: /Aberta.*Barbeiro/ })).toBeVisible();

        await page.goto("/dashboard/equipe/funcionarios/novo");
        await page.getByLabel("Nome completo").tap();
        await page.getByLabel("Nome completo").fill(`Barbeiro em teste ${audit.marker}`);
        const submit = page.getByRole("button", { name: "Cadastrar barbeiro", exact: true });
        await submit.scrollIntoViewIfNeeded();
        await expect(submit).toBeInViewport();
        await page.screenshot({ path: info.outputPath("cadastro-barbeiro.png") });
      } finally {
        await info.attach("mobile-layout", { body: JSON.stringify({ viewport, samples }, null, 2), contentType: "application/json" });
      }
    });
  });
}
