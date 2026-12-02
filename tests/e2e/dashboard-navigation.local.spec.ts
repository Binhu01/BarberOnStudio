import { test, expect } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

function pages(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? pages(join(directory, entry.name)) : [join(directory, entry.name)],
  );
}
const routes = pages("src/app/dashboard")
  .filter((file) => file.endsWith("page.tsx") && !file.includes("["))
  .map(
    (file) =>
      "/" +
      relative("src/app", file)
        .split(sep)
        .join("/")
        .replace(/\/page\.tsx$/, ""),
  )
  // A receipt needs an existing order_id; platform administration uses a separate account.
  .filter(
    (route) =>
      !route.startsWith("/dashboard/admin/") &&
      ![
        "/dashboard/diag",
        "/dashboard/diag-client",
        "/dashboard/compras/recebimentos/novo",
      ].includes(route),
  )
  .sort();

for (const width of [1440, 390]) {
test(`navega pelos módulos do dashboard com o proprietário local (${width}px)`, async ({
  page,
  baseURL,
}, testInfo) => {
  test.skip(process.env.BARBER_LOCAL_E2E !== "1", "Exige o Supabase funcional local.");
  test.setTimeout(300000);
  const origin = new URL(baseURL!);
  expect(origin.protocol).toBe("http:");
  expect(["localhost", "127.0.0.1"]).toContain(origin.hostname);
  expect(origin.port).toBe("3000");
  const [login] = JSON.parse(
    readFileSync(".test-artifacts/local-stack/credentials.json", "utf8"),
  ) as { email: string; password: string }[];
  expect(login.email).toMatch(/@barberon\.local\.test$/);
  await page.route("**/auth/v1/token**", async (route) => {
    const target = new URL(route.request().url());
    if (
      target.protocol !== "http:" ||
      !["127.0.0.1", "localhost"].includes(target.hostname) ||
      target.port !== "54321"
    ) {
      await route.abort();
      throw new Error("Autenticação remota não é permitida neste teste");
    }
    await route.continue();
  });
  await page.setViewportSize({ width, height: 1000 });
  const errors: string[] = [];
  const inventory: unknown[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/login");
  await page.getByLabel("E-mail", { exact: true }).fill(login.email);
  await page.getByLabel("Senha", { exact: true }).fill(login.password);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  const results: { route: string; finalURL: string; status: number }[] = [];
  const failures: { route: string; error: string }[] = [];
  for (const route of routes)
    await test.step(route, async () => {
      try {
        const response = await page.goto(route, { waitUntil: "networkidle" });
        expect(response?.status(), route).toBe(200);
        await expect(page.getByRole("heading").first()).toBeVisible();
        await expect(
          page.getByRole("heading", { name: "Algo deu errado", exact: true }),
        ).toHaveCount(0);
        await expect(page.locator("aside")).toHaveCount(1);
        expect(errors, route).toEqual([]);
        inventory.push(await page.evaluate((route) => ({
          route,
          buttons: Array.from(document.querySelectorAll('main button')).filter(e => e.getClientRects().length).map(e => ({ text: e.textContent?.trim(), label: e.getAttribute('aria-label'), title: e.getAttribute('title') })),
          fields: Array.from(document.querySelectorAll('main input,main select,main textarea')).map(e => ({ id: e.id, name: e.getAttribute('name'), type: e.getAttribute('type'), placeholder: e.getAttribute('placeholder'), labels: 'labels' in e ? Array.from((e as HTMLInputElement).labels ?? []).map(l => l.textContent?.trim()) : [] })),
          overflow: document.documentElement.scrollWidth > innerWidth+1,
        }), route));
        results.push({ route, finalURL: page.url(), status: response!.status() });
      } catch (error) {
        failures.push({ route, error: error instanceof Error ? error.message : String(error) });
      } finally {
        errors.length = 0;
      }
    });
  await testInfo.attach("navigation-results", {
    body: JSON.stringify(results, null, 2),
    contentType: "application/json",
  });
  await testInfo.attach("module-inventory", {body: JSON.stringify(inventory,null,2),contentType:"application/json"});
  expect(failures).toEqual([]);
});

}
