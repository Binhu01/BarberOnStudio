// @vitest-environment node
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { createTestDatabase } from '../../../scripts/check-database.mjs';

let db: PGlite;
let version: string;
const actor = '40000000-0000-4000-8000-000000000001';
async function one<T>(sql: string, args: unknown[] = []) { return (await db.query<T>(sql, args)).rows[0]; }
async function organization() {
  const { id } = await one<{ id: string }>('SELECT create_organization_with_owner($1,$2,$2) AS id', [actor, crypto.randomUUID()]);
  await db.query("INSERT INTO subscriptions(organization_id,plan_version_id,status) VALUES($1,$2,'incomplete')", [id, version]);
  return id;
}
async function apply(org: string, event: string, payment: string, date: string, status = 'approved') {
  await db.query("SELECT apply_saas_payment_event($1,$2,$3,100,'BRL',$4,$5)", [event, org, payment, status, date]);
}
async function state(org: string) { return one<{ status: string; current_period_end: Date }>('SELECT status,current_period_end FROM subscriptions WHERE organization_id=$1', [org]); }

beforeAll(async () => {
  db = await createTestDatabase();
  await db.exec("SELECT set_config('request.jwt.claim.role','service_role',false)");
  await db.query("INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES($1,'billing-state@local.invalid','{}')", [actor]);
  const plan = await one<{ id: string }>("INSERT INTO subscription_plans(name,slug) VALUES('State regression','state-regression') RETURNING id");
  version = (await one<{ id: string }>("INSERT INTO subscription_plan_versions(plan_id,version,monthly_price,annual_price,currency) VALUES($1,1,100,1000,'BRL') RETURNING id", [plan.id])).id;
});
afterAll(async () => { await db?.close(); });

it('deduplicates the same payment across different notification IDs without shortening a renewal', async () => {
  const org = await organization();
  await apply(org, 'old-event', 'old-payment', '2030-01-01T12:00:00Z');
  await apply(org, 'new-event', 'new-payment', '2030-02-01T12:00:00Z');
  const before = await state(org);
  await apply(org, 'old-payment-new-event', 'old-payment', '2030-01-01T12:00:00Z');
  expect(await state(org)).toEqual(before);
  expect((await one<{ count: number }>("SELECT count(*)::int AS count FROM subscription_payment_events WHERE external_payment_id='old-payment'")).count).toBe(1);
});
it('ignores an earlier distinct payment and refund when a later period is paid', async () => {
  const org = await organization();
  await apply(org, 'late-new', 'late-new-payment', '2031-02-01T12:00:00Z');
  const before = await state(org);
  await apply(org, 'late-old', 'late-old-payment', '2031-01-01T12:00:00Z');
  await apply(org, 'late-refund', 'late-old-payment', '2031-01-01T12:00:00Z', 'refunded');
  expect(await state(org)).toEqual(before);
});
it('does not reactivate a refunded payment on a repeated approval', async () => {
  const org = await organization();
  await apply(org, 'refund-approved', 'refund-payment', '2032-01-01T12:00:00Z');
  await apply(org, 'refund-event', 'refund-payment', '2032-01-01T12:00:00Z', 'refunded');
  await apply(org, 'refund-replay', 'refund-payment', '2032-01-01T12:00:00Z');
  expect((await state(org)).status).toBe('paused');
});
it('rejects assigning a known provider payment to another organization', async () => {
  const org = await organization(), other = await organization();
  await apply(org, 'owned-event', 'owned-payment', '2033-01-01T12:00:00Z');
  await expect(apply(other, 'foreign-event', 'owned-payment', '2033-01-01T12:00:00Z')).rejects.toThrow('original');
});
it('preserves an administrative license when Mercado Pago reports an earlier payment or subscription', async () => {
  const org = await organization();
  const legacySubscription = 'old-provider-local';
  await db.query("UPDATE subscriptions SET billing_provider='manual',status='active',current_period_start=now(),current_period_end=now()+interval '1 month',external_subscription_id=$2 WHERE organization_id=$1",[org,legacySubscription]);
  const before = await state(org);
  await apply(org, 'old-refund-notification', 'old-provider-payment', '2033-01-01T12:00:00Z', 'refunded');
  await db.query("SELECT apply_saas_preapproval_event('old-preapproval-notification',$1,'cancelled')", [legacySubscription]);
  expect(await state(org)).toEqual(before);
  expect((await one<{count:number}>("SELECT count(*)::int AS count FROM subscription_payment_events WHERE organization_id=$1",[org])).count).toBe(0);
});
it('creates the organization and OWNER together and rolls back duplicate slugs', async () => {
  const slug = crypto.randomUUID();
  const { id } = await one<{ id: string }>('SELECT create_organization_with_owner($1,$2,$2) AS id', [actor, slug]);
  expect((await one<{ role: string }>('SELECT role FROM memberships WHERE organization_id=$1', [id])).role).toBe('OWNER');
  await expect(db.query('SELECT create_organization_with_owner($1,$2,$2)', [actor, slug])).rejects.toThrow();
  expect((await one<{ count: number }>('SELECT count(*)::int AS count FROM organizations WHERE slug=$1', [slug])).count).toBe(1);
});
it('initial activation preserves existing subscriptions and cannot reactivate a canceled one', async () => {
  const org = await organization();
  await db.query("UPDATE subscriptions SET status='canceled' WHERE organization_id=$1", [org]);
  const result = await one<{ value: { alreadyExisted: boolean } }>('SELECT activate_initial_subscription($1,$2) AS value', [org, actor]);
  expect(result.value.alreadyExisted).toBe(true);
  expect((await state(org)).status).toBe('canceled');
  await expect(db.query('SELECT activate_initial_subscription($1,$2)', [org, '40000000-0000-4000-8000-000000000002'])).rejects.toThrow('não autorizada');
});

