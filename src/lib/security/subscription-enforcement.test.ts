// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "../../../scripts/check-database.mjs";

let db: PGlite;
const owner = "71000000-0000-4000-8000-000000000001";
const admin = "71000000-0000-4000-8000-000000000002";
let org: string, pro: string, free: string;
async function scalar(sql: string, args: unknown[] = []) {
  const result = await db.query<Record<string, unknown>>(sql, args);
  return Object.values(result.rows[0] ?? {})[0];
}
async function rejected(sql: string, args: unknown[] = []) {
  await db.exec("SAVEPOINT expected_failure");
  try { return await db.query(sql, args); }
  finally { await db.exec("ROLLBACK TO SAVEPOINT expected_failure; RELEASE SAVEPOINT expected_failure"); }
}
async function customer(name: string) {
  return scalar("INSERT INTO customers(organization_id,name) VALUES($1,$2) RETURNING id", [org, name]);
}
beforeAll(async () => {
  db = await createTestDatabase();
  await db.query("SELECT set_config('request.jwt.claim.role','service_role',false)");
  await db.query("INSERT INTO auth.users(id,email) VALUES($1,'plan-owner@local.invalid'),($2,'plan-admin@local.invalid')", [owner, admin]);
  org = await scalar("SELECT create_organization_with_owner($1,'Plans','plans-local')", [owner]) as string;
  await db.query("SELECT activate_initial_subscription($1,$2)", [org, owner]);
  pro = await scalar("SELECT v.id FROM subscription_plan_versions v JOIN subscription_plans p ON p.id=v.plan_id WHERE p.organization_id IS NULL AND p.slug='pro' ORDER BY v.version DESC LIMIT 1") as string;
  free = await scalar("SELECT v.id FROM subscription_plan_versions v JOIN subscription_plans p ON p.id=v.plan_id WHERE p.organization_id IS NULL AND p.slug='free' ORDER BY v.version DESC LIMIT 1") as string;
  await db.query("INSERT INTO memberships(organization_id,user_id,role,status) VALUES($1,$2,'ADMIN','active')", [org, admin]);
}, 60000);
afterAll(async () => { await db?.close(); });
beforeEach(async () => { await db.exec("BEGIN"); });
afterEach(async () => { await db.exec("ROLLBACK"); });

