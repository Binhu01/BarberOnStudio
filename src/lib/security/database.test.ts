// @vitest-environment node
import {beforeAll,afterAll,describe,it,expect} from 'vitest';
import {createTestDatabase} from '../../../scripts/check-database.mjs';
import type {PGlite} from '@electric-sql/pglite';
let db:PGlite;
const owner='10000000-0000-4000-8000-000000000001',employee='10000000-0000-4000-8000-000000000002',other='10000000-0000-4000-8000-000000000003';
let org:string,foreignOrg:string,barber:string,service:string,account:string,session:string;
async function scalar(sql:string,args:unknown[]=[]){const {rows}=await db.query<Record<string,unknown>>(sql,args);return Object.values(rows[0]??{})[0];}
async function asRole(role:string,user:string|null,run:()=>Promise<void>){await db.exec('SET ROLE '+role);await db.query("SELECT set_config('request.jwt.claim.role',$1,false),set_config('request.jwt.claim.sub',$2,false)",[role,user??'']);try{await run();}finally{await db.exec('RESET ROLE');await db.query("SELECT set_config('request.jwt.claim.role','service_role',false),set_config('request.jwt.claim.sub','',false)");}}
async function makeOrder(total=0,organization=org){return await scalar("INSERT INTO orders(organization_id,document_number,status,created_by,subtotal,total) VALUES($1,gen_random_uuid()::text,'open',$2,$3,$3) RETURNING id",[organization,organization===org?owner:other,total]) as string;}
beforeAll(async()=>{
 db=await createTestDatabase();
 await db.query("SELECT set_config('request.jwt.claim.role','service_role',false)");
 for(const [id,name] of [[owner,'Owner'],[employee,'Employee'],[other,'Other']])await db.query("INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES($1,$2,$3)",[id,name+'@local.invalid',{full_name:name}]);
 org=await scalar("INSERT INTO organizations(name,slug,created_by) VALUES('Local A','local-a',$1) RETURNING id",[owner]) as string;
 foreignOrg=await scalar("INSERT INTO organizations(name,slug,created_by) VALUES('Local B','local-b',$1) RETURNING id",[other]) as string;
 await db.query("INSERT INTO memberships(organization_id,user_id,role,status) VALUES($1,$2,'OWNER','active'),($3,$4,'OWNER','active')",[org,owner,foreignOrg,other]);
 await db.query('SELECT activate_initial_subscription($1,$2)',[org,owner]);
 await db.query('SELECT activate_initial_subscription($1,$2)',[foreignOrg,other]);
 await db.query("INSERT INTO memberships(organization_id,user_id,role,status) VALUES($1,$2,'EMPLOYEE','active')",[org,employee]);
 barber=await scalar('SELECT id FROM memberships WHERE user_id=$1',[employee]) as string;
 await db.query("INSERT INTO barbershop_settings(organization_id,shop_name,public_slug,min_advance_hours,default_timezone) VALUES($1,'Local A','local-a',0,'America/Sao_Paulo')",[org]);
 await db.query("INSERT INTO barber_schedules(organization_id,membership_id,day_of_week,is_working_day,start_time,end_time,lunch_start,lunch_end) SELECT $1,$2,i,true,'09:00','18:00','12:00','13:00' FROM generate_series(0,6)i",[org,barber]);
 service=await scalar("INSERT INTO barber_services(organization_id,name,price,duration_minutes) VALUES($1,'Local haircut',50,30) RETURNING id",[org]) as string;
 account=await scalar("INSERT INTO financial_accounts(organization_id,name,account_type) VALUES($1,'Audit account','cash') RETURNING id",[org]) as string;
 const register=await scalar("INSERT INTO cash_registers(organization_id,name) VALUES($1,'Audit drawer') RETURNING id",[org]);
 const member=await scalar('SELECT id FROM memberships WHERE user_id=$1',[owner]);
 session=await scalar("INSERT INTO cash_sessions(organization_id,cash_register_id,opened_by,opening_amount,status) VALUES($1,$2,$3,100,'open') RETURNING id",[org,register,member]) as string;
},60000);
afterAll(async()=>{await db?.close();});
describe('Database security and transactional regressions',()=>{
 it('does not expose privileged functions or personal tables to anonymous callers',async()=>{
  expect(await scalar("SELECT has_function_privilege('anon','public.register_payment(uuid,uuid,text,text,numeric,numeric,timestamptz,text,uuid,text)','EXECUTE')")).toBe(false);
  expect(await scalar("SELECT has_table_privilege('anon','public.public_bookings','SELECT')")).toBe(false);
  expect(await scalar("SELECT has_table_privilege('anon','public.profiles','SELECT')")).toBe(false);
  expect(await scalar("SELECT has_table_privilege('authenticated','public.whatsapp_config','SELECT')")).toBe(false);
  expect(await scalar("SELECT has_table_privilege('authenticated','public.integration_connections','SELECT')")).toBe(false);
 });
 it('rejects unauthorized financial operations and cross-organization status changes',async()=>{await asRole('authenticated',employee,async()=>{
  await expect(db.query("SELECT register_payment($1,$2,'inbound','cash',100,0,now(),NULL,$3,NULL)",[org,account,employee])).rejects.toThrow();
  const event=await scalar("SELECT gen_random_uuid()");
  await expect(db.query("SELECT change_appointment_status($1,'cancelled',NULL,$2)",[event,employee])).rejects.toThrow();
 });});
 it('does not expose business mutations through the authenticated Data API',async()=>{expect(await scalar("SELECT has_function_privilege('authenticated','public.add_payment_to_order(uuid,text,numeric,numeric,text)','EXECUTE')")).toBe(false);});
 it('allows members to read plan features without order-edit permission and rejects foreign tenants',async()=>{
  await db.query("INSERT INTO membership_permissions(organization_id,membership_id,permission_id,effect,created_by) SELECT $1,$2,id,'deny',$3 FROM permissions WHERE permission_key='orders.edit'",[org,barber,owner]);
  try{await asRole('authenticated',employee,async()=>{
   expect(await scalar("SELECT has_permission($1,$2,'orders.edit')",[org,employee])).toBe(false);
   expect(typeof await scalar("SELECT check_entitlement($1,'local-feature')",[org])).toBe('boolean');
   expect(typeof await scalar("SELECT get_entitlement_limit($1,'local-feature')",[org])).toBe('number');
   await expect(db.query("SELECT check_entitlement($1,'local-feature')",[foreignOrg])).rejects.toThrow('Acesso negado');
  });}finally{await db.query("DELETE FROM membership_permissions WHERE membership_id=$1",[barber]);}
 });
 it('rejects foreign keys that cross organizations even for trusted writes',async()=>{const foreignOrder=await makeOrder(0,foreignOrg);await expect(db.query("INSERT INTO order_items(organization_id,order_id,description,quantity,unit_price,total) VALUES($1,$2,'Bad',1,10,10)",[org,foreignOrder])).rejects.toThrow('fora da organização');});
 it('isolates order reads for authenticated members',async()=>{const own=await makeOrder();await asRole('authenticated',employee,async()=>{const {rows}=await db.query<{organization_id:string}>('SELECT organization_id FROM orders');expect(rows.length).toBeGreaterThan(0);expect(rows.every(row=>row.organization_id===org)).toBe(true);});expect(own).toBeTruthy();});
 it('posts a fee once and reverses the exact ledger entries',async()=>{const id=await scalar("SELECT register_payment($1,$2,'inbound','cash',100,3,now(),'Fee test',$3,'audit-fee')",[org,account,owner]);expect(Number(await scalar('SELECT sum(amount) FROM financial_transactions WHERE financial_account_id=$1',[account]))).toBe(97);await db.query("SELECT reverse_payment($1,$2,'Reverse test',$3)",[org,id,owner]);expect(Number(await scalar('SELECT sum(amount) FROM financial_transactions WHERE financial_account_id=$1',[account]))).toBe(0);});
 it('mutates items and totals atomically and rolls back invalid discounts',async()=>{const order=await makeOrder();await db.query("SELECT mutate_comanda_item($1,$2,'insert',$3,NULL,$4)",[org,owner,order,{description:'Local haircut',quantity:2,unit_price:50,discount:0}]);expect(Number(await scalar('SELECT total FROM orders WHERE id=$1',[order]))).toBe(100);await expect(db.query("SELECT mutate_comanda_item($1,$2,'insert',$3,NULL,$4)",[org,owner,order,{description:'Bad',quantity:1,unit_price:50,discount:51}])).rejects.toThrow();expect(Number(await scalar('SELECT count(*) FROM order_items WHERE order_id=$1',[order]))).toBe(1);
  await db.query('UPDATE orders SET cash_session_id=$1 WHERE id=$2',[session,order]);
  await db.query('SELECT complete_comanda($1,$2,$3,0,$4,NULL)',[org,owner,order,[{payment_method:'cash',amount:100,change_amount:0}]]);
  await db.query('SELECT complete_comanda($1,$2,$3,0,$4,NULL)',[org,owner,order,[{payment_method:'cash',amount:100,change_amount:0}]]);
  expect(Number(await scalar('SELECT count(*) FROM order_payments WHERE order_id=$1',[order]))).toBe(1);
  expect(Number(await scalar('SELECT amount_received FROM receivables WHERE order_id=$1',[order]))).toBe(100);
 });
 it('counts cash sales and withdrawals but excludes electronic payments when closing',async()=>{await db.query("SELECT record_cash_movement($1,$2,$3,'sale',30,'PIX test','pix',NULL,NULL)",[org,owner,session]);await db.query("SELECT record_cash_movement($1,$2,$3,'withdrawal',20,'Withdrawal','cash',NULL,NULL)",[org,owner,session]);await db.query('SELECT close_cash_session($1,$2,$3,180,NULL)',[org,owner,session]);expect(Number(await scalar('SELECT difference FROM cash_sessions WHERE id=$1',[session]))).toBe(0);await expect(db.query("SELECT record_cash_movement($1,$2,$3,'sale',1,'Closed','cash',NULL,NULL)",[org,owner,session])).rejects.toThrow();});
 it('uses shop timezone and rejects services crossing the lunch interval',async()=>{expect(await scalar("SELECT check_public_availability($1,$2,((current_date+2)+time '11:45') AT TIME ZONE 'America/Sao_Paulo',30)",[org,barber])).toBe(false);const slots=await db.query<{slot_start:Date}>('SELECT * FROM get_public_available_slots($1,$2,$3,current_date+2)',[org,service,barber]);expect(slots.rows.length).toBeGreaterThan(0);expect(new Date(slots.rows[0].slot_start).getUTCHours()).toBe(12);});
 it('creates booking and calendar together and prevents duplicate reservations without preference',async()=>{const booking=await scalar("SELECT create_public_booking_atomic($1,$2,NULL,((current_date+2)+time '09:00') AT TIME ZONE 'America/Sao_Paulo','Local customer','11999990000',NULL,NULL)",[org,service]) as {booking_id:string;confirmation_token:string};expect(await scalar('SELECT calendar_event_id IS NOT NULL AND assigned_barber_id IS NOT NULL FROM public_bookings WHERE id=$1',[booking.booking_id])).toBe(true);await expect(db.query("SELECT create_public_booking_atomic($1,$2,NULL,((current_date+2)+time '09:00') AT TIME ZONE 'America/Sao_Paulo','Second customer','11999990001',NULL,NULL)",[org,service])).rejects.toThrow('indisponível');expect(await scalar("SELECT change_public_booking_by_token('bad',true)")).toBe(false);expect(await scalar('SELECT change_public_booking_by_token($1,true)',[booking.confirmation_token])).toBe(true);expect(await scalar('SELECT c.status FROM calendar_events c JOIN public_bookings b ON b.calendar_event_id=c.id WHERE b.id=$1',[booking.booking_id])).toBe('cancelled');});
 it('persists provider approvals and refunds idempotently and validates the amount',async()=>{
  const order=await makeOrder(50);
  await expect(db.query("SELECT apply_order_provider_payment('provider-local',$1,1,'BRL','approved',now())",[order])).rejects.toThrow('corresponde');
  await db.query("SELECT apply_order_provider_payment('provider-local',$1,50,'BRL','approved',now())",[order]);
  await db.query("SELECT apply_order_provider_payment('provider-local',$1,50,'BRL','approved',now())",[order]);
  expect(Number(await scalar('SELECT count(*) FROM order_payments WHERE order_id=$1',[order]))).toBe(1);
  await db.query("SELECT apply_order_provider_payment('provider-local',$1,50,'BRL','refunded',now())",[order]);
  expect(await scalar('SELECT status FROM orders WHERE id=$1',[order])).toBe('cancelled');
  expect(Number(await scalar('SELECT amount_received FROM receivables WHERE order_id=$1',[order]))).toBe(0);
 });
 it('updates a SaaS payment and its event atomically and only once',async()=>{
  const plan=await scalar("INSERT INTO subscription_plans(name,slug) VALUES('Local billing','local-billing') RETURNING id");
  const version=await scalar("INSERT INTO subscription_plan_versions(plan_id,version,monthly_price,annual_price,currency) VALUES($1,1,100,1000,'BRL') RETURNING id",[plan]);
  await db.query("INSERT INTO subscriptions(organization_id,plan_version_id,status) VALUES($1,$2,'incomplete') ON CONFLICT(organization_id) DO UPDATE SET plan_version_id=excluded.plan_version_id,status='incomplete'",[foreignOrg,version]);
  await expect(db.query("SELECT apply_saas_payment_event('bad-local',$1,'saas-pay',1,'BRL','approved',now())",[foreignOrg])).rejects.toThrow('corresponde');
  await db.query("SELECT apply_saas_payment_event('local-approved',$1,'saas-pay',100,'BRL','approved',now())",[foreignOrg]);
  await db.query("SELECT apply_saas_payment_event('local-approved',$1,'saas-pay',100,'BRL','approved',now())",[foreignOrg]);
  expect(await scalar('SELECT status FROM subscriptions WHERE organization_id=$1',[foreignOrg])).toBe('active');
  expect(Number(await scalar("SELECT count(*) FROM subscription_payment_events WHERE event_id='local-approved'"))).toBe(1);
 });
 it('claims a queued notification only once',async()=>{const id=await scalar("INSERT INTO notification_logs(organization_id,channel,recipient_type,event_type,status) VALUES($1,'in_app','admin','audit','queued') RETURNING id",[org]);expect(await scalar('SELECT claim_notification($1)',[id])).toBe(true);expect(await scalar('SELECT claim_notification($1)',[id])).toBe(false);});
});

