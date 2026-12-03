import { test, expect, q, noPageOverflow } from "../helpers/browser-audit";

test.use({ actionTimeout: 10000 });
test.describe.configure({ timeout: 100000 });

test("movimentações de variante preservam o estoque base e o total entre depósitos", async ({ page, audit }) => {
  const org = q(audit.org), product = q(audit.product);
  const destination = await audit.query(`INSERT INTO warehouses(organization_id,name,code) VALUES(${org},'Destino QA','DEST') RETURNING id`);
  const variant = await audit.query(`INSERT INTO product_variants(organization_id,product_id,name) VALUES(${org},${product},'Embalagem QA') RETURNING id`);
  const balance = async (warehouse: string) => Number(await audit.query(`SELECT quantity_on_hand FROM inventory_balances WHERE organization_id=${org} AND warehouse_id=${q(warehouse)} AND product_id=${product} AND variant_id=${q(variant)}`));
  await page.setViewportSize({ width: 390, height: 844 });
  await audit.login();
  await page.goto("/dashboard/estoque");
  for (const [label, qty, expected] of [
    ["Entrada de estoque", 10, 10], ["Saída de estoque", 3, 7],
    ["Contagem de estoque", 8, 8], ["Transferir estoque", 2, 6],
  ] as const) {
    await page.getByRole("button", { name: label, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: label });
    await dialog.getByLabel("Produto", { exact: true }).selectOption(audit.product);
    await dialog.getByLabel("Variação").selectOption(variant);
    await dialog.getByLabel(label === "Transferir estoque" ? "Depósito de origem" : "Depósito", { exact: true }).selectOption(audit.warehouse);
    if (label === "Transferir estoque") await dialog.getByLabel("Depósito de destino").selectOption(destination);
    await dialog.getByLabel(/^Quantidade/).fill(String(qty));
    await dialog.getByLabel("Motivo da movimentação").fill("Conferência local de estoque");
    await dialog.getByRole("button", { name: "Confirmar movimentação" }).click();
    await expect(dialog).toBeHidden();
    expect(await balance(audit.warehouse)).toBe(expected);
  }
  expect(await balance(destination)).toBe(2);
  expect(Number(await audit.query(`SELECT quantity_on_hand FROM inventory_balances WHERE organization_id=${org} AND product_id=${product} AND variant_id IS NULL AND warehouse_id=${q(audit.warehouse)}`))).toBe(50);
  await noPageOverflow(page);
});

test("quitar com taxa, consultar histórico, estornar, cancelar e transferir entre contas", async ({ page, audit }) => {
  const org = q(audit.org);
  const destination = await audit.query(`SELECT create_financial_account_atomic(${org},${q(audit.owner)},${q(crypto.randomUUID())},'Destino QA','cash',NULL,NULL,0)`);
  const balance = async (id: string) => Number(await audit.query(`SELECT coalesce(sum(amount),0) FROM financial_transactions WHERE organization_id=${org} AND financial_account_id=${q(id)}`));
  await audit.login();
  for (const kind of ["receber", "pagar"] as const) {
    const inbound = kind === "receber", table = inbound ? "receivables" : "payables";
    const description = "Documento QA " + kind;
    const id = await audit.query(`INSERT INTO ${table}(organization_id,${inbound ? "customer_id" : "counterparty_name"},description,original_amount,issue_date,due_date) VALUES(${org},${inbound ? q(audit.customer) : "'Fornecedor QA'"},${q(description)},40,current_date,current_date) RETURNING id`);
    const state = () => audit.query(`SELECT status FROM ${table} WHERE id=${q(id)}`);
    await page.goto("/dashboard/financeiro/" + kind);
    const row = page.getByRole("row").filter({ hasText: description });
    await row.getByRole("button", { name: inbound ? "Registrar recebimento" : "Registrar pagamento" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Conta financeira").selectOption(audit.account);
    await dialog.getByLabel("Taxa da operação (R$)").fill("2");
    await dialog.getByRole("button", { name: "Confirmar registro" }).click();
    await expect(dialog).toBeHidden();
    expect(await state()).toBe(inbound ? "received" : "paid");
    expect(await balance(audit.account)).toBe(inbound ? 538 : 458);
    await row.getByRole("button", { name: "Histórico de pagamentos" }).click();
    await dialog.getByRole("button", { name: "Estornar pagamento" }).click();
    await dialog.getByLabel("Motivo do estorno").fill("Correção de lançamento local");
    await dialog.getByRole("button", { name: "Confirmar estorno" }).click();
    await expect(dialog.getByText(/Estornado/)).toBeVisible();
    expect(await state()).toBe("open");
    expect(await balance(audit.account)).toBe(500);
    await dialog.getByRole("button", { name: "Voltar" }).click();
    await row.getByRole("button", { name: "Cancelar documento" }).click();
    await dialog.getByRole("button", { name: "Confirmar cancelamento" }).click();
    await expect(dialog).toBeHidden();
    expect(await state()).toBe("cancelled");
  }
  await page.goto("/dashboard/financeiro/contas");
  await page.getByRole("button", { name: "Transferir entre contas" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Conta de origem").selectOption(audit.account);
  await dialog.getByLabel("Conta de destino").selectOption(destination);
  await dialog.getByLabel("Valor da transferência (R$)").fill("23.50");
  await dialog.getByLabel("Descrição da operação").fill("Transferência local");
  await dialog.getByRole("button", { name: "Confirmar registro" }).click();
  await expect(dialog).toBeHidden();
  expect(await balance(audit.account)).toBe(476.5);
  expect(await balance(destination)).toBe(23.5);
});
