import { test, expect, q, type AuditSession } from "../helpers/browser-audit";
import type { Page } from "@playwright/test";
test.use({ actionTimeout: 15000, navigationTimeout: 30000 });

const field = (page: Page, label: string) => page.locator("label").filter({ hasText: new RegExp("^" + label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$") }).locator("..").locator("input,select,textarea").first();
async function openComanda(page: Page, audit: AuditSession, suffix: string) {
  const notes = `Comanda ${suffix} ${audit.marker}`;
  await page.goto("/dashboard/comandas");
  await page.getByLabel("Profissional", { exact: true }).selectOption(audit.barber);
  await page.getByPlaceholder("Nome do cliente, preferências...").fill(notes);
  await page.getByRole("button", { name: "Abrir Comanda", exact: true }).click();
  await expect.poll(() => audit.query(`SELECT count(*) FROM orders WHERE organization_id=${q(audit.org)} AND notes=${q(notes)}`)).toBe("1");
  const id = await audit.query(`SELECT id FROM orders WHERE organization_id=${q(audit.org)} AND notes=${q(notes)}`);
  const number = await audit.query(`SELECT comanda_number FROM orders WHERE id=${q(id)}`);
  expect(number).toMatch(/^[1-9]\d*$/);
  await expect(page.locator(`a[href='/dashboard/comandas/${id}']`)).toContainText(`#${number.padStart(3, "0")}`);
  await page.locator(`a[href='/dashboard/comandas/${id}']`).click();
  await expect(page.getByRole("heading", { name: `Comanda #${number.padStart(3, "0")}`, exact: true })).toBeVisible();
  return id;
}
async function addService(page: Page, description: string, price = "35") {
  await page.getByText("Serviço avulso", { exact: true }).click();
  await page.getByPlaceholder("Nome do serviço...").fill(description);
  await page.getByPlaceholder("Preço", { exact: true }).fill(price);
  await page.getByRole("button", { name: "Adicionar serviço avulso", exact: true }).click();
  await expect(page.getByText(description, { exact: true })).toBeVisible();
}

for (const width of [1440, 390]) {
  test(`caixa, movimentações, itens e fechamento real em dinheiro (${width}px)`, async ({ page, audit }, info) => {
    test.setTimeout(240000);
    await page.setViewportSize({ width, height: 1000 });
    await audit.login();
    await page.goto("/dashboard/caixa");
    await field(page, "Caixa").selectOption(audit.register);
    await field(page, "Fundo de Troco (R$)").fill("100");
    await page.getByRole("button", { name: "Abrir Caixa", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Caixa Aberto", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Depósito", exact: true }).click();
    await field(page, "Valor (R$)").fill("20");
    await field(page, "Descrição").fill("Suprimento QA");
    await page.getByRole("button", { name: "Registrar", exact: true }).click();
    await expect(page.getByText("Suprimento QA", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Retirada", exact: true }).click();
    await field(page, "Valor (R$)").fill("10");
    await field(page, "Descrição").fill("Sangria QA");
    await page.getByRole("button", { name: "Registrar", exact: true }).click();
    await expect(page.getByText("Sangria QA", { exact: true })).toBeVisible();
    const id = await openComanda(page, audit, "paga");
    await addService(page, `Corte executado ${audit.marker}`);
    await field(page, "Forma de Pagamento").selectOption("cash");
    await field(page, "Desconto (R$)").fill("5");
    await page.getByRole("button", { name: "Finalizar Comanda", exact: true }).click();
    await expect(page.getByText("Comanda Finalizada", { exact: true })).toBeVisible();
    expect(await audit.query(`SELECT total FROM orders WHERE id=${q(id)}`)).toBe("30.00");
    expect(await audit.query(`SELECT count(*) FROM order_payments WHERE order_id=${q(id)}`)).toBe("1");
    expect(await audit.query(`SELECT status||':'||amount_received FROM receivables WHERE order_id=${q(id)}`)).toBe("received:30.00");
    await page.reload();
    await expect(page.getByText("Comanda Finalizada", { exact: true })).toBeVisible();
    expect(await audit.query(`SELECT count(*) FROM order_payments WHERE order_id=${q(id)}`)).toBe("1");
    await page.goto("/dashboard/caixa");
    await field(page, "Valor de Fechamento (R$)").fill("140");
    await page.getByRole("button", { name: "Fechar Caixa", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Caixa Fechado", exact: true })).toBeVisible();
    expect(await audit.query(`SELECT expected_amount||':'||closing_amount||':'||difference FROM cash_sessions WHERE organization_id=${q(audit.org)}`)).toBe("140.00:140.00:0.00");
    await page.screenshot({ path: info.outputPath(`caixa-fechado-${width}.png`), fullPage: true });
  });
}

test("oferece a instalação do painel direto no navegador e mantém o atalho baixável", async ({ page, audit }) => {
  await page.addInitScript(() => {
    window.addEventListener("beforeinstallprompt", (event) => {
      if (event.isTrusted) event.stopImmediatePropagation();
    });
  });
  await audit.login();
  const installButton = page.getByRole("button", { name: "Instalar painel", exact: true });
  await expect(installButton).toBeVisible();
  await installButton.click();
  await expect(page.getByText("Instalação no Windows", { exact: true })).toBeVisible();
  await installButton.click();
  await expect(page.getByText("Instalação no Windows", { exact: true })).toBeHidden();

  const manifestUrl = await page.locator('link[rel="manifest"]').getAttribute("href");
  expect(manifestUrl).toBe("/manifest.json");
  const manifest = await page.request.get(manifestUrl!);
  expect(await manifest.json()).toMatchObject({ start_url: "/dashboard", display: "standalone" });
  const shortcutFile = await page.request.get("/Barber-On-Painel.url");
  expect(shortcutFile.ok()).toBe(true);
  expect(shortcutFile.headers()["content-disposition"]).toBe('attachment; filename="Barber-On-Painel.url"');
  expect(await shortcutFile.text()).toContain("URL=https://barber-on-studio.vercel.app/dashboard");

  await page.evaluate(() => {
    const event = new Event("beforeinstallprompt", { cancelable: true });
    Object.assign(event, {
      prompt: async () => { document.documentElement.dataset.installPrompted = "true"; },
      userChoice: Promise.resolve({ outcome: "accepted" }),
    });
    window.dispatchEvent(event);
  });
  await installButton.click();
  await expect(page.locator("html")).toHaveAttribute("data-install-prompted", "true");
  await expect(installButton).toBeHidden();
});

test("serviço e produto na mesma comanda somam o total e apenas o produto baixa estoque", async ({ page, audit }, info) => {
  test.setTimeout(240000);
  await page.setViewportSize({ width: 390, height: 900 });
  await audit.login();
  const id = await openComanda(page, audit, "produto");
  const service = await audit.query(`SELECT name FROM barber_services WHERE id=${q(audit.service)}`);
  const combinations = ["Corte + Barba", "Corte + Hidratação", "Reflexo + Corte"];
  const product = "Pomada modeladora";
  await audit.query(`UPDATE products SET name=${q(product)}, sale_price=35 WHERE id=${q(audit.product)};
    INSERT INTO products(organization_id,name,sale_price) VALUES
    (${q(audit.org)},'Spray de Cabelo',60),(${q(audit.org)},'Minoxidil Spray',100);`);
  await audit.query(`INSERT INTO barber_services(organization_id,name,price,duration_minutes,is_active) VALUES
    ${combinations.map(name => `(${q(audit.org)},${q(name)},45,40,true)`).join(",")},
    (${q(audit.org)},'Corte desativado',35,30,false),
    (${q(audit.org)},'CLUB ON OURO 109,99',0.01,30,true);`);
  await page.reload();
  for (const name of [service, ...combinations]) {
    await expect(page.getByRole("checkbox", { name, exact: true })).toHaveCount(1);
  }
  for (const name of ["Corte desativado", "CLUB ON OURO 109,99"]) {
    await expect(page.getByRole("checkbox", { name, exact: true })).toHaveCount(0);
  }
  await page.getByRole("checkbox", { name: service, exact: true }).check();
  await page.getByRole("button", { name: "Produtos", exact: true }).click();
  for (const name of [product, "Spray de Cabelo", "Minoxidil Spray"]) {
    await expect(page.getByRole("checkbox", { name, exact: true })).toBeVisible();
  }
  await page.getByRole("checkbox", { name: product, exact: true }).check();
  await page.getByRole("spinbutton", { name: `Quantidade de ${product}`, exact: true }).fill("2");
  const price = page.getByRole("spinbutton", { name: `Preço unitário de ${product}`, exact: true });
  await expect(price).toHaveValue("35");
  await price.fill("30");
  await expect(page.getByText("2 itens selecionados", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Serviços", exact: true }).click();
  await expect(page.getByRole("checkbox", { name: service, exact: true })).toBeChecked();
  await page.getByRole("button", { name: "Produtos", exact: true }).click();
  await expect(price).toHaveValue("30");
  await page.getByRole("button", { name: "Adicionar selecionados à comanda", exact: true }).click();
  await expect.poll(() => audit.query(`SELECT count(*) FROM order_items WHERE order_id=${q(id)} AND product_id=${q(audit.product)}`)).toBe("1");
  expect(await audit.query(`SELECT count(*) FROM order_items WHERE order_id=${q(id)}`)).toBe("2");
  expect(await audit.query(`SELECT total = (SELECT price FROM barber_services WHERE id=${q(audit.service)}) + 60 FROM orders WHERE id=${q(id)}`)).toBe("t");
  expect(await audit.query(`SELECT sale_price=35 FROM products WHERE id=${q(audit.product)}`)).toBe("t");
  await field(page, "Forma de Pagamento").selectOption("pix");
  await page.getByRole("button", { name: "Finalizar Comanda", exact: true }).click();
  await expect(page.getByText("Comanda Finalizada", { exact: true })).toBeVisible();
  expect(await audit.query(`SELECT quantity_on_hand FROM inventory_balances WHERE product_id=${q(audit.product)} AND warehouse_id=${q(audit.warehouse)}`)).toBe("48.0000");
  expect(await audit.query(`SELECT count(*) FROM inventory_movements WHERE reference_id=${q(id)} AND movement_type='order_out'`)).toBe("1");
  const cancelled = await openComanda(page, audit, "cancelada");
  await page.getByRole("button", { name: "Produtos", exact: true }).click();
  await page.getByRole("checkbox", { name: product, exact: true }).check();
  await page.getByRole("button", { name: "Adicionar selecionados à comanda", exact: true }).click();
  await expect.poll(() => audit.query(`SELECT count(*) FROM order_items WHERE order_id=${q(cancelled)}`)).toBe("1");
  const item = await audit.query(`SELECT id FROM order_items WHERE order_id=${q(cancelled)}`);
  // Explicitly prepare an existing stock reservation so cancellation proves release, too.
  await audit.query(`SELECT reserve_stock_for_order_item(${q(item)},${q(audit.product)},1)`);
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "Cancelar", exact: true }).click();
  await expect(page.getByText("Cancelada", { exact: true })).toBeVisible();
  expect(await audit.query(`SELECT status FROM orders WHERE id=${q(cancelled)}`)).toBe("cancelled");
  expect(await audit.query(`SELECT quantity_on_hand||':'||quantity_reserved FROM inventory_balances WHERE product_id=${q(audit.product)} AND warehouse_id=${q(audit.warehouse)}`)).toBe("48.0000:0.0000");
  await page.screenshot({ path: info.outputPath("comanda-cancelada-estoque.png"), fullPage: true });
});

test("cadastros financeiros válidos, duplicidade e persistência de recebível/despesa", async ({ page, audit }, info) => {
  test.setTimeout(180000);
  await audit.login();
  const accountName = `Banco auditoria ${audit.marker}`;
  await page.goto("/dashboard/financeiro/contas");
  await page.getByRole("button", { name: "Nova Conta", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Nova Conta", exact: true });
  await dialog.getByLabel("Nome da conta *", { exact: true }).fill(accountName);
  await dialog.getByLabel("Saldo inicial (R$)", { exact: true }).fill("75.50");
  await dialog.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByText(accountName, { exact: true })).toBeVisible();
  expect(await audit.query(`SELECT sum(t.amount) FROM financial_transactions t JOIN financial_accounts a ON a.id=t.financial_account_id WHERE a.organization_id=${q(audit.org)} AND a.name=${q(accountName)}`)).toBe("75.50");
  await page.getByRole("button", { name: "Nova Conta", exact: true }).click();
  await dialog.getByLabel("Nome da conta *", { exact: true }).fill(accountName);
  await dialog.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Já existe uma conta com esse nome.");
  await dialog.getByRole("button", { name: "Voltar", exact: true }).click();
  for (const kind of ["receber", "pagar"] as const) {
    const title = kind === "receber" ? "Novo Recebível" : "Nova Despesa";
    const description = `${title} ${audit.marker}`;
    await page.goto(`/dashboard/financeiro/${kind}`);
    await page.getByRole("button", { name: title, exact: true }).click();
    const form = page.getByRole("dialog", { name: title, exact: true });
    if (kind === "receber") await form.getByLabel("Cliente *", { exact: true }).selectOption(audit.customer);
    else await form.getByLabel("Fornecedor ou destinatário *", { exact: true }).fill("Fornecedor QA");
    await form.getByLabel("Valor (R$) *", { exact: true }).fill("80.25");
    await form.getByLabel("Descrição *", { exact: true }).fill(description);
    await form.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(form).not.toBeVisible();
    await page.goto(`/dashboard/financeiro/${kind}?search=${encodeURIComponent(description)}`);
    await expect(page.getByText(description, { exact: true })).toBeVisible();
    const table = kind === "receber" ? "receivables" : "payables";
    expect(await audit.query(`SELECT status||':'||original_amount FROM ${table} WHERE organization_id=${q(audit.org)} AND description=${q(description)}`)).toBe("open:80.25");
  }
  await info.attach("financial-ui-coverage", { body: "Recebíveis/despesas criados pela UI e persistidos. Registrar recebimento/pagamento, estornar e transferir não têm controles na interface atual; não alegados como testes UI.", contentType: "text/plain" });
});

test("backend financeiro local sem controles UI: liquidação, estorno, transferência e leitura no livro-caixa", async ({ page, audit }, info) => {
  test.setTimeout(120000);
  const description = `Transferência backend QA ${audit.marker}`;
  const receipt = await audit.query(`INSERT INTO receivables(organization_id,customer_id,description,original_amount,issue_date,due_date) VALUES(${q(audit.org)},${q(audit.customer)},'Backend recebível',50,current_date,current_date) RETURNING id`);
  const expense = await audit.query(`INSERT INTO payables(organization_id,counterparty_name,description,original_amount,issue_date,due_date) VALUES(${q(audit.org)},'QA','Backend despesa',25,current_date,current_date) RETURNING id`);
  for (const operation of [
    { direction: "inbound", amount: 50, fee: 2, id: receipt, table: "receivables", paid: "amount_received", settled: "received" },
    { direction: "outbound", amount: 25, fee: 0, id: expense, table: "payables", paid: "amount_paid", settled: "paid" },
  ]) {
    const payment = await audit.query(`SELECT register_payment(${q(audit.org)},${q(audit.account)},${q(operation.direction)},'cash',${operation.amount},${operation.fee},now(),'Backend QA',${q(audit.owner)},NULL)`);
    await audit.query(`SELECT allocate_payment(${q(audit.org)},${q(payment)},${operation.direction === "inbound" ? q(operation.id) : "NULL"},${operation.direction === "outbound" ? q(operation.id) : "NULL"},${operation.amount})`);
    expect(await audit.query(`SELECT status||':'||${operation.paid} FROM ${operation.table} WHERE id=${q(operation.id)}`)).toBe(`${operation.settled}:${operation.amount}.00`);
    await audit.query(`SELECT reverse_payment(${q(audit.org)},${q(payment)},'Reversão backend QA',${q(audit.owner)})`);
    await audit.query(`SELECT reverse_payment(${q(audit.org)},${q(payment)},'Reversão repetida QA',${q(audit.owner)})`);
    expect(await audit.query(`SELECT status||':'||${operation.paid} FROM ${operation.table} WHERE id=${q(operation.id)}`)).toBe("open:0.00");
    expect(await audit.query(`SELECT count(*) FROM financial_payments WHERE reversal_of=${q(payment)}`)).toBe("1");
  }
  const destination = await audit.query(`SELECT create_financial_account_atomic(${q(audit.org)},${q(audit.owner)},${q(crypto.randomUUID())},'Conta destino QA','cash',NULL,NULL,0)`);
  expect(await audit.query(`SELECT sum(amount) FROM financial_transactions WHERE financial_account_id=${q(audit.account)}`)).toBe("500.00");
  await audit.query(`SELECT transfer_between_accounts(${q(audit.org)},${q(audit.account)},${q(destination)},100,${q(description)},${q(audit.owner)})`);
  expect(await audit.query(`SELECT sum(amount) FROM financial_transactions WHERE financial_account_id=${q(audit.account)}`)).toBe("400.00");
  expect(await audit.query(`SELECT sum(amount) FROM financial_transactions WHERE financial_account_id=${q(destination)}`)).toBe("100.00");
  await audit.login();
  await page.goto("/dashboard/financeiro/transacoes?transaction_type=transfer_out");
  await expect(page.getByText(description, { exact: true })).toBeVisible();
  await info.attach("backend-not-ui", { body: "Registro, alocação, estorno e transferência executados via SQL/RPC no PostgreSQL local. A leitura/filtragem do livro-caixa foi validada no Chrome. A interface não possui os respectivos controles de operação; este teste não substitui testes de Server Actions/UX inexistentes.", contentType: "text/plain" });
  await page.screenshot({ path: info.outputPath("backend-transferencia-livro-caixa.png"), fullPage: true });
});