it('preserves legacy subscriptions and separates a shared profile into tenant-owned customers',async()=>{
 const legacy=await createTestDatabase({stopBefore:'202612010005_tenant_customer_records.sql'});
 try{
  const actor='20000000-0000-4000-8000-000000000001',customer='20000000-0000-4000-8000-000000000002';
  await legacy.query("SELECT set_config('request.jwt.claim.role','service_role',false)");
  await legacy.query("INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES($1,'owner-legacy@local.invalid','{}'),($2,'customer-legacy@local.invalid','{}')",[actor,customer]);
  for(const slug of ['legacy-a','legacy-b']){
   const org=(await legacy.query<{id:string}>("INSERT INTO organizations(name,slug,created_by) VALUES($1,$1,$2) RETURNING id",[slug,actor])).rows[0].id;
   const plan=(await legacy.query<{id:string}>("INSERT INTO subscription_plans(organization_id,name,slug,price) VALUES($1,'Legacy plan',$2,10) RETURNING id",[org,slug+'-plan'])).rows[0].id;
   await legacy.query("INSERT INTO client_subscriptions(organization_id,customer_profile_id,subscription_plan_id,current_period_start,current_period_end,status) VALUES($1,$2,$3,now(),now()+interval '1 month','active')",[org,customer,plan]);
  }
  const {readdir,readFile}=await import('node:fs/promises');
  for(const file of (await readdir('supabase/migrations')).filter(name=>name.endsWith('.sql')&&name>='202612010005').sort())await legacy.exec(await readFile('supabase/migrations/'+file,'utf8'));
  const {rows}=await legacy.query<{customer_profile_id:string;organization_id:string;customer_org:string;status:string}>('SELECT s.customer_profile_id,s.organization_id,c.organization_id AS customer_org,s.status FROM client_subscriptions s JOIN customers c ON c.id=s.customer_profile_id');
  expect(rows).toHaveLength(2);expect(new Set(rows.map(row=>row.customer_profile_id)).size).toBe(2);expect(rows.every(row=>row.organization_id===row.customer_org&&row.status==='active')).toBe(true);
 }finally{await legacy.close();}
},60000);