it("preserves onboarding and its single default warehouse", async () => {
  expect(Number(await scalar("SELECT count(*) FROM warehouses WHERE organization_id=$1", [org]))).toBe(1);
  expect(await scalar("SELECT check_entitlement($1,'ai.assistant')", [org])).toBe(true);
});
it("rejects FREE AI settings and checks eligibility despite a stale active status", async () => {
  await db.query("UPDATE subscriptions SET plan_version_id=$2 WHERE organization_id=$1", [org, free]);
  expect(await scalar("SELECT check_entitlement($1,'ai.assistant')", [org])).toBe(false);
  await expect(rejected("INSERT INTO ai_settings(organization_id,is_enabled) VALUES($1,true)", [org])).rejects.toThrow("plano vigente");
  await db.query("UPDATE subscriptions SET plan_version_id=$2,current_period_end=now()-interval '1 second' WHERE organization_id=$1", [org, pro]);
  expect(await scalar("SELECT check_entitlement($1,'crm.customers')", [org])).toBe(false);
  await expect(rejected("INSERT INTO customers(organization_id,name) VALUES($1,'Expired')", [org])).rejects.toThrow("plano vigente");
});
it("requires an eligible period for trial and grace and rejects paused subscriptions", async () => {
  await db.query("UPDATE subscriptions SET status='trialing',trial_end=now()-interval '1 minute' WHERE organization_id=$1", [org]);
  expect(await scalar("SELECT check_entitlement($1,'ai.assistant')", [org])).toBe(false);
  await db.query("UPDATE subscriptions SET status='grace_period',current_period_end=now()-interval '1 day' WHERE organization_id=$1", [org]);
  expect(await scalar("SELECT check_entitlement($1,'ai.assistant')", [org])).toBe(true);
  await db.query("UPDATE subscriptions SET current_period_end=now()-interval '30 days' WHERE organization_id=$1", [org]);
  expect(await scalar("SELECT check_entitlement($1,'ai.assistant')", [org])).toBe(false);
  await db.query("UPDATE subscriptions SET status='paused',current_period_end=now()+interval '1 month' WHERE organization_id=$1", [org]);
  expect(await scalar("SELECT check_entitlement($1,'ai.assistant')", [org])).toBe(false);
});
it("enforces customer capacity on trusted inserts and reactivation without blocking archiving", async () => {
  await db.query("UPDATE plan_entitlements SET limit_value=2 WHERE plan_version_id=$1 AND feature_key='crm.customers'", [pro]);
  const first = await customer("First");
  await customer("Second");
  await expect(rejected("INSERT INTO customers(organization_id,name) VALUES($1,'Over limit')", [org])).rejects.toThrow("Limite do plano");
  await db.query("UPDATE customers SET archived_at=now() WHERE id=$1", [first]);
  await customer("Replacement");
  await expect(rejected("UPDATE customers SET archived_at=NULL WHERE id=$1", [first])).rejects.toThrow("Limite do plano");
});
it("enforces monthly order capacity and prevents backdating to evade it", async () => {
  await db.query("UPDATE plan_entitlements SET limit_value=1 WHERE plan_version_id=$1 AND feature_key='sales.orders'", [pro]);
  await db.query("INSERT INTO orders(organization_id,document_number,status,created_by) VALUES($1,'PLAN-1','draft',$2)", [org, owner]);
  await expect(rejected("INSERT INTO orders(organization_id,document_number,status,created_by) VALUES($1,'PLAN-2','draft',$2)", [org, owner])).rejects.toThrow("Limite do plano");
  await expect(rejected("INSERT INTO orders(organization_id,document_number,status,created_by,created_at) VALUES($1,'PLAN-OLD','draft',$2,now()-interval '1 month')", [org, owner])).rejects.toThrow("período atual");
  await db.query("UPDATE orders SET notes='Allowed edit at capacity' WHERE organization_id=$1", [org]);
});
it("denies operational writes without a subscription", async () => {
  await db.query("DELETE FROM subscriptions WHERE organization_id=$1", [org]);
  await expect(rejected("INSERT INTO customers(organization_id,name) VALUES($1,'No plan')", [org])).rejects.toThrow("plano vigente");
  expect(await scalar("SELECT get_entitlement_limit($1,'crm.customers')", [org])).toBe(0);
});
it("reserves an organization-wide AI budget before use and rejects replay", async () => {
  await db.query("UPDATE plan_entitlements SET limit_value=2 WHERE plan_version_id=$1 AND feature_key='ai.assistant'", [pro]);
  await db.query("INSERT INTO ai_settings(organization_id,is_enabled,daily_limit,usage_limit_monthly) VALUES($1,true,999,999)", [org]);
  const request = "72000000-0000-4000-8000-000000000001";
  expect(await scalar("SELECT consume_ai_quota($1,$2,$3)", [org, owner, request])).toBe(true);
  expect(await scalar("SELECT consume_ai_quota($1,$2,$3)", [org, owner, request])).toBe(false);
  expect(await scalar("SELECT consume_ai_quota($1,$2,gen_random_uuid())", [org, admin])).toBe(true);
  expect(await scalar("SELECT consume_ai_quota($1,$2,gen_random_uuid())", [org, owner])).toBe(false);
  expect(Number(await scalar("SELECT count(*) FROM ai_request_reservations WHERE organization_id=$1", [org]))).toBe(2);
  expect(await scalar("SELECT has_function_privilege('authenticated','public.consume_ai_quota(uuid,uuid,uuid)','EXECUTE')")).toBe(false);
});
it("checks the monthly AI ceiling as well as the plan daily ceiling", async () => {
  await db.query("INSERT INTO ai_settings(organization_id,is_enabled,daily_limit,usage_limit_monthly) VALUES($1,true,999,1)", [org]);
  expect(await scalar("SELECT consume_ai_quota($1,$2,gen_random_uuid())", [org, owner])).toBe(true);
  expect(await scalar("SELECT consume_ai_quota($1,$2,gen_random_uuid())", [org, owner])).toBe(false);
});
