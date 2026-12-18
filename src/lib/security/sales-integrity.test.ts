// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "../../../scripts/check-database.mjs";
import { createOrderSchema } from "@/app/dashboard/vendas/schemas";
import { addComandaItemSchema } from "@/app/dashboard/comandas/schemas";

const owner = "50000000-0000-4000-8000-000000000001";
const employee = "50000000-0000-4000-8000-000000000002";
const line = { description: "Corte", quantity: 1, unit_price: 35, discount: 0 };
let db: PGlite, org: string, customer: string, product: string;
async function scalar(sql: string, args: unknown[] = []) {
  const { rows } = await db.query<Record<string, unknown>>(sql, args);
  return Object.values(rows[0] ?? {})[0];
}
async function save(items = [line], actor = owner, id: string | null = null, extra = {}) {
  return await scalar("SELECT save_sales_document($1,$2,'order',$3,$4)", [
    org, actor, id, { customer_id: customer, items, ...extra },
  ]) as string;
}
beforeAll(async () => {
  db = await createTestDatabase();
  await db.query("SELECT set_config('request.jwt.claim.role','service_role',false)");
  await db.query("INSERT INTO auth.users(id,email) VALUES($1,'sales-owner@local.invalid'),($2,'sales-employee@local.invalid')", [owner, employee]);
  org = await scalar("INSERT INTO organizations(name,slug,created_by) VALUES('Sales test','sales-integrity',$1) RETURNING id", [owner]) as string;
  await db.query("INSERT INTO memberships(organization_id,user_id,role,status) VALUES($1,$2,'OWNER','active')", [org, owner]);
  await db.query("SELECT activate_initial_subscription($1,$2)", [org, owner]);
  await db.query("INSERT INTO memberships(organization_id,user_id,role,status) VALUES($1,$2,'EMPLOYEE','active')", [org, employee]);
  customer = await scalar("INSERT INTO customers(organization_id,name) VALUES($1,'Sales customer') RETURNING id", [org]) as string;
  product = await scalar("INSERT INTO products(organization_id,name,sale_price) VALUES($1,'Pomada',35) RETURNING id", [org]) as string;
}, 60000);
afterAll(async () => { await db?.close(); });

