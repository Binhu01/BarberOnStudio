// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { localConnection } from '../../../scripts/local-stack.mjs';
import { localFixtures } from '../../../scripts/local/fixtures.mjs';
import { createTestDatabase } from '../../../scripts/check-database.mjs';
import { sendEmail } from '@/lib/notifications/email-sender';
import { sendWhatsappMessage } from '@/lib/notifications/whatsapp-sender';
import { getMpPayment } from '@/lib/billing/mercado-pago';
import { isLocalFunctionalTest, requireExternalServices } from './local-test-mode';

afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});

it('rejects remote targets before creating an Auth or database client',()=>{
  const keys={ANON_KEY:'local-anon-placeholder',SERVICE_ROLE_KEY:'local-service-placeholder'};
  for(const url of ['https://project.supabase.co','http://127.0.0.1:54322','http://localhost.evil.test:54321','http://user:password@localhost:54321','http://localhost:54321/remote'])expect(()=>localConnection({...keys,API_URL:url})).toThrow();
  expect(localConnection({...keys,API_URL:'http://127.0.0.1:54321'}).url).toBe('http://127.0.0.1:54321');
  expect(()=>localConnection({API_URL:'http://127.0.0.1:54321'})).toThrow();
});

it('blocks outbound messages and provider payments even when callers supply credentials',async()=>{
  vi.stubEnv('NODE_ENV','development');vi.stubEnv('BARBER_LOCAL_TEST_MODE','1');
  const network=vi.fn();vi.stubGlobal('fetch',network);
  expect(await sendEmail('unused','test@example.invalid','Test','Test')).toMatchObject({success:false,error:expect.stringContaining('desativadas')});
  expect(await sendWhatsappMessage('unused','unused','00000000000','Test')).toMatchObject({success:false,error:expect.stringContaining('desativadas')});
  await expect(getMpPayment('unused')).rejects.toThrow('desativadas');
  expect(network).not.toHaveBeenCalled();
});

it('requires an explicit development flag and never changes production behavior',()=>{
  vi.stubEnv('NODE_ENV','development');vi.stubEnv('BARBER_LOCAL_TEST_MODE','');expect(isLocalFunctionalTest()).toBe(false);
  vi.stubEnv('BARBER_LOCAL_TEST_MODE','1');expect(()=>requireExternalServices()).toThrow('desativadas');
  vi.stubEnv('NODE_ENV','production');vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL','https://project.example.invalid');
  expect(isLocalFunctionalTest()).toBe(false);expect(()=>requireExternalServices()).not.toThrow();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL','http://127.0.0.1:54321');expect(()=>requireExternalServices()).toThrow('desativadas');
});

it('loads the persistent local fixtures into the actual migrated PostgreSQL schema without overwriting edits',async()=>{
  const db=await createTestDatabase();
  try{
    const owner='92000000-0000-4000-8000-000000000001',staff='92000000-0000-4000-8000-000000000002';
    await db.exec("SELECT set_config('request.jwt.claim.role','service_role',false)");
    await db.query("INSERT INTO auth.users(id,email) VALUES($1,'local-owner@example.invalid'),($2,'local-staff@example.invalid')",[owner,staff]);
    const org=(await db.query<{id:string}>("SELECT create_organization_with_owner($1,'Local test','local-test') AS id",[owner])).rows[0].id;
    await db.query('SELECT activate_initial_subscription($1,$2)',[org,owner]);
    const barber=(await db.query<{id:string}>("INSERT INTO memberships(organization_id,user_id,role,status) VALUES($1,$2,'EMPLOYEE','active') RETURNING id",[org,staff])).rows[0].id;
    async function load(){
      for(const [table,rows] of Object.entries(localFixtures(org,owner,barber)))for(const row of rows){
        const columns=Object.keys(row),values=Object.values(row);
        await db.query(`INSERT INTO ${table} (${columns.join(',')}) VALUES (${values.map((_,i)=>'$'+(i+1)).join(',')}) ON CONFLICT DO NOTHING`,values);
      }
    }
    await load();
    await db.exec("UPDATE customers SET name='Edited locally'");
    await load();
    expect((await db.query<{name:string}>('SELECT name FROM customers')).rows).toHaveLength(3);
    expect((await db.query<{name:string}>('SELECT name FROM customers')).rows.every(row=>row.name==='Edited locally')).toBe(true);
    await db.query('SELECT activate_initial_subscription($1,$2)',[org,owner]);
    expect((await db.query<{status:string}>('SELECT status FROM subscriptions WHERE organization_id=$1',[org])).rows[0].status).toBe('active');
  }finally{await db.close();}
},60000);