it('initial provisioning creates exactly one subscription and audit event', async () => {
  let pro = await one<{ id: string }>("SELECT id FROM subscription_plans WHERE organization_id IS NULL AND slug='pro' LIMIT 1");
  if (!pro) pro = await one<{ id: string }>("INSERT INTO subscription_plans(name,slug) VALUES('PRO local','pro') RETURNING id");
  const next = await one<{ id: string }>("INSERT INTO subscription_plan_versions(plan_id,version,monthly_price,annual_price,currency,published_at) SELECT $1,coalesce(max(version),0)+1,100,1000,'BRL',now() FROM subscription_plan_versions WHERE plan_id=$1 RETURNING id", [pro.id]);
  await db.query("INSERT INTO plan_entitlements(plan_version_id,feature_key,is_enabled,limit_value,limit_unit) SELECT $1,e.feature_key,e.is_enabled,e.limit_value,e.limit_unit FROM plan_entitlements e JOIN subscription_plan_versions v ON v.id=e.plan_version_id WHERE v.plan_id=$2 AND v.version=1", [next.id,pro.id]);
  const { id: org } = await one<{ id: string }>('SELECT create_organization_with_owner($1,$2,$2) AS id', [actor, crypto.randomUUID()]);
  const first = await one<{ value: { subscriptionId: string; alreadyExisted: boolean } }>('SELECT activate_initial_subscription($1,$2) AS value', [org, actor]);
  const second = await one<{ value: { subscriptionId: string; alreadyExisted: boolean } }>('SELECT activate_initial_subscription($1,$2) AS value', [org, actor]);
  expect(first.value.alreadyExisted).toBe(false);
  expect(second.value).toEqual({ subscriptionId: first.value.subscriptionId, alreadyExisted: true });
  expect((await one<{ count: number }>('SELECT count(*)::int AS count FROM subscription_events WHERE organization_id=$1', [org])).count).toBe(1);
});

