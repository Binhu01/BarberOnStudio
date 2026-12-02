// @vitest-environment node
import { afterAll, beforeAll, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "../../../scripts/check-database.mjs";
import {
  createAccountSchema,
  createPayableSchema,
  createReceivableSchema,
} from "@/app/dashboard/financeiro/schemas";
let db: PGlite, org: string, otherOrg: string;
const owner = "93000000-0000-4000-8000-000000000001",
  employee = "93000000-0000-4000-8000-000000000002";
async function scalar(sql: string, args: unknown[] = []) {
  return Object.values((await db.query<Record<string, unknown>>(sql, args)).rows[0] ?? {})[0];
}
async function create(id: string, amount = 100, actor = owner, organization = org) {
  return scalar("SELECT create_financial_account_atomic($1,$2,$3,$5,'cash',NULL,NULL,$4)", [
    organization,
    actor,
    id,
    amount,
    "Conta " + id,
  ]);
}
beforeAll(async () => {
  db = await createTestDatabase();
  await db.exec("SELECT set_config('request.jwt.claim.role','service_role',false)");
  await db.query(
    "INSERT INTO auth.users(id,email) VALUES($1,'account-owner@example.invalid'),($2,'account-employee@example.invalid')",
    [owner, employee],
  );
  org = (await scalar("SELECT create_organization_with_owner($1,'A','account-a')", [
    owner,
  ])) as string;
  otherOrg = (await scalar("SELECT create_organization_with_owner($1,'B','account-b')", [
    owner,
  ])) as string;
  await db.query('SELECT activate_initial_subscription($1,$2)', [org, owner]);
  await db.query('SELECT activate_initial_subscription($1,$2)', [otherOrg, owner]);
  await db.query(
    "INSERT INTO memberships(organization_id,user_id,role,status) VALUES($1,$2,'EMPLOYEE','active')",
    [org, employee],
  );
}, 60000);
afterAll(async () => {
  await db?.close();
});
it("creates the account, opening balance and audit event exactly once on retries", async () => {
  const id = crypto.randomUUID();
  expect(await create(id)).toBe(id);
  expect(await create(id)).toBe(id);
  expect(
    Number(
      await scalar("SELECT count(*) FROM financial_transactions WHERE financial_account_id=$1", [
        id,
      ]),
    ),
  ).toBe(1);
  expect(
    Number(
      await scalar("SELECT sum(amount) FROM financial_transactions WHERE financial_account_id=$1", [
        id,
      ]),
    ),
  ).toBe(100);
  expect(Number(await scalar("SELECT count(*) FROM audit_logs WHERE resource_id=$1", [id]))).toBe(
    1,
  );
  await expect(create(id, 200)).rejects.toThrow("outros dados");
});
it("rolls back the account if its opening balance cannot be written", async () => {
  const id = crypto.randomUUID();
  await db.exec(
    "CREATE FUNCTION reject_local_opening() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'local ledger failure'; END $$; CREATE TRIGGER reject_local_opening BEFORE INSERT ON financial_transactions FOR EACH ROW EXECUTE FUNCTION reject_local_opening();",
  );
  try {
    await expect(create(id)).rejects.toThrow("local ledger failure");
    expect(Number(await scalar("SELECT count(*) FROM financial_accounts WHERE id=$1", [id]))).toBe(
      0,
    );
  } finally {
    await db.exec(
      "DROP TRIGGER reject_local_opening ON financial_transactions; DROP FUNCTION reject_local_opening();",
    );
  }
});
it("rejects unauthorized actors, foreign IDs and invalid balances", async () => {
  await expect(create(crypto.randomUUID(), 10, employee)).rejects.toThrow("Permissão negada");
  await expect(create(crypto.randomUUID(), -1)).rejects.toThrow("inválidos");
  const id = crypto.randomUUID();
  await create(id);
  await expect(create(id, 100, owner, otherOrg)).rejects.toThrow("fora da organização");
  expect(
    await scalar(
      "SELECT has_function_privilege('authenticated','public.create_financial_account_atomic(uuid,uuid,uuid,text,text,text,text,numeric)','EXECUTE')",
    ),
  ).toBe(false);
});
it("validates financial form payloads before database operations", () => {
  expect(createAccountSchema.safeParse({ name: "   ", account_type: "cash" }).success).toBe(false);
  expect(
    createPayableSchema.safeParse({
      counterparty_name: "Fornecedor",
      description: "Teste",
      original_amount: 0,
      issue_date: "2026-12-01",
      due_date: "2026-12-02",
    }).success,
  ).toBe(false);
  expect(
    createReceivableSchema.safeParse({
      customer_id: crypto.randomUUID(),
      description: "Teste",
      original_amount: 10,
      issue_date: "invalid",
      due_date: "2026-12-02",
    }).success,
  ).toBe(false);
});
