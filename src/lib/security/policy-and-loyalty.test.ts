// @vitest-environment node
import { afterAll, beforeAll, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { createTestDatabase } from "../../../scripts/check-database.mjs";
import { addPointsSchema, redeemPointsSchema } from "@/app/dashboard/fidelidade/schemas";

let db: PGlite, org: string, otherOrg: string, program: string;
const owner = "94000000-0000-4000-8000-000000000001";
const employee = "94000000-0000-4000-8000-000000000002";
async function scalar(sql: string, args: unknown[] = []) {
  return Object.values((await db.query<Record<string, unknown>>(sql, args)).rows[0] ?? {})[0];
}
async function asAuthenticated(user: string, run: () => Promise<void>) {
  await db.exec("SET ROLE authenticated");
  await db.query("SELECT set_config('request.jwt.claim.role','authenticated',false),set_config('request.jwt.claim.sub',$1,false)", [user]);
  try { await run(); } finally {
    await db.exec("RESET ROLE");
    await db.exec("SELECT set_config('request.jwt.claim.role','service_role',false),set_config('request.jwt.claim.sub','',false)");
  }
}
async function newCard(organization = org, loyaltyProgram = program, customerId?: string) {
  const customer = customerId ?? await scalar("INSERT INTO customers(organization_id,name) VALUES($1,'Local reward customer') RETURNING id", [organization]);
  return await scalar("INSERT INTO loyalty_cards(organization_id,customer_profile_id,loyalty_program_id) VALUES($1,$2,$3) RETURNING id", [organization, customer, loyaltyProgram]) as string;
}
async function mutate(card: string, kind: string, points: number, request = crypto.randomUUID(), referenceType = "manual", reference: string | null = null, actor = owner, organization = org) {
  return scalar("SELECT mutate_loyalty_points($1,$2,$3,$4,$5,$6,NULL,$7,$8)", [organization, actor, card, request, kind, points, referenceType, reference]);
}
beforeAll(async () => {
  db = await createTestDatabase();
  await db.exec("SELECT set_config('request.jwt.claim.role','service_role',false)");
  await db.query("INSERT INTO auth.users(id,email) VALUES($1,'reward-owner@example.invalid'),($2,'reward-employee@example.invalid')", [owner, employee]);
  org = await scalar("SELECT create_organization_with_owner($1,'Reward A','reward-a')", [owner]) as string;
  otherOrg = await scalar("SELECT create_organization_with_owner($1,'Reward B','reward-b')", [owner]) as string;
  for (const organization of [org, otherOrg]) {
    await db.query("INSERT INTO subscriptions(organization_id,plan_version_id,status,current_period_start,current_period_end) SELECT $1,v.id,'active',now(),now()+interval '1 month' FROM subscription_plan_versions v JOIN subscription_plans p ON p.id=v.plan_id WHERE p.slug='pro' AND p.organization_id IS NULL LIMIT 1", [organization]);
  }
  await db.query("INSERT INTO memberships(organization_id,user_id,role,status) VALUES($1,$2,'EMPLOYEE','active')", [org, employee]);
  program = await scalar("INSERT INTO loyalty_programs(organization_id,name) VALUES($1,'Local rewards') RETURNING id", [org]) as string;
}, 60000);
afterAll(async () => { await db?.close(); });

it("revokes direct log, permission, approval and balance writes even under permissive default grants", async () => {
  for (const table of ["subscription_events", "subscription_payment_events", "webhook_events", "audit_logs", "temporary_reservations", "memberships", "organization_roles", "role_permissions", "membership_permissions", "invitations", "approval_requests", "approval_votes", "loyalty_cards", "loyalty_transactions"]) {
    expect(await scalar("SELECT has_table_privilege('anon',$1,'INSERT')", [table])).toBe(false);
    for (const privilege of ["INSERT", "UPDATE", "DELETE", "TRUNCATE"]) {
      expect(await scalar("SELECT has_table_privilege('authenticated',$1,$2)", [table, privilege])).toBe(false);
    }
  }
  await asAuthenticated(employee, async () => {
    await expect(db.query("INSERT INTO audit_logs(organization_id,actor_user_id,action,module) VALUES($1,$2,'forged','team')", [org, owner])).rejects.toThrow("permission denied");
    await expect(db.query("INSERT INTO webhook_events(organization_id,provider,event_type) VALUES($1,'fake','fake')", [org])).rejects.toThrow("permission denied");
    await expect(db.query("UPDATE loyalty_cards SET current_points=1000000 WHERE organization_id=$1", [org])).rejects.toThrow("permission denied");
  });
});

it("uses audit.view for direct log reads while preserving verified server writes", async () => {
  const id = await scalar("SELECT gen_random_uuid()");
  await db.query("SELECT log_audit($1,$2,'local_security_test','team','local',$3,NULL)", [org, owner, id]);
  await asAuthenticated(employee, async () => {
    expect(Number(await scalar("SELECT count(*) FROM audit_logs WHERE resource_id=$1", [id]))).toBe(0);
  });
  await asAuthenticated(owner, async () => {
    expect(Number(await scalar("SELECT count(*) FROM audit_logs WHERE resource_id=$1", [id]))).toBe(1);
  });
  const role = await scalar("SELECT save_custom_role_permissions($1,$2,NULL,'Local test role',NULL,ARRAY['loyalty.view'])", [org, owner]);
  expect(await scalar("SELECT count(*) FROM role_permissions WHERE role_id=$1", [role])).toBe(1);
});

it("credits a retry once and rejects reuse of its request ID with a different payload", async () => {
  const card = await newCard(), request = crypto.randomUUID();
  const results = await Promise.all([mutate(card, "add", 100, request), mutate(card, "add", 100, request)]);
  expect(results[0]).toBe(results[1]);
  expect(Number(await scalar("SELECT current_points FROM loyalty_cards WHERE id=$1", [card]))).toBe(100);
  expect(Number(await scalar("SELECT count(*) FROM loyalty_transactions WHERE loyalty_card_id=$1", [card]))).toBe(1);
  expect(Number(await scalar("SELECT count(*) FROM audit_logs WHERE resource_id=$1 AND action='loyalty_points_added'", [card]))).toBe(1);
  await expect(mutate(card, "add", 101, request)).rejects.toThrow("outros dados");
});

it("processes competing redemptions without a negative balance or duplicate debit", async () => {
  const card = await newCard();
  await mutate(card, "add", 100);
  // PGlite queues concurrent calls on its one connection. This verifies final
  // invariants; PostgreSQL's FOR UPDATE/advisory locks protect separate sessions.
  const outcomes = await Promise.allSettled([mutate(card, "redeem", 70), mutate(card, "redeem", 70)]);
  expect(outcomes.filter(result => result.status === "fulfilled")).toHaveLength(1);
  expect(outcomes.filter(result => result.status === "rejected")).toHaveLength(1);
  expect(Number(await scalar("SELECT current_points FROM loyalty_cards WHERE id=$1", [card]))).toBe(30);
  expect(Number(await scalar("SELECT count(*) FROM loyalty_transactions WHERE loyalty_card_id=$1 AND transaction_type='redeem'", [card]))).toBe(1);
  const request = crypto.randomUUID();
  await mutate(card, "redeem", 30, request);
  await mutate(card, "redeem", 30, request);
  expect(Number(await scalar("SELECT current_points FROM loyalty_cards WHERE id=$1", [card]))).toBe(0);
});

it("limits campaign bonuses to one per customer even across different cards and request IDs", async () => {
  const customer = await scalar("INSERT INTO customers(organization_id,name) VALUES($1,'Campaign customer') RETURNING id", [org]) as string;
  const secondProgram = await scalar("INSERT INTO loyalty_programs(organization_id,name) VALUES($1,'Second program') RETURNING id", [org]) as string;
  const first = await newCard(org, program, customer), second = await newCard(org, secondProgram, customer);
  const campaign = await scalar("INSERT INTO reactivation_campaigns(organization_id,name,message_template,status,reward_points) VALUES($1,'Local campaign','Local message','completed',50) RETURNING id", [org]) as string;
  await expect(mutate(first, "add", 50, crypto.randomUUID(), "campaign", campaign)).rejects.toThrow("não elegível");
  await db.query("INSERT INTO reactivation_recipients(organization_id,campaign_id,customer_profile_id,status) VALUES($1,$2,$3,'sent')", [org, campaign, customer]);
  await expect(mutate(first, "add", 51, crypto.randomUUID(), "campaign", campaign)).rejects.toThrow("não elegível");
  const outcomes = await Promise.allSettled([mutate(first, "add", 50, crypto.randomUUID(), "campaign", campaign), mutate(second, "add", 50, crypto.randomUUID(), "campaign", campaign)]);
  expect(outcomes.filter(result => result.status === "fulfilled")).toHaveLength(1);
  expect(outcomes.filter(result => result.status === "rejected")).toHaveLength(1);
  expect(Number(await scalar("SELECT sum(current_points) FROM loyalty_cards WHERE customer_profile_id=$1", [customer]))).toBe(50);
});

it("rejects unprivileged actors, foreign cards, invalid points and inactive programs", async () => {
  const card = await newCard();
  await expect(mutate(card, "add", 1, crypto.randomUUID(), "manual", null, employee)).rejects.toThrow("Permissão negada");
  await expect(mutate(card, "add", 1, crypto.randomUUID(), "manual", null, owner, otherOrg)).rejects.toThrow("Cartão não encontrado");
  for (const points of [0, -1, 1000001]) await expect(mutate(card, "add", points)).rejects.toThrow("inválida");
  await expect(mutate(card, "add", 1, crypto.randomUUID(), "campaign", crypto.randomUUID())).rejects.toThrow("Campanha não encontrada");
  await db.query("UPDATE loyalty_cards SET card_status='blocked' WHERE id=$1", [card]);
  await expect(mutate(card, "redeem", 1)).rejects.toThrow("inativo");
  expect(await scalar("SELECT has_function_privilege('authenticated','mutate_loyalty_points(uuid,uuid,uuid,uuid,text,integer,text,text,uuid)','EXECUTE')")).toBe(false);
  expect(await scalar("SELECT has_function_privilege('service_role','add_loyalty_points(uuid,integer,text,text,uuid,text)','EXECUTE')")).toBe(false);
  expect(await scalar("SELECT has_function_privilege('service_role','redeem_loyalty_points(uuid,integer,text,uuid)','EXECUTE')")).toBe(false);
});

it("rolls back points, transaction and idempotency record if writing the audit fails", async () => {
  const card = await newCard(), request = crypto.randomUUID();
  await db.exec("CREATE FUNCTION reject_local_loyalty_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'local audit unavailable'; END $$; CREATE TRIGGER reject_local_loyalty_audit BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION reject_local_loyalty_audit();");
  try {
    await expect(mutate(card, "add", 10, request)).rejects.toThrow("local audit unavailable");
    expect(Number(await scalar("SELECT current_points FROM loyalty_cards WHERE id=$1", [card]))).toBe(0);
    expect(Number(await scalar("SELECT count(*) FROM loyalty_transactions WHERE request_id=$1", [request]))).toBe(0);
  } finally {
    await db.exec("DROP TRIGGER reject_local_loyalty_audit ON audit_logs; DROP FUNCTION reject_local_loyalty_audit();");
  }
  await mutate(card, "add", 10, request);
});

it("requires stable request IDs and source references in action payloads", () => {
  const input = { card_id: crypto.randomUUID(), points: 10, request_id: crypto.randomUUID() };
  expect(addPointsSchema.safeParse(input).success).toBe(true);
  expect(addPointsSchema.safeParse({ ...input, request_id: undefined }).success).toBe(false);
  expect(addPointsSchema.safeParse({ ...input, reference_type: "campaign" }).success).toBe(false);
  expect(addPointsSchema.safeParse({ ...input, reference_type: "campaign", reference_id: crypto.randomUUID() }).success).toBe(true);
  expect(addPointsSchema.safeParse({ ...input, reference_type: "bonus", reference_id: crypto.randomUUID() }).success).toBe(false);
  expect(redeemPointsSchema.safeParse({ ...input, points: 1000001 }).success).toBe(false);
});

it("blocks legacy SQL before it can reopen database policies", async () => {
  for (const file of ["supabase/CORRECAO_FINAL_COM_GRANTS.sql", "fix-memberships-recursion-v2.sql", "fix-calendar-events-public-insert.sql", "setup-completo.sql"]) {
    await expect(db.exec(await readFile(file, "utf8"))).rejects.toThrow("Script legado desativado");
  }
  expect(await scalar("SELECT has_table_privilege('anon','profiles','SELECT')")).toBe(false);
});

it("closes previously installed legacy public policies and security-definer APIs", async () => {
  const legacy = await createTestDatabase({ stopBefore: "202612020003_policy_and_loyalty_security.sql" });
  try {
    await legacy.exec("CREATE POLICY legacy_unrestricted_profiles ON profiles FOR SELECT USING(true); GRANT SELECT ON profiles,employee_profiles TO anon; CREATE POLICY legacy_public_employees ON employee_profiles FOR SELECT TO anon USING(is_available_for_booking); CREATE POLICY \"Public can read available employee_profiles\" ON employee_profiles FOR SELECT USING(is_available_for_booking); CREATE SCHEMA public_api; CREATE FUNCTION public_api.legacy_profiles() RETURNS SETOF profiles LANGUAGE sql SECURITY DEFINER AS $$ SELECT * FROM profiles $$; GRANT USAGE ON SCHEMA public_api TO anon,authenticated; GRANT EXECUTE ON FUNCTION public_api.legacy_profiles() TO anon,authenticated; CREATE VIEW public_professionals AS SELECT * FROM profiles; GRANT SELECT ON public_professionals TO anon,authenticated;");
    await legacy.exec(await readFile("supabase/migrations/202612020003_policy_and_loyalty_security.sql", "utf8"));
    const result = await legacy.query<{ denied: boolean }>("SELECT NOT has_table_privilege('anon','profiles','SELECT') AND NOT has_table_privilege('anon','employee_profiles','SELECT') AND NOT has_schema_privilege('authenticated','public_api','USAGE') AND NOT has_function_privilege('anon','public_api.legacy_profiles()','EXECUTE') AND NOT has_table_privilege('authenticated','public_professionals','SELECT') AS denied");
    expect(result.rows[0].denied).toBe(true);
    expect((await legacy.query("SELECT * FROM pg_policies WHERE policyname IN ('legacy_unrestricted_profiles','legacy_public_employees','Public can read available employee_profiles')")).rows).toHaveLength(0);
  } finally { await legacy.close(); }
}, 60000);
