// @vitest-environment node
import {afterAll,afterEach,beforeAll,beforeEach,expect,it} from "vitest";
import type {PGlite} from "@electric-sql/pglite";
import {createTestDatabase} from "../../../scripts/check-database.mjs";
let db:PGlite;
const chief="7a000000-0000-4000-8000-000000000001",billing="7a000000-0000-4000-8000-000000000002",target="7a000000-0000-4000-8000-000000000003";
async function scalar<T=unknown>(sql:string,args:unknown[]=[]):Promise<T>{return Object.values((await db.query<Record<string,T>>(sql,args)).rows[0])[0];}
async function change(actor=chief,user=target,role='support',active=true,request=crypto.randomUUID()){
  return db.query("SELECT set_platform_admin_access($1,$2,$3,$4,'Acesso administrativo autorizado',$5)",[actor,user,role,active,request]);
}
async function reject(run:()=>Promise<unknown>,pattern:RegExp){await db.exec('SAVEPOINT denied');try{await expect(run()).rejects.toThrow(pattern);}finally{await db.exec('ROLLBACK TO SAVEPOINT denied; RELEASE SAVEPOINT denied');}}
beforeAll(async()=>{
  db=await createTestDatabase();
  await db.exec("SELECT set_config('request.jwt.claim.role','service_role',false); ALTER TABLE auth.users ADD COLUMN email_confirmed_at timestamptz");
  for(const [index,id] of [chief,billing,target].entries())await db.query("INSERT INTO auth.users(id,email,email_confirmed_at) VALUES($1,$2,now())",[id,`platform-${index}@local.invalid`]);
  await db.query("INSERT INTO platform_admins(user_id,internal_role) VALUES($1,'super_admin'),($2,'billing_admin')",[chief,billing]);
},60000);
afterAll(async()=>{await db?.close();});
beforeEach(async()=>{await db.exec('BEGIN');});
afterEach(async()=>{await db.exec('ROLLBACK');});
it('permits only verified super administrators to change platform access',async()=>{
  for(const actor of [billing,target])await reject(()=>change(actor),/Super administrador/);
  await change();
  expect(await scalar("SELECT internal_role FROM platform_admins WHERE user_id=$1",[target])).toBe('support');
  expect(await scalar('SELECT count(*) FROM platform_admin_operations')).toBe(1);
});
it('preserves the last active super administrator and allows delegation before demotion',async()=>{
  await reject(()=>change(chief,chief,'support',false),/último super/);
  await change(chief,target,'super_admin');
  await change(chief,chief,'support',false);
  expect(await scalar("SELECT is_active FROM platform_admins WHERE user_id=$1",[chief])).toBe(false);
  expect(await scalar("SELECT count(*) FROM platform_admins WHERE internal_role='super_admin' AND is_active")).toBe(1);
});
it('rejects unconfirmed users and revokes all browser write entry points',async()=>{
  await db.query("UPDATE auth.users SET email_confirmed_at=NULL WHERE id=$1",[target]);
  await reject(()=>change(),/confirmado/);
  expect(await scalar("SELECT has_function_privilege('authenticated','public.set_platform_admin_access(uuid,uuid,text,boolean,text,uuid)','EXECUTE')")).toBe(false);
  expect(await scalar("SELECT has_table_privilege('authenticated','public.platform_admins','UPDATE')")).toBe(false);
});
it('deduplicates identical changes and rejects reuse with different roles',async()=>{
  const request=crypto.randomUUID();
  await change(chief,target,'support',true,request);
  await change(chief,target,'support',true,request);
  expect(await scalar('SELECT count(*) FROM platform_admin_operations')).toBe(1);
  await reject(()=>change(chief,target,'super_admin',true,request),/outros dados/);
});
it('uses the confirmed Auth address for administrative grants and display', async () => {
  await db.query("UPDATE profiles SET email='obsolete@local.invalid' WHERE id=$1", [target]);
  const request = crypto.randomUUID();
  await db.query("SELECT set_platform_admin_access_by_email($1,' PLATFORM-2@LOCAL.INVALID ','support',true,'Acesso administrativo autorizado',$2)", [chief, request]);
  expect(await scalar("SELECT target_user_id FROM platform_admin_operations WHERE request_id=$1", [request])).toBe(target);
  expect(await scalar("SELECT email FROM list_platform_admin_accesses($1) WHERE internal_role='support'", [chief])).toBe('platform-2@local.invalid');
  expect(await scalar("SELECT has_column_privilege('authenticated','profiles','email','UPDATE')")).toBe(false);
  expect(await scalar("SELECT has_column_privilege('authenticated','profiles','full_name','UPDATE')")).toBe(true);
});
