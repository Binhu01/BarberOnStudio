import { test as base, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { localPostgres, sqlLiteral as q } from "./local-postgres";

type Login = { email: string; password: string };
export interface AuditSession {
  org: string; slug: string; marker: string; owner: string; barber: string;
  customer: string; product: string; service: string; warehouse: string; account: string; register: string;
  credentials: Login[];
  query: ReturnType<typeof localPostgres>;
  login: (index?: number) => Promise<void>;
}
export { expect, q };

export async function noPageOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
}
export const test = base.extend<{ audit: AuditSession }>({
  audit: async ({ page, baseURL }, runFixture, info) => {
    base.skip(process.env.BARBER_LOCAL_E2E !== "1" || process.platform !== "win32", "Requer Supabase/Docker local.");
    const origin = new URL(baseURL!);
    expect(origin.protocol).toBe("http:");
    expect(["127.0.0.1", "localhost"]).toContain(origin.hostname);
    expect(origin.port).toBe("3000");
    const credentials = JSON.parse(await readFile(".test-artifacts/local-stack/credentials.json", "utf8")) as Login[];
    for (const item of credentials) expect(item.email).toMatch(/@barberon\.local\.test$/);
    const query = localPostgres(), marker = Date.now().toString(36) + crypto.randomUUID().slice(0, 5);
    const slug = "qa-browser-" + marker;
    const errors: string[] = [], failedResponses: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("response", response => { if (response.status() >= 500 && new URL(response.url()).hostname === origin.hostname) failedResponses.push(response.status() + " " + new URL(response.url()).pathname); });
    // Browser requests cannot escape the test hosts. External maps/embeds are
    // recorded as dependencies, rather than exercised against third parties.
    const external = new Set<string>();
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (["127.0.0.1", "localhost"].includes(url.hostname) && ["3000", "54321"].includes(url.port)) return route.continue();
      external.add(url.origin);
      return route.fulfill({ status: 200, contentType: "text/html", body: "" });
    });
    const owner = await query(`SELECT id FROM auth.users WHERE email=${q(credentials[0].email)}`);
    const staff = await query(`SELECT id FROM auth.users WHERE email=${q(credentials[1].email)}`);
    const org = await query(`SELECT create_organization_with_owner(${q(owner)},'Auditoria de navegador ${marker}',${q(slug)})`);
    try {
      await query(`SELECT activate_initial_subscription(${q(org)},${q(owner)})`);
      const barber = await query(`INSERT INTO memberships(organization_id,user_id,role,status) VALUES(${q(org)},${q(staff)},'EMPLOYEE','active') RETURNING id`);
      await query(`INSERT INTO employee_profiles(organization_id,membership_id,job_title) VALUES(${q(org)},${q(barber)},'Barbeiro QA')`);
      await query(`INSERT INTO barbershop_settings(organization_id,shop_name,public_slug,booking_enabled,allow_online_booking,allow_barber_selection,min_advance_hours,default_timezone) VALUES(${q(org)},'Auditoria de navegador',${q(slug)},true,true,true,0,'America/Sao_Paulo')`);
      await query(`INSERT INTO barber_schedules(organization_id,membership_id,day_of_week,is_working_day,start_time,end_time,lunch_start,lunch_end) SELECT ${q(org)},${q(barber)},day,true,'09:00','18:00','12:00','13:00' FROM generate_series(0,6) day`);
      const customer = await query(`INSERT INTO customers(organization_id,name,email,phone) VALUES(${q(org)},'Cliente QA ${marker}','qa-${marker}@example.invalid','82999990001') RETURNING id`);
      const product = await query(`INSERT INTO products(organization_id,name,sku,sale_price,cost_price,track_inventory,minimum_stock) VALUES(${q(org)},'Pomada QA ${marker}',${q('QA-'+marker)},35,10,true,2) RETURNING id`);
      const service = await query(`INSERT INTO barber_services(organization_id,name,price,duration_minutes) VALUES(${q(org)},'Corte QA ${marker}',35,30) RETURNING id`);
      const warehouse = await query(`SELECT id FROM warehouses WHERE organization_id=${q(org)} AND is_default`);
      await query(`INSERT INTO inventory_balances(organization_id,product_id,warehouse_id,quantity_on_hand) VALUES(${q(org)},${q(product)},${q(warehouse)},50)`);
      const account = await query(`SELECT create_financial_account_atomic(${q(org)},${q(owner)},${q(crypto.randomUUID())},'Conta QA','cash',NULL,NULL,500)`);
      const register = await query(`INSERT INTO cash_registers(organization_id,name) VALUES(${q(org)},'Caixa QA') RETURNING id`);
      const login = async (index = 0) => {
        await page.context().clearCookies();
        await page.goto("/login");
        await page.getByLabel("E-mail", { exact: true }).fill(credentials[index].email);
        await page.getByLabel("Senha", { exact: true }).fill(credentials[index].password);
        await page.getByRole("button", { name: "Entrar", exact: true }).click();
        await expect(page).toHaveURL(/\/dashboard$/);
        await page.context().addCookies([{ name: "barber_active_org", value: org, url: baseURL!, sameSite: "Lax" }]);
        await page.goto("/dashboard");
      };
      await runFixture({ org, slug, marker, owner, barber, customer, product, service, warehouse, account, register, credentials, query, login });
    } finally {
      await info.attach("browser-diagnostics", { body: JSON.stringify({ marker, errors, failedResponses, externalDependencies: [...external] }, null, 2), contentType: "application/json" });
      // These are exclusively loopback fixtures owned by this test. Production
      // audit rows are retained; scoped fixture cleanup must release RESTRICT FKs.
      await query(`DELETE FROM license_external_payments WHERE organization_id=${q(org)}`);
      await query(`DELETE FROM license_admin_operations WHERE organization_id=${q(org)}`);
      await query(`DELETE FROM organizations WHERE id=${q(org)} AND slug=${q(slug)} AND created_by=${q(owner)}`);
    }
  },
});
