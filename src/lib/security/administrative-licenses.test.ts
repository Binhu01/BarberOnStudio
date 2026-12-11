// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "../../../scripts/check-database.mjs";
let db:PGlite,org:string,plan:string;
const owner="79000000-0000-4000-8000-000000000001", second="79000000-0000-4000-8000-000000000002",
  admin="79000000-0000-4000-8000-000000000003", support="79000000-0000-4000-8000-000000000004";
async function scalar<T=unknown>(sql:string,args:unknown[]=[]):Promise<T> {return Object.values((await db.query<Record<string,T>>(sql,args)).rows[0])[0];}
async function command(operation:string,payload:Record<string,unknown>={},actor=admin,request=crypto.randomUUID()) {
  return scalar<Record<string,unknown>>("SELECT administer_organization_license($1,$2,$3,$4,'Operação de teste autorizada',$5)",[org,actor,request,operation,JSON.stringify(payload)]);
}
async function grant(permanent=false,reactivate=false) {
  return command('grant',{plan_version_id:plan,permanent,ends_at:permanent?null:new Date(Date.now()+30*86400000).toISOString(),reactivate_owners:reactivate});
}
async function reject(run:()=>Promise<unknown>,pattern:RegExp) {
  await db.exec('SAVEPOINT denied');
  try {await expect(run()).rejects.toThrow(pattern);} finally {await db.exec('ROLLBACK TO SAVEPOINT denied; RELEASE SAVEPOINT denied');}
}
beforeAll(async()=>{
  db=await createTestDatabase();
  await db.exec("SELECT set_config('request.jwt.claim.role','service_role',false)");
  for(const [index,id] of [owner,second,admin,support].entries()) await db.query("INSERT INTO auth.users(id,email) VALUES($1,$2)",[id,`license-${index}@local.invalid`]);
  await db.query("INSERT INTO platform_admins(user_id,internal_role) VALUES($1,'super_admin'),($2,'support')",[admin,support]);
  org=await scalar<string>("SELECT create_organization_with_owner($1,'Legacy license','legacy-license')",[owner]);
  plan=await scalar<string>("SELECT v.id FROM subscription_plan_versions v JOIN subscription_plans p ON p.id=v.plan_id WHERE p.organization_id IS NULL AND p.slug='pro' ORDER BY v.version DESC LIMIT 1");
},60000);
afterAll(async()=>{await db?.close();});
beforeEach(async()=>{await db.exec('BEGIN');});
afterEach(async()=>{await db.exec('ROLLBACK');});

it("adjusts the terms of a manual license without changing the plan or recording a payment", async () => {
  const granted = await grant();
  const request = crypto.randomUUID();
  const through = await scalar<string>("SELECT (current_date + 60)::text");
  const setTerms = (actor: string, amount: number) => db.query(
    "SELECT set_manual_license_terms($1,$2,$3,'Ajuste de vigência e valor',$4,$5)",
    [org, actor, request, through, amount],
  );
  await reject(() => setTerms(support, 60), /Administrador de licenças/);
  await setTerms(admin, 60);
  await setTerms(admin, 60);
  await reject(() => setTerms(admin, 65), /Solicitação já utilizada/);
  expect(await scalar("SELECT count(*)::int FROM license_admin_operations WHERE request_id=$1", [request])).toBe(1);
  expect(await scalar("SELECT count(*)::int FROM license_external_payments WHERE organization_id=$1", [org])).toBe(0);
  expect(await scalar("SELECT id FROM subscriptions WHERE organization_id=$1", [org])).toBe(granted.subscription_id);
  expect(await scalar("SELECT plan_version_id FROM subscriptions WHERE organization_id=$1", [org])).toBe(plan);
  expect(await scalar("SELECT manual_license_amount::text FROM subscriptions WHERE organization_id=$1", [org])).toBe("60.00");
  expect(await scalar("SELECT (current_period_end AT TIME ZONE 'America/Sao_Paulo')::date::text FROM subscriptions WHERE organization_id=$1", [org])).toBe(through);
});