it('scopes client renewal batches to the requested organization', async () => {
  for (const fn of ['process_subscription_renewals', 'process_subscription_renewals_enhanced']) {
    const orgs: string[] = [];
    for (let i = 0; i < 2; i++) {
      const { id: org } = await one<{ id: string }>('SELECT create_organization_with_owner($1,$2,$2) AS id', [actor, crypto.randomUUID()]);
      await db.query('SELECT activate_initial_subscription($1,$2)', [org,actor]);
      orgs.push(org);
      const customer = await one<{ id: string }>("INSERT INTO customers(organization_id,name) VALUES($1,'Local customer') RETURNING id", [org]);
      const plan = await one<{ id: string }>("INSERT INTO subscription_plans(organization_id,name,slug,price) VALUES($1,'Local client plan',$2,10) RETURNING id", [org, crypto.randomUUID()]);
      await db.query("INSERT INTO client_subscriptions(organization_id,customer_profile_id,subscription_plan_id,current_period_start,current_period_end,status,auto_renew) VALUES($1,$2,$3,current_date-10,current_date-1,'active',false)", [org, customer.id, plan.id]);
    }
    await db.query(`SELECT * FROM ${fn}($1)`, [orgs[0]]);
    expect((await one<{ status: string }>('SELECT status FROM client_subscriptions WHERE organization_id=$1', [orgs[0]])).status).toBe('expired');
    expect((await one<{ status: string }>('SELECT status FROM client_subscriptions WHERE organization_id=$1', [orgs[1]])).status).toBe('active');
  }
});

it('renews a client period once and creates a receivable without marking it paid', async () => {
  const { id: org } = await one<{ id: string }>('SELECT create_organization_with_owner($1,$2,$2) AS id', [actor, crypto.randomUUID()]);
  await db.query('SELECT activate_initial_subscription($1,$2)', [org,actor]);
  const customer = await one<{ id: string }>("INSERT INTO customers(organization_id,name) VALUES($1,'Renewal customer') RETURNING id", [org]);
  const plan = await one<{ id: string }>("INSERT INTO subscription_plans(organization_id,name,slug,price,billing_cycle) VALUES($1,'Renewal plan',$2,10,'monthly') RETURNING id", [org, crypto.randomUUID()]);
  await db.query("INSERT INTO client_subscriptions(organization_id,customer_profile_id,subscription_plan_id,current_period_start,current_period_end,status,auto_renew) VALUES($1,$2,$3,current_date-10,current_date-1,'active',true)", [org, customer.id, plan.id]);
  const first = await one<{ renewed_count: number; receivables_created: number }>('SELECT * FROM process_subscription_renewals_enhanced($1)', [org]);
  const second = await one<{ renewed_count: number; receivables_created: number }>('SELECT * FROM process_subscription_renewals_enhanced($1)', [org]);
  expect(first).toMatchObject({ renewed_count: 1, receivables_created: 1 });
  expect(second).toMatchObject({ renewed_count: 0, receivables_created: 0 });
  const receipt = await one<{ id: string; status: string; amount_received: string; original_amount: string; description: string }>('SELECT id,status,amount_received,original_amount,description FROM receivables WHERE organization_id=$1', [org]);
  expect(receipt.status).toBe('open'); expect(Number(receipt.amount_received)).toBe(0); expect(Number(receipt.original_amount)).toBe(10);
  expect(receipt.description).toContain('Renewal customer');
  const subscription = await one<{ id: string; last_payment_at: Date | null }>('SELECT id,last_payment_at FROM client_subscriptions WHERE organization_id=$1', [org]);
  expect(subscription.last_payment_at).toBeNull();
  expect((await one<{ id: string }>('SELECT generate_subscription_receivable($1) AS id', [subscription.id])).id).toBe(receipt.id);
});

it('keeps lifetime AI totals separate from monthly and successful requests', async () => {
  const org = await organization();
  await db.query("INSERT INTO ai_usage_records(organization_id,user_id,provider,model,operation_type,status,created_at) VALUES($1,$2,'local','local','chat','success',current_date-interval '2 months'),($1,$2,'local','local','chat','success',now()),($1,$2,'local','local','chat','error',now())", [org, actor]);
  const { value } = await one<{ value: { today_requests: number; today_count: number; month_requests: number; total_count: number; errors_today: number } }>('SELECT get_ai_usage_stats($1) AS value', [org]);
  expect(value).toMatchObject({ today_requests: 1, today_count: 2, month_requests: 1, total_count: 3, errors_today: 1 });
});
