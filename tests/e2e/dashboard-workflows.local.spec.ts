import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";

const docker = "C:/Program Files/Docker/Docker/resources/bin/docker.exe";
const literal = (value: string) => "'" + value.replace(/'/g, "''") + "'";
function query(sql: string) {
  const endpoint = execFileSync(
    docker,
    ["context", "inspect", "desktop-linux", "--format", "{{.Endpoints.docker.Host}}"],
    { encoding: "utf8" },
  ).trim();
  expect(endpoint).toBe("npipe:////./pipe/dockerDesktopLinuxEngine");
  return execFileSync(
    docker,
    [
      "--context",
      "desktop-linux",
      "exec",
      "supabase_db_barber-on-functional-local",
      "psql",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-At",
      "-v",
      "ON_ERROR_STOP=1",
      "-c",
      sql,
    ],
    { encoding: "utf8" },
  ).trim();
}

test.describe("Pendências do dashboard — banco local", () => {
  test.skip(
    process.env.BARBER_LOCAL_E2E !== "1" || process.platform !== "win32",
    "Exige o Docker Desktop/Supabase local de testes no Windows.",
  );
  test.use({ timezoneId: "America/Sao_Paulo" });
  for (const width of [1440, 390]) {
    test(`cadastros, isolamento, financeiro e profissional (${width}px)`, async ({
      page,
      baseURL,
    }, testInfo) => {
      test.setTimeout(180000);
      const url = new URL(baseURL!);
      expect(["127.0.0.1", "localhost"]).toContain(url.hostname);
      expect(url.protocol).toBe("http:");
      expect(url.port).toBe("3000");
      const [login] = JSON.parse(
        await readFile(".test-artifacts/local-stack/credentials.json", "utf8"),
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
          throw new Error("Auth remoto bloqueado neste teste.");
        }
        await route.continue();
      });
      const owner = query(`SELECT id FROM auth.users WHERE email=${literal(login.email)}`);
      expect(owner).toMatch(/^[0-9a-f-]{36}$/);
      const activeOrg = query("SELECT id FROM organizations WHERE slug='barber-on-local'");
      const marker = `${width}-${Date.now()}`,
        slug = "qa-isolation-" + marker;
      const foreignOrg = query(
        `SELECT create_organization_with_owner(${literal(owner)},'Empresa de teste de isolamento',${literal(slug)})`,
      );
      query(`SELECT activate_initial_subscription(${literal(foreignOrg)},${literal(owner)})`);
      const foreignCustomer = crypto.randomUUID();
      try {
        query(
          `UPDATE memberships SET status='suspended' WHERE organization_id=${literal(foreignOrg)} AND user_id=${literal(owner)}; INSERT INTO customers(id,organization_id,name) VALUES(${literal(foreignCustomer)},${literal(foreignOrg)},'Cliente de outra empresa');`,
        );
        await page.setViewportSize({ width, height: 1000 });
        await page.goto("/login");
        await page.getByLabel("E-mail", { exact: true }).fill(login.email);
        await page.getByLabel("Senha", { exact: true }).fill(login.password);
        await page.getByRole("button", { name: "Entrar", exact: true }).click();
        await expect(page).toHaveURL(/\/dashboard$/);
        await page
          .context()
          .addCookies([
            { name: "barber_active_org", value: foreignOrg, url: baseURL!, sameSite: "Lax" },
          ]);

        const customerName = "Cliente sem email E2E " + marker;
        await page.goto("/dashboard/clientes/novo");
        await page.getByLabel("Nome *", { exact: true }).fill(customerName);
        await page.getByRole("button", { name: "Criar cliente", exact: true }).click();
        await expect(page).toHaveURL(/\/dashboard\/clientes$/);
        const customer = JSON.parse(
          query(
            `SELECT row_to_json(c) FROM (SELECT id,organization_id,email FROM customers WHERE name=${literal(customerName)}) c`,
          ),
        ) as { id: string; organization_id: string; email: string | null };
        expect(customer.organization_id).toBe(activeOrg);
        expect(customer.email).toBeNull();
        await page.goto("/dashboard/clientes/" + foreignCustomer);
        // A streamed Next.js notFound response can retain HTTP 200; assert the denial UI.
        await expect(page.getByRole("heading", { name: "404", exact: true })).toBeVisible();
        await expect(page.getByText("Cliente de outra empresa", { exact: true })).toHaveCount(0);

        const accountName = "Conta E2E " + marker;
        await page.goto("/dashboard/financeiro/contas");
        await page.getByRole("button", { name: "Nova Conta", exact: true }).click();
        const accountDialog = page.getByRole("dialog", { name: "Nova Conta", exact: true });
        await accountDialog.getByLabel("Nome da conta *", { exact: true }).fill(accountName);
        await accountDialog.getByLabel("Tipo de conta *", { exact: true }).selectOption("cash");
        await accountDialog.getByLabel("Saldo inicial (R$)", { exact: true }).fill("125.50");
        await accountDialog.getByRole("button", { name: "Salvar", exact: true }).click();
        await expect(accountDialog).not.toBeVisible();
        await page.reload();
        await expect(page.getByText(accountName, { exact: true })).toBeVisible();
        const balance = JSON.parse(
          query(
            `SELECT row_to_json(t) FROM (SELECT a.id,(SELECT sum(amount) FROM financial_transactions t WHERE t.financial_account_id=a.id) balance FROM financial_accounts a WHERE a.name=${literal(accountName)} AND a.organization_id=${literal(activeOrg)}) t`,
          ),
        ) as { id: string; balance: number };
        expect(Number(balance.balance)).toBe(125.5);
        await page.getByRole("button", { name: "Nova Conta", exact: true }).click();
        await accountDialog.getByLabel("Nome da conta *", { exact: true }).fill(accountName);
        await accountDialog.getByRole("button", { name: "Salvar", exact: true }).click();
        await expect(accountDialog.getByRole("alert")).toHaveText(
          "Já existe uma conta com esse nome.",
        );
        await expect(accountDialog.getByLabel("Nome da conta *", { exact: true })).toHaveValue(
          accountName,
        );
        await accountDialog.getByRole("button", { name: "Voltar", exact: true }).click();

        const receiptName = "Recebível E2E " + marker;
        await page.goto("/dashboard/financeiro/receber");
        await page.getByRole("button", { name: "Novo Recebível", exact: true }).click();
        const receiptDialog = page.getByRole("dialog", { name: "Novo Recebível", exact: true });
        await receiptDialog.getByLabel("Buscar cliente", { exact: true }).fill(customerName);
        await receiptDialog.getByLabel("Cliente *", { exact: true }).selectOption(customer.id);
        await receiptDialog.getByLabel("Valor (R$) *", { exact: true }).fill("80.25");
        await receiptDialog.getByLabel("Descrição *", { exact: true }).fill(receiptName);
        await receiptDialog.getByRole("button", { name: "Salvar", exact: true }).click();
        await expect(receiptDialog).not.toBeVisible();
        await page.goto("/dashboard/financeiro/receber?search=" + encodeURIComponent(receiptName));
        await page.reload();
        await expect(page.getByText(receiptName, { exact: true })).toBeVisible();
        const receipt = JSON.parse(
          query(
            `SELECT row_to_json(r) FROM (SELECT organization_id,status,original_amount,amount_received FROM receivables WHERE description=${literal(receiptName)}) r`,
          ),
        );
        expect(receipt).toMatchObject({
          organization_id: activeOrg,
          status: "open",
          original_amount: 80.25,
          amount_received: 0,
        });

        const expenseName = "Despesa E2E " + marker;
        await page.goto("/dashboard/financeiro/pagar");
        await page.getByRole("button", { name: "Nova Despesa", exact: true }).click();
        const expenseDialog = page.getByRole("dialog", { name: "Nova Despesa", exact: true });
        await expenseDialog
          .getByLabel("Fornecedor ou destinatário *", { exact: true })
          .fill("Fornecedor de Teste");
        await expenseDialog.getByLabel("Valor (R$) *", { exact: true }).fill("25.50");
        await expenseDialog.getByLabel("Descrição *", { exact: true }).fill(expenseName);
        expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(
          false,
        );
        await page.screenshot({
          path: testInfo.outputPath("nova-despesa.png"),
          animations: "disabled",
        });
        await expenseDialog.getByRole("button", { name: "Salvar", exact: true }).click();
        await expect(expenseDialog).not.toBeVisible();
        await page.goto("/dashboard/financeiro/pagar?search=" + encodeURIComponent(expenseName));
        await page.reload();
        await expect(page.getByText(expenseName, { exact: true })).toBeVisible();
        const expense = JSON.parse(
          query(
            `SELECT row_to_json(p) FROM (SELECT organization_id,status,original_amount,amount_paid FROM payables WHERE description=${literal(expenseName)}) p`,
          ),
        );
        expect(expense).toMatchObject({
          organization_id: activeOrg,
          status: "open",
          original_amount: 25.5,
          amount_paid: 0,
        });

        const orderNote = "Comanda com profissional E2E " + marker;
        await page.goto("/dashboard/comandas");
        await page
          .getByLabel("Profissional", { exact: true })
          .selectOption({ label: "Barbeiro de Teste 1" });
        await page.getByPlaceholder("Nome do cliente, preferências...").fill(orderNote);
        await page.getByRole("button", { name: "Abrir Comanda", exact: true }).click();
        await expect
          .poll(() => query(`SELECT count(*) FROM orders WHERE notes=${literal(orderNote)}`))
          .toBe("1");
        const order = JSON.parse(
          query(
            `SELECT row_to_json(o) FROM (SELECT o.id,o.organization_id,o.assigned_barber_id,p.full_name FROM orders o JOIN memberships m ON m.id=o.assigned_barber_id JOIN profiles p ON p.id=m.user_id WHERE o.notes=${literal(orderNote)}) o`,
          ),
        ) as { id: string; organization_id: string; full_name: string };
        expect(order.organization_id).toBe(activeOrg);
        expect(order.full_name).toBe("Barbeiro de Teste 1");
        await expect(
          page
            .locator(`a[href="/dashboard/comandas/${order.id}"]`)
            .getByText(order.full_name, { exact: true }),
        ).toBeVisible();

        if (width === 1440) {
          const title = "Agenda compartilhada E2E " + marker;
          const start = new Date();
          start.setDate(start.getDate() + 4);
          start.setHours(14, 20, 0, 0);
          const format = (date: Date) =>
            `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}T${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
          await page.goto("/dashboard/agenda/novo");
          await page.getByLabel("Título *", { exact: true }).fill(title);
          await page.getByLabel("Início *", { exact: true }).fill(format(start));
          await page
            .getByLabel("Fim *", { exact: true })
            .fill(format(new Date(start.getTime() + 1800000)));
          await page.getByRole("button", { name: "Criar agendamento", exact: true }).click();
          await expect(page).toHaveURL(/\/dashboard\/agenda$/);
          await page
            .getByRole("article")
            .filter({ has: page.getByRole("heading", { name: title, exact: true }) })
            .getByRole("link")
            .click();
          await expect(page).toHaveURL(/\/dashboard\/agenda\/[0-9a-f-]{36}$/);
          const originalUrl = page.url(),
            documentLoads: string[] = [];
          page.on("request", (request) => {
            if (request.isNavigationRequest() && request.frame() === page.mainFrame())
              documentLoads.push(request.url());
          });
          await page.getByRole("button", { name: "Remarcar agendamento", exact: true }).click();
          const reschedule = page.getByRole("dialog", {
            name: "Remarcar agendamento",
            exact: true,
          });
          start.setDate(start.getDate() + 1);
          await reschedule
            .getByLabel("Nova data e horário de início *", { exact: true })
            .fill(format(start));
          await reschedule
            .getByLabel("Nova data e horário de término *", { exact: true })
            .fill(format(new Date(start.getTime() + 1800000)));
          await reschedule
            .getByRole("button", { name: "Confirmar remarcação", exact: true })
            .click();
          await expect(reschedule).not.toBeVisible();
          await expect(page).toHaveURL(originalUrl);
          await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
          expect(documentLoads).toEqual([]);
          const eventId = page.url().split("/").pop()!;
          await expect
            .poll(() =>
              query(
                `SELECT to_char(start_at AT TIME ZONE 'America/Sao_Paulo','YYYY-MM-DD"T"HH24:MI') FROM calendar_events WHERE id=${literal(eventId)}`,
              ),
            )
            .toBe(format(start));
          await page.getByRole("button", { name: "Cancelar agendamento", exact: true }).click();
          const cancel = page.getByRole("dialog", { name: "Cancelar agendamento", exact: true }),
            reason = "Cancelamento pelo detalhe E2E " + marker;
          await cancel.getByLabel("Motivo do cancelamento *", { exact: true }).fill(reason);
          await cancel.getByRole("button", { name: "Confirmar cancelamento", exact: true }).click();
          await expect(cancel).not.toBeVisible();
          await expect(page.getByText(reason, { exact: true }).first()).toBeVisible();
          expect(documentLoads).toEqual([]);
          expect(query(`SELECT status FROM calendar_events WHERE id=${literal(eventId)}`)).toBe(
            "cancelled",
          );
        }
      } finally {
        // Only the organization created by this test is removed; local business fixtures remain.
        query(
          `DELETE FROM organizations WHERE id=${literal(foreignOrg)} AND slug=${literal(slug)} AND created_by=${literal(owner)}`,
        );
      }
    });
  }
});
