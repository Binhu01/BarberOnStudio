// @vitest-environment node
import { afterAll, beforeAll, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "../../../scripts/check-database.mjs";

let db: PGlite, org: string, product: string, warehouse: string, supplier: string;
const actor = "60000000-0000-4000-8000-000000000001";
async function scalar(sql: string, args: unknown[] = []) {
  const { rows } = await db.query<Record<string, unknown>>(sql, args);
  return Object.values(rows[0] ?? {})[0];
}
async function purchase() {
  const order = await scalar("INSERT INTO purchase_orders(organization_id,supplier_id,purchase_number,status,issue_date,subtotal,total_amount,created_by) VALUES($1,$2,gen_random_uuid()::text,'approved',current_date,30,30,$3) RETURNING id", [org, supplier, actor]) as string;
  const item = await scalar("INSERT INTO purchase_order_items(organization_id,purchase_order_id,product_id,product_name_snapshot,quantity_ordered,unit_price,line_total) VALUES($1,$2,$3,'Pomada',3,10,30) RETURNING id", [org, order, product]) as string;
  return { order, item };
}
const quantities = (item: string, received = 1, accepted = received) => [{ purchase_order_item_id: item, quantity_received: received, quantity_accepted: accepted, quantity_rejected: received - accepted, rejection_reason: accepted < received ? "Danificado" : null }];
async function receive(order: string, items: unknown, request = crypto.randomUUID()) {
  return await scalar("SELECT create_purchase_receipt_atomic($1,$2,$3,$4,$5,'2030-01-01',$6,NULL)", [org, actor, request, order, warehouse, items]) as { id: string; receipt_number: string };
}
beforeAll(async () => {
  db = await createTestDatabase();
  await db.query("SELECT set_config('request.jwt.claim.role','service_role',false)");
  await db.query("INSERT INTO auth.users(id,email) VALUES($1,'receipts-owner@local.invalid')", [actor]);
  org = await scalar("SELECT create_organization_with_owner($1,'Receipt tests','receipt-tests')", [actor]) as string;
  await db.query("SELECT activate_initial_subscription($1,$2)", [org, actor]);
  supplier = await scalar("INSERT INTO suppliers(organization_id,supplier_type,legal_name) VALUES($1,'company','Test supplier') RETURNING id", [org]) as string;
  product = await scalar("INSERT INTO products(organization_id,name,sale_price,track_inventory) VALUES($1,'Pomada',35,true) RETURNING id", [org]) as string;
  warehouse = await scalar("SELECT id FROM warehouses WHERE organization_id=$1 AND is_default LIMIT 1", [org]) as string;
  await db.query("INSERT INTO inventory_balances(organization_id,warehouse_id,product_id,quantity_on_hand) VALUES($1,$2,$3,50)", [org, warehouse, product]);
}, 60000);
afterAll(async () => { await db?.close(); });

it("saves purchase lines and totals together and reuses the result when a request is retried", async () => {
  const request = crypto.randomUUID();
  const item = { product_id: product, quantity: 2.125, unit_price: 10.01, discount: 1.27 };
  const document = { supplier_id: supplier, issue_date: "2030-01-01", freight_amount: 4.25, total_amount: 1, items: [item] };
  const create = (data: unknown, id: string) => scalar("SELECT create_purchase_order_atomic($1,$2,$3,$4)", [org, actor, id, data]);

  const order = await create(document, request) as { id: string; purchase_number: string };
  expect(await create(document, request)).toEqual(order);
  expect(await scalar("SELECT total_amount::text FROM purchase_orders WHERE id=$1", [order.id])).toBe("24.25");
  expect(await scalar("SELECT line_total::text FROM purchase_order_items WHERE purchase_order_id=$1", [order.id])).toBe("20.00");
  expect(await scalar("SELECT has_table_privilege('authenticated','public.purchase_orders','INSERT')")).toBe(false);

  const invalidRequest = crypto.randomUUID();
  await expect(create({ ...document, items: [item, { ...item, discount: 30 }] }, invalidRequest)).rejects.toThrow("O desconto não pode exceder");
  expect(await scalar("SELECT count(*)::int FROM purchase_orders WHERE creation_request_id=$1", [invalidRequest])).toBe(0);
  await expect(create({ ...document, items: [{ ...item, quantity: 100001 }] }, invalidRequest)).rejects.toThrow("Quantidade");
});

it("creates receipt lines with real product IDs and applies stock only once per request", async () => {
  const { order, item } = await purchase(), request = crypto.randomUUID();
  const first = await receive(order, quantities(item, 2, 1), request);
  expect((await receive(order, quantities(item, 2, 1), request)).id).toBe(first.id);
  expect(Number(await scalar("SELECT count(*) FROM goods_receipts WHERE purchase_order_id=$1", [order]))).toBe(1);
  expect(await scalar("SELECT product_id FROM goods_receipt_items WHERE goods_receipt_id=$1", [first.id])).toBe(product);
  expect(Number(await scalar("SELECT quantity_received FROM purchase_order_items WHERE id=$1", [item]))).toBe(2);
  expect(Number(await scalar("SELECT quantity_on_hand FROM inventory_balances WHERE product_id=$1", [product]))).toBe(51);
  expect(Number(await scalar("SELECT count(*) FROM inventory_movements WHERE reference_id=$1", [first.id]))).toBe(1);
  await expect(receive(order, quantities(item, 1), request)).rejects.toThrow("outros dados");
  await receive(order, quantities(item, 1));
  expect(await scalar("SELECT status FROM purchase_orders WHERE id=$1", [order])).toBe("received");
});
it("rolls back invalid receipt batches and rejects items belonging to a different order", async () => {
  const one = await purchase(), two = await purchase();
  const balance = await scalar("SELECT quantity_on_hand FROM inventory_balances WHERE product_id=$1", [product]);
  await expect(receive(one.order, quantities(one.item, 4))).rejects.toThrow("Quantidades");
  await expect(receive(one.order, quantities(two.item))).rejects.toThrow("não pertence");
  await expect(receive(one.order, [...quantities(one.item), ...quantities(one.item)])).rejects.toThrow("repetido");
  expect(Number(await scalar("SELECT count(*) FROM goods_receipts WHERE purchase_order_id=$1", [one.order]))).toBe(0);
  expect(await scalar("SELECT quantity_on_hand FROM inventory_balances WHERE product_id=$1", [product])).toBe(balance);
});
it("cancels and releases an existing comanda reservation atomically and idempotently", async () => {
  const order = await scalar("INSERT INTO orders(organization_id,document_number,status,created_by) VALUES($1,'cancel-test','open',$2) RETURNING id", [org, actor]);
  await db.query("SELECT mutate_comanda_item($1,$2,'insert',$3,NULL,$4)", [org, actor, order, { product_id: product, description: "Pomada", quantity: 1, unit_price: 35, discount: 0 }]);
  const item = await scalar("SELECT id FROM order_items WHERE order_id=$1", [order]);
  await db.query("SELECT reserve_stock_for_order_item($1,$2,1)", [item, product]);
  expect(Number(await scalar("SELECT quantity_reserved FROM inventory_balances WHERE product_id=$1", [product]))).toBe(1);
  await db.query("SELECT cancel_comanda_atomic($1,$2,$3)", [org, actor, order]);
  await db.query("SELECT cancel_comanda_atomic($1,$2,$3)", [org, actor, order]);
  expect(await scalar("SELECT status FROM orders WHERE id=$1", [order])).toBe("cancelled");
  expect(Number(await scalar("SELECT quantity_reserved FROM inventory_balances WHERE product_id=$1", [product]))).toBe(0);
  expect(Number(await scalar("SELECT count(*) FROM stock_reservations WHERE order_id=$1 AND status='released'", [order]))).toBe(1);
  expect(Number(await scalar("SELECT count(*) FROM inventory_movements WHERE reference_id=$1", [order]))).toBe(0);
});