it('recovers a legacy suspended owner by granting a license before updating membership, without creating any Auth account',async()=>{
  await db.query("UPDATE memberships SET status='suspended' WHERE organization_id=$1",[org]);
  const users=await scalar('SELECT count(*) FROM auth.users');
  await grant(false,true);
  expect(await scalar("SELECT status FROM memberships WHERE organization_id=$1",[org])).toBe('active');
  expect(await scalar("SELECT check_entitlement($1,'crm.customers')",[org])).toBe(true);
  expect(await scalar('SELECT count(*) FROM auth.users')).toBe(users);
});
it('rejects owner self-grants, support writes, inactive admins and direct browser execution',async()=>{
  for(const actor of [owner,support]) await reject(()=>command('grant',{plan_version_id:plan,permanent:true},actor),/Administrador/);
  await db.query("UPDATE platform_admins SET is_active=false WHERE user_id=$1",[admin]);
  await reject(()=>grant(),/Administrador/);
  for(const role of ['anon','authenticated']) expect(await scalar("SELECT has_function_privilege($1,'public.administer_organization_license(uuid,uuid,uuid,text,text,jsonb)','EXECUTE')",[role])).toBe(false);
  expect(await scalar("SELECT count(*) FROM subscriptions WHERE organization_id=$1",[org])).toBe(0);
});
it('renews once per request, rejects replay with changed data and records the actor and before/after snapshot',async()=>{
  await grant();
  const request=crypto.randomUUID();
  const original=await scalar<Date>("SELECT current_period_end FROM subscriptions WHERE organization_id=$1",[org]);
  const first=await command('renew',{months:1},admin,request);
  const end=await scalar<Date>("SELECT current_period_end FROM subscriptions WHERE organization_id=$1",[org]);
  expect(new Date(end).getTime()).toBeGreaterThan(new Date(original).getTime());
  expect(await command('renew',{months:1},admin,request)).toEqual(first);
  expect(await scalar("SELECT current_period_end FROM subscriptions WHERE organization_id=$1",[org])).toEqual(end);
  await reject(()=>command('renew',{months:2},admin,request),/outros dados/);
  expect(await scalar("SELECT actor_user_id FROM license_admin_operations WHERE request_id=$1",[request])).toBe(admin);
  expect(await scalar("SELECT before_state->>'id'=after_state->>'id' FROM license_admin_operations WHERE request_id=$1",[request])).toBe(true);
});
it('requires explicit permanence; suspension and expiry never suspend or delete memberships',async()=>{
  await reject(()=>command('grant',{plan_version_id:plan,permanent:false}),/Vigência/);
  await grant(true);
  expect(await scalar("SELECT current_period_end FROM subscriptions WHERE organization_id=$1",[org])).toBeNull();
  expect(await scalar("SELECT check_entitlement($1,'ai.assistant')",[org])).toBe(true);
  await command('pause');
  expect(await scalar("SELECT check_entitlement($1,'ai.assistant')",[org])).toBe(false);
  expect(await scalar("SELECT status FROM memberships WHERE organization_id=$1",[org])).toBe('active');
  await command('reactivate');
  expect(await scalar("SELECT check_entitlement($1,'ai.assistant')",[org])).toBe(true);
  await grant();
  await db.query("UPDATE subscriptions SET current_period_end=now()-interval '1 second' WHERE organization_id=$1",[org]);
  await reject(()=>command('reactivate'),/Renove/);
  expect(await scalar("SELECT status FROM memberships WHERE organization_id=$1",[org])).toBe('active');
});
it('enforces administrative resource overrides in database triggers and stops them at license expiry',async()=>{
  await grant();
  await command('override',{feature_key:'crm.customers',is_enabled:true,limit_value:1,expires_at:null});
  await db.query("INSERT INTO customers(organization_id,name) VALUES($1,'Allowed')",[org]);
  await reject(()=>db.query("INSERT INTO customers(organization_id,name) VALUES($1,'Over limit')",[org]),/Limite/);
  await command('override',{feature_key:'ai.assistant',is_enabled:false,limit_value:null,expires_at:null});
  expect(await scalar("SELECT check_entitlement($1,'ai.assistant')",[org])).toBe(false);
  await command('clear_override',{feature_key:'ai.assistant'});
  expect(await scalar("SELECT check_entitlement($1,'ai.assistant')",[org])).toBe(true);
  await db.query("UPDATE subscriptions SET current_period_end=now()-interval '1 second' WHERE organization_id=$1",[org]);
  expect(await scalar("SELECT check_entitlement($1,'crm.customers')",[org])).toBe(false);
});
it('rolls back limits that would displace the existing owners, and never promotes employees',async()=>{
  await grant();
  await db.query("INSERT INTO memberships(organization_id,user_id,role,status) VALUES($1,$2,'OWNER','active')",[org,second]);
  await reject(()=>command('override',{feature_key:'team.owners',is_enabled:true,limit_value:1,expires_at:null}),/preservar/);
  expect(await scalar("SELECT count(*) FROM organization_entitlement_overrides WHERE organization_id=$1",[org])).toBe(0);
  await db.query("UPDATE memberships SET role='EMPLOYEE',status='suspended' WHERE organization_id=$1 AND user_id=$2",[org,second]);
  await grant(false,true);
  expect(await scalar("SELECT status FROM memberships WHERE organization_id=$1 AND user_id=$2",[org,second])).toBe('suspended');
});
it('records an explicitly confirmed external payment without renewing, charging or forging provider events',async()=>{
  await grant();
  const before=await scalar("SELECT to_jsonb(s) FROM subscriptions s WHERE organization_id=$1",[org]);
  const payload={amount:99.90,paid_at:new Date(Date.now()-60000).toISOString(),reference:'External transfer',confirmed:true};
  const request=crypto.randomUUID();
  await command('payment',payload,admin,request);
  await command('payment',payload,admin,request);
  expect(await scalar('SELECT count(*) FROM license_external_payments')).toBe(1);
  expect(await scalar("SELECT to_jsonb(s) FROM subscriptions s WHERE organization_id=$1",[org])).toEqual(before);
  expect(await scalar('SELECT count(*) FROM subscription_payment_events')).toBe(0);
  await reject(()=>command('payment',{...payload,confirmed:false}),/Confirme/);
  await reject(()=>command('payment',{...payload,amount:-1}),/check constraint/);
});
it('refuses to take over a live external-provider subscription',async()=>{
  await grant();
  await db.query("UPDATE subscriptions SET billing_provider='mercadopago',external_subscription_id='provider-test' WHERE organization_id=$1",[org]);
  await reject(()=>grant(),/reconciliação/);
});
it('blocks new business operations after expiry while retaining a narrowly scoped cancellation path',async()=>{
  await grant();
  await db.query("INSERT INTO barbershop_settings(organization_id,shop_name,public_slug,booking_enabled,allow_online_booking) VALUES($1,'Public shop','licensed-shop',true,true)",[org]);
  const appointment=await scalar<string>("INSERT INTO calendar_events(organization_id,title,start_at,end_at,created_by) VALUES($1,'Preserved appointment',now()+interval '1 day',now()+interval '1 day 30 minutes',$2) RETURNING id",[org,owner]);
  expect(await scalar("SELECT public_booking_is_available($1)",[org])).toBe(true);
  await command('pause');
  expect(await scalar("SELECT public_booking_is_available($1)",[org])).toBe(false);
  await reject(()=>db.query("INSERT INTO barber_services(organization_id,name,price,duration_minutes) VALUES($1,'Blocked',35,30)",[org]),/Licença/);
  await db.query("UPDATE calendar_events SET status='cancelled',cancelled_at=now(),cancellation_reason='Customer requested' WHERE id=$1",[appointment]);
  expect(await scalar("SELECT status FROM calendar_events WHERE id=$1",[appointment])).toBe('cancelled');
  await reject(()=>db.query("UPDATE calendar_events SET title='Unrelated mutation' WHERE id=$1",[appointment]),/Licença/);
});
