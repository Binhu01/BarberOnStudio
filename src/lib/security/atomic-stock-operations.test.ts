// @vitest-environment node
import {afterAll,afterEach,beforeAll,beforeEach,expect,it} from "vitest";
import type {PGlite} from "@electric-sql/pglite";
import {createTestDatabase} from "../../../scripts/check-database.mjs";
let db:PGlite,org:string,product:string,warehouse:string,destination:string;
const owner="7d000000-0000-4000-8000-000000000001";
async function scalar<T=unknown>(sql:string,args:unknown[]=[]):Promise<T>{return Object.values((await db.query<Record<string,T>>(sql,args)).rows[0])[0];}
async function mutate(operation:string,payload:Record<string,unknown>,request=crypto.randomUUID()) {
  return scalar<Record<string,unknown>>('SELECT mutate_stock_atomic($1,$2,$3,$4,$5)',[org,owner,request,operation,JSON.stringify({product_id:product,variant_id:null,reason:'Test stock operation',...payload})]);
}
async function balance(location=warehouse){return Number(await scalar('SELECT coalesce(sum(quantity_on_hand),0) FROM inventory_balances WHERE organization_id=$1 AND product_id=$2 AND warehouse_id=$3',[org,product,location]));}
async function reject(run:()=>Promise<unknown>,pattern:RegExp){await db.exec('SAVEPOINT denied');try{await expect(run()).rejects.toThrow(pattern);}finally{await db.exec('ROLLBACK TO SAVEPOINT denied; RELEASE SAVEPOINT denied');}}
beforeAll(async()=>{
  db=await createTestDatabase();await db.exec("SELECT set_config('request.jwt.claim.role','service_role',false)");
  await db.query("INSERT INTO auth.users(id,email) VALUES($1,'stock-atomic@local.invalid')",[owner]);
  org=await scalar<string>("SELECT create_organization_with_owner($1,'Atomic stock','stock-atomic-local')",[owner]);
  await db.query('SELECT activate_initial_subscription($1,$2)',[org,owner]);
  warehouse=await scalar<string>('SELECT id FROM warehouses WHERE organization_id=$1 AND is_default',[org]);
  destination=await scalar<string>("INSERT INTO warehouses(organization_id,name,code) VALUES($1,'Destination','DEST') RETURNING id",[org]);
  product=await scalar<string>("INSERT INTO products(organization_id,name,sale_price,track_inventory) VALUES($1,'Tracked product',10,true) RETURNING id",[org]);
  await db.query('INSERT INTO inventory_balances(organization_id,warehouse_id,product_id,quantity_on_hand) VALUES($1,$2,$3,20)',[org,warehouse,product]);
},60000);
afterAll(async()=>{await db?.close();});beforeEach(async()=>{await db.exec('BEGIN');});afterEach(async()=>{await db.exec('ROLLBACK');});
it('moves both sides atomically, deduplicates replay and rejects a changed request',async()=>{
  const payload={source_warehouse_id:warehouse,destination_warehouse_id:destination,quantity:5};const request=crypto.randomUUID();
  await mutate('transfer',payload,request);await mutate('transfer',payload,request);
  expect(await balance()).toBe(15);expect(await balance(destination)).toBe(5);
  expect(await scalar('SELECT count(*) FROM inventory_movements WHERE organization_id=$1',[org])).toBe(2);
  await reject(()=>mutate('transfer',{...payload,quantity:6},request),/outros dados/);
});
it('rolls back the source and its movement if the destination write fails',async()=>{
  await db.exec(`CREATE FUNCTION qa_reject_destination() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.warehouse_id='${destination}'::uuid AND NEW.movement_type='transfer_in' THEN RAISE EXCEPTION 'Destination failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER qa_destination BEFORE INSERT ON inventory_movements FOR EACH ROW EXECUTE FUNCTION qa_reject_destination()`);
  await reject(()=>mutate('transfer',{source_warehouse_id:warehouse,destination_warehouse_id:destination,quantity:5}),/Destination failure/);
  expect(await balance()).toBe(20);expect(await balance(destination)).toBe(0);
  expect(await scalar('SELECT count(*) FROM stock_operation_requests WHERE organization_id=$1',[org])).toBe(0);
});
it('sets a physical count from the locked current balance rather than a stale client delta',async()=>{
  await mutate('entry',{warehouse_id:warehouse,quantity:3,movement_type:'manual_in'});
  const result=await mutate('count',{warehouse_id:warehouse,counted_quantity:18});
  expect(result.delta).toBe(-5);expect(await balance()).toBe(18);
  await db.query('UPDATE inventory_balances SET quantity_reserved=17 WHERE organization_id=$1 AND product_id=$2',[org,product]);
  await reject(()=>mutate('count',{warehouse_id:warehouse,counted_quantity:16}),/reservada/);
  await reject(()=>mutate('exit',{warehouse_id:warehouse,quantity:2,movement_type:'manual_out'}),/insuficiente/);
});
it('rejects foreign locations, invalid quantities and expired operating licenses',async()=>{
  await reject(()=>mutate('transfer',{source_warehouse_id:warehouse,destination_warehouse_id:crypto.randomUUID(),quantity:1}),/empresa/);
  for(const quantity of [-1,0,100000001,0.00001])await reject(()=>mutate('entry',{warehouse_id:warehouse,quantity,movement_type:'manual_in'}),/inválid/);
  await db.query("UPDATE subscriptions SET current_period_end=now()-interval '1 second' WHERE organization_id=$1",[org]);
  await reject(()=>mutate('entry',{warehouse_id:warehouse,quantity:1,movement_type:'manual_in'}),/Licença/);
  expect(await balance()).toBe(20);
});