describe("Sale integrity at application and database boundaries", () => {
  it("rejects excessive quantities, money, line counts and discounts in submitted sales", () => {
    for (const bad of [
      { ...line, quantity: 0 }, { ...line, quantity: -1 }, { ...line, quantity: 1001 },
      { ...line, unit_price: 1_000_001 }, { ...line, discount: 36 },
    ]) expect(createOrderSchema.safeParse({ customer_id: customer, items: [bad] }).success).toBe(false);
    expect(createOrderSchema.safeParse({ customer_id: customer, items: Array(101).fill(line) }).success).toBe(false);
    expect(addComandaItemSchema.safeParse({ ...line, order_id: owner, discount: 36 }).success).toBe(false);
  });
  it("recomputes persisted totals and rounds each monetary line in PostgreSQL", async () => {
    const order = await save([{ ...line, quantity: 0.3333, unit_price: 0.05, discount: 0 }], owner, null, { total: 999 });
    expect(Number(await scalar("SELECT total FROM orders WHERE id=$1", [order]))).toBe(0.02);
    expect(Number(await scalar("SELECT total FROM order_items WHERE order_id=$1", [order]))).toBe(0.02);
    const halfCent = { ...line, quantity: 0.1, unit_price: 1.15, discount: 0.12 };
    expect(createOrderSchema.safeParse({ customer_id: customer, items: [halfCent] }).success).toBe(true);
    expect(Number(await scalar("SELECT total FROM orders WHERE id=$1", [await save([halfCent])]))).toBe(0);
  });
  it("preserves the previous draft when a replacement contains an invalid line", async () => {
    const order = await save();
    await expect(save([{ ...line, discount: 36 }], owner, order)).rejects.toThrow("Desconto");
    expect(Number(await scalar("SELECT total FROM orders WHERE id=$1", [order]))).toBe(35);
    expect(Number(await scalar("SELECT count(*) FROM order_items WHERE order_id=$1", [order]))).toBe(1);
  });
  it("requires price permission for catalog exceptions, while allowing catalog prices and authorized negotiation", async () => {
    const catalogLine = { ...line, product_id: product };
    await expect(save([{ ...catalogLine, unit_price: 1 }], employee)).rejects.toThrow("products.change_price");
    await expect(save([{ ...catalogLine, discount: 1 }], employee)).rejects.toThrow("products.change_price");
    expect(await save([catalogLine], employee)).toBeTruthy();
    const negotiated = await save([{ ...catalogLine, unit_price: 30, discount: 5 }], owner);
    expect(Number(await scalar("SELECT total FROM orders WHERE id=$1", [negotiated]))).toBe(25);
  });
  it("rejects excessive quantities and forged negative headers at the database boundary", async () => {
    await expect(save([{ ...line, quantity: 1001 }])).rejects.toThrow();
    const order = await save();
    await expect(db.query("UPDATE order_items SET quantity=-1 WHERE order_id=$1", [order])).rejects.toThrow();
    await expect(db.query("UPDATE orders SET discount=100,total=-65 WHERE id=$1", [order])).rejects.toThrow();
    await expect(db.query("UPDATE orders SET total=1 WHERE id=$1", [order])).rejects.toThrow();
    for (const table of ["orders", "order_items", "quotes", "quote_items", "order_status_history"]) {
      expect(await scalar("SELECT has_table_privilege('authenticated',$1,'INSERT,UPDATE,DELETE')", [table])).toBe(false);
    }
  });
  it("enforces catalog price permission for the existing comanda RPC too", async () => {
    const order = await scalar("INSERT INTO orders(organization_id,document_number,status,created_by) VALUES($1,'comanda-integrity','open',$2) RETURNING id", [org, owner]);
    await expect(db.query("SELECT mutate_comanda_item($1,$2,'insert',$3,NULL,$4)", [org, employee, order, { ...line, product_id: product, unit_price: 1 }])).rejects.toThrow("products.change_price");
    await db.query("SELECT mutate_comanda_item($1,$2,'insert',$3,NULL,$4)", [org, employee, order, { ...line, product_id: product }]);
    expect(Number(await scalar("SELECT total FROM orders WHERE id=$1", [order]))).toBe(35);
    await expect(db.query("SELECT complete_comanda($1,$2,$3,1,$4,NULL)", [org, employee, order, [{ payment_method: "cash", amount: 34 }]])).rejects.toThrow("products.change_price");
    await expect(db.query("SELECT complete_comanda($1,$2,$3,0,$4,NULL)", [org, employee, order, [{ payment_method: "pix", amount: 35 }]])).rejects.toThrow("payments.register_inbound");
    expect(await scalar("SELECT count(*) FROM order_payments WHERE order_id=$1", [order])).toBe(0);
  });
  it("adds mixed catalog selections, checks product price overrides and rolls back on invalid items", async () => {
    const service = await scalar("INSERT INTO barber_services(organization_id,name,price,duration_minutes) VALUES($1,'Corte do catálogo',45,30) RETURNING id", [org]);
    const order = await scalar("INSERT INTO orders(organization_id,document_number,status,created_by) VALUES($1,'mixed-comanda','open',$2) RETURNING id", [org, owner]);
    const selection = { type: "service", id: service, quantity: 1, unit_price: 1 };
    const add = (items: unknown[]) => db.query("SELECT add_comanda_catalog_items($1,$2,$3,$4)", [org, owner, order, items]);
    await expect(add([selection, { type: "product", id: owner, quantity: 1 }])).rejects.toThrow("não está mais disponível");
    expect(await scalar("SELECT count(*) FROM order_items WHERE order_id=$1", [order])).toBe(0);
    expect(await scalar("SELECT status FROM orders WHERE id=$1", [order])).toBe("open");
    const negotiated = { type: "product", id: product, quantity: 2, unit_price: 30 };
    await expect(db.query("SELECT add_comanda_catalog_items($1,$2,$3,$4)", [org, employee, order, [selection, negotiated]])).rejects.toThrow("products.change_price");
    expect(await scalar("SELECT count(*) FROM order_items WHERE order_id=$1", [order])).toBe(0);
    await add([selection, negotiated]);
    expect(Number(await scalar("SELECT total FROM orders WHERE id=$1", [order]))).toBe(105);
    expect(Number(await scalar("SELECT sale_price FROM products WHERE id=$1", [product]))).toBe(35);
    expect(await scalar("SELECT count(*) FROM order_items WHERE order_id=$1 AND product_id=$2", [order, product])).toBe(1);
    expect(await scalar("SELECT has_function_privilege('authenticated','add_comanda_catalog_items(uuid,uuid,uuid,jsonb)','EXECUTE')")).toBe(false);
  });
  it("converts a quote once in the same transaction as its order and items", async () => {
    const quote = await scalar("SELECT save_sales_document($1,$2,'quote',NULL,$3)", [org, owner, { customer_id: customer, valid_until: "2030-01-01", items: [line] }]);
    const order = await scalar("SELECT convert_quote_to_order_atomic($1,$2,$3)", [org, owner, quote]);
    expect(await scalar("SELECT converted_order_id FROM quotes WHERE id=$1", [quote])).toBe(order);
    expect(Number(await scalar("SELECT total FROM orders WHERE id=$1", [order]))).toBe(35);
    await expect(db.query("SELECT convert_quote_to_order_atomic($1,$2,$3)", [org, owner, quote])).rejects.toThrow("conversão");
  });
  it("finishes an authorized 100% discount without fake payments, receivables or commissions and consumes stock once", async () => {
    const barber = await scalar("SELECT id FROM memberships WHERE organization_id=$1 AND user_id=$2", [org, employee]);
    await db.query("INSERT INTO barber_services(organization_id,name,price,duration_minutes,commission_type,commission_value) VALUES($1,'Corte gratuito',35,30,'percentage',50)", [org]);
    const order = await scalar("INSERT INTO orders(organization_id,document_number,status,created_by,assigned_barber_id) VALUES($1,'free-comanda','open',$2,$3) RETURNING id", [org, owner, barber]);
    const warehouse = await scalar("SELECT id FROM warehouses WHERE organization_id=$1 AND is_default AND is_active LIMIT 1", [org]);
    await db.query("UPDATE products SET track_inventory=true WHERE id=$1", [product]);
    await db.query("INSERT INTO inventory_balances(organization_id,warehouse_id,product_id,quantity_on_hand) VALUES($1,$2,$3,10)", [org, warehouse, product]);
    await db.query("SELECT mutate_comanda_item($1,$2,'insert',$3,NULL,$4)", [org, owner, order, { ...line, product_id: product, description: "Pomada" }]);
    const item = await scalar("SELECT id FROM order_items WHERE order_id=$1", [order]);
    await db.query("SELECT reserve_stock_for_order_item($1,$2,1)", [item, product]);
    await db.query("SELECT reserve_stock_for_order_item($1,$2,1)", [item, product]);
    expect(Number(await scalar("SELECT quantity_reserved FROM inventory_balances WHERE warehouse_id=$1 AND product_id=$2", [warehouse, product]))).toBe(1);
    await db.query("SELECT mutate_comanda_item($1,$2,'insert',$3,NULL,$4)", [org, owner, order, { ...line, description: "Corte gratuito" }]);
    await expect(db.query("SELECT complete_comanda($1,$2,$3,0,$4,NULL)", [org, owner, order, []])).rejects.toThrow("Pagamentos");
    await expect(db.query("SELECT complete_comanda($1,$2,$3,70,$4,NULL)", [org, owner, order, [{ payment_method: "cash", amount: 1, change_amount: 1 }]])).rejects.toThrow("Pagamentos");
    await db.query("SELECT complete_comanda($1,$2,$3,70,$4,NULL)", [org, owner, order, []]);
    await db.query("SELECT complete_comanda($1,$2,$3,70,$4,NULL)", [org, owner, order, []]);
    expect(await scalar("SELECT status FROM orders WHERE id=$1", [order])).toBe("completed");
    expect(Number(await scalar("SELECT total FROM orders WHERE id=$1", [order]))).toBe(0);
    expect(Number(await scalar("SELECT count(*) FROM stock_reservations WHERE order_id=$1 AND status='consumed'", [order]))).toBe(1);
    expect(Number(await scalar("SELECT quantity_on_hand FROM inventory_balances WHERE warehouse_id=$1 AND product_id=$2", [warehouse, product]))).toBe(9);
    expect(Number(await scalar("SELECT quantity_reserved FROM inventory_balances WHERE warehouse_id=$1 AND product_id=$2", [warehouse, product]))).toBe(0);
    expect(Number(await scalar("SELECT count(*) FROM inventory_movements WHERE reference_id=$1 AND movement_type='order_out'", [order]))).toBe(1);
    for (const table of ["order_payments", "receivables", "barber_commissions"]) {
      expect(Number(await scalar(`SELECT count(*) FROM ${table} WHERE order_id=$1`, [order]))).toBe(0);
    }
    expect(Number(await scalar("SELECT count(*) FROM financial_payments WHERE organization_id=$1", [org]))).toBe(0);
  });
  it("releases every reservation of the same product and finalizes correctly without an explicit UI reserve call", async () => {
    const order = await scalar("INSERT INTO orders(organization_id,document_number,status,created_by) VALUES($1,'released-comanda','open',$2) RETURNING id", [org, owner]);
    for (const description of ["Pomada A", "Pomada B"]) {
      await db.query("SELECT mutate_comanda_item($1,$2,'insert',$3,NULL,$4)", [org, owner, order, { ...line, product_id: product, description }]);
    }
    const { rows } = await db.query<{ id: string }>("SELECT id FROM order_items WHERE order_id=$1", [order]);
    for (const item of rows) await db.query("SELECT reserve_stock_for_order_item($1,$2,1)", [item.id, product]);
    expect(Number(await scalar("SELECT quantity_reserved FROM inventory_balances WHERE product_id=$1", [product]))).toBe(2);
    await db.query("SELECT release_stock_for_order($1)", [order]);
    await db.query("SELECT release_stock_for_order($1)", [order]);
    expect(Number(await scalar("SELECT quantity_reserved FROM inventory_balances WHERE product_id=$1", [product]))).toBe(0);
    // No reserve call after release: finalization must still consume both items.
    await db.query("SELECT complete_comanda($1,$2,$3,70,$4,NULL)", [org, owner, order, []]);
    await db.query("SELECT consume_stock_for_order($1)", [order]);
    expect(Number(await scalar("SELECT quantity_on_hand FROM inventory_balances WHERE product_id=$1", [product]))).toBe(7);
    expect(Number(await scalar("SELECT quantity_reserved FROM inventory_balances WHERE product_id=$1", [product]))).toBe(0);
    expect(Number(await scalar("SELECT count(*) FROM inventory_movements WHERE reference_id=$1 AND movement_type='order_out'", [order]))).toBe(2);
  });
});
