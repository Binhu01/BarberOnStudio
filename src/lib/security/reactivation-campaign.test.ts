// @vitest-environment node
import { afterAll, beforeAll, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "../../../scripts/check-database.mjs";

let db: PGlite, org: string, foreignOrg: string, campaign: string;
const owner = "96000000-0000-4000-8000-000000000001", employee = "96000000-0000-4000-8000-000000000002";
async function scalar(sql: string, args: unknown[] = []) { return Object.values((await db.query<Record<string, unknown>>(sql, args)).rows[0] ?? {})[0]; }
async function populate(id = campaign, actor = owner, organization = org) { return scalar("SELECT populate_reactivation_campaign($1,$2,$3)", [organization, actor, id]); }
beforeAll(async () => {
  db = await createTestDatabase();
  await db.exec("SELECT set_config('request.jwt.claim.role','service_role',false)");
  await db.query("INSERT INTO auth.users(id,email) VALUES($1,'campaign-owner@example.invalid'),($2,'campaign-employee@example.invalid')", [owner, employee]);
  org = await scalar("SELECT create_organization_with_owner($1,'Campaign A','campaign-a')", [owner]) as string;
  foreignOrg = await scalar("SELECT create_organization_with_owner($1,'Campaign B','campaign-b')", [owner]) as string;
  for (const organization of [org, foreignOrg]) await db.query("SELECT activate_initial_subscription($1,$2)", [organization, owner]);
  await db.query("INSERT INTO memberships(organization_id,user_id,role,status) VALUES($1,$2,'EMPLOYEE','active')", [org, employee]);
  const customer = await scalar("INSERT INTO customers(organization_id,name) VALUES($1,'Inactive local customer') RETURNING id", [org]);
  // Historical fixture in this isolated in-memory database only.
  await db.exec("BEGIN; SET LOCAL session_replication_role='replica';");
  await db.query("INSERT INTO orders(organization_id,customer_id,created_by,document_number,status,subtotal,total,created_at) VALUES($1,$2,$3,'QA-OLD','completed',35,35,now()-interval '60 days')", [org, customer, owner]);
  await db.exec("COMMIT;");
  campaign = await scalar("INSERT INTO reactivation_campaigns(organization_id,name,message_template) VALUES($1,'Local campaign','Local message') RETURNING id", [org]) as string;
}, 60000);
afterAll(async () => { await db?.close(); });

it("serializes population calls and does not duplicate recipients or audit events", async () => {
  expect(await Promise.all([populate(), populate()])).toEqual([1, 0]);
  expect(Number(await scalar("SELECT count(*) FROM reactivation_recipients WHERE campaign_id=$1", [campaign]))).toBe(1);
  expect(Number(await scalar("SELECT target_count FROM reactivation_campaigns WHERE id=$1", [campaign]))).toBe(1);
  await db.query("UPDATE reactivation_recipients SET status='converted',converted_at=now() WHERE campaign_id=$1", [campaign]);
  expect(await populate()).toBe(0);
  expect(await scalar("SELECT status FROM reactivation_recipients WHERE campaign_id=$1", [campaign])).toBe("converted");
  expect(Number(await scalar("SELECT count(*) FROM audit_logs WHERE resource_id=$1 AND action='reactivation_recipients_populated'", [campaign]))).toBe(1);
});
it("rejects foreign campaigns, unprivileged actors and direct client writes", async () => {
  await expect(populate(campaign, owner, foreignOrg)).rejects.toThrow("Campanha não encontrada");
  await expect(populate(campaign, employee)).rejects.toThrow("Permissão negada");
  expect(await scalar("SELECT has_function_privilege('authenticated','populate_reactivation_campaign(uuid,uuid,uuid)','EXECUTE')")).toBe(false);
  expect(await scalar("SELECT has_table_privilege('authenticated','reactivation_recipients','INSERT')")).toBe(false);
});
it("rolls back recipients and target count when the audit write fails", async () => {
  const id = await scalar("INSERT INTO reactivation_campaigns(organization_id,name,message_template) VALUES($1,'Rollback campaign','Local message') RETURNING id", [org]) as string;
  await db.exec("CREATE FUNCTION reject_local_campaign_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'local campaign audit failure'; END $$; CREATE TRIGGER reject_local_campaign_audit BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION reject_local_campaign_audit();");
  try {
    await expect(populate(id)).rejects.toThrow("local campaign audit failure");
    expect(Number(await scalar("SELECT count(*) FROM reactivation_recipients WHERE campaign_id=$1", [id]))).toBe(0);
    expect(await scalar("SELECT target_count FROM reactivation_campaigns WHERE id=$1", [id])).toBeNull();
  } finally { await db.exec("DROP TRIGGER reject_local_campaign_audit ON audit_logs; DROP FUNCTION reject_local_campaign_audit();"); }
  expect(await populate(id)).toBe(1);
});
