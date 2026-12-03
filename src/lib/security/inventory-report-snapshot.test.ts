// @vitest-environment node
import {afterAll,afterEach,beforeAll,beforeEach,expect,it} from "vitest";
import type {PGlite} from "@electric-sql/pglite";
import {createTestDatabase} from "../../../scripts/check-database.mjs";
let db:PGlite,org:string,warehouse:string;
const owner="7c000000-0000-4000-8000-000000000001";
type Snapshot={kpis:{totalProducts:number;lowStockProducts:number;outOfStockProducts:number;totalInventoryValue:number};alerts:Array<{productId:string;quantityAvailable:number}>};
async function scalar<T=unknown>(sql:string,args:unknown[]=[]):Promise<T>{return Object.values((await db.query<Record<string,T>>(sql,args)).rows[0])[0];}
async function report(){return scalar<Snapshot>('SELECT get_inventory_report_snapshot($1)',[org]);}
async function product(name:string,min=5){return scalar<string>("INSERT INTO products(organization_id,name,sale_price,cost_price,track_inventory,minimum_stock) VALUES($1,$2,20,10,true,$3) RETURNING id",[org,name,min]);}
async function balance(id:string,quantity:number,reserved=0,location=warehouse){await db.query('INSERT INTO inventory_balances(organization_id,product_id,warehouse_id,quantity_on_hand,quantity_reserved) VALUES($1,$2,$3,$4,$5)',[org,id,location,quantity,reserved]);}
beforeAll(async()=>{
  db=await createTestDatabase();await db.exec("SELECT set_config('request.jwt.claim.role','service_role',false)");
  await db.query("INSERT INTO auth.users(id,email) VALUES($1,'inventory-report@local.invalid')",[owner]);
  org=await scalar<string>("SELECT create_organization_with_owner($1,'Inventory reports','inventory-report-local')",[owner]);
  await db.query('SELECT activate_initial_subscription($1,$2)',[org,owner]);
  warehouse=await scalar<string>('SELECT id FROM warehouses WHERE organization_id=$1 AND is_default',[org]);
  await db.query("UPDATE plan_entitlements SET limit_value=5000 WHERE plan_version_id=(SELECT plan_version_id FROM subscriptions WHERE organization_id=$1) AND feature_key='inventory.products'",[org]);
},60000);
afterAll(async()=>{await db?.close();});beforeEach(async()=>{await db.exec('BEGIN');});afterEach(async()=>{await db.exec('ROLLBACK');});
it('counts products once across warehouses and includes tracked products without balance rows',async()=>{
  const first=await product('Across warehouses');
  const second=await scalar<string>("INSERT INTO warehouses(organization_id,name,code) VALUES($1,'Second warehouse','SECOND') RETURNING id",[org]);
  await balance(first,3);await balance(first,3,0,second);
  const empty=await product('No balance');
  const reserved=await product('Reserved');await balance(reserved,6,4);
  const snapshot=await report();
  expect(snapshot.kpis).toMatchObject({totalProducts:3,lowStockProducts:1,outOfStockProducts:1,totalInventoryValue:120});
  expect(snapshot.alerts.map(alert=>alert.productId)).toEqual(expect.arrayContaining([empty,reserved]));
  expect(snapshot.alerts.map(alert=>alert.productId)).not.toContain(first);
});
it('finds alerts after more than a thousand healthy records rather than inspecting the first 20 balances',async()=>{
  await db.query("INSERT INTO products(organization_id,name,sale_price,cost_price,track_inventory,minimum_stock) SELECT $1,'Healthy '||n,20,10,true,2 FROM generate_series(1,1105) n",[org]);
  await db.query("INSERT INTO inventory_balances(organization_id,product_id,warehouse_id,quantity_on_hand) SELECT $1,id,$2,50 FROM products WHERE organization_id=$1",[org,warehouse]);
  const low=await product('Low stock at end',3);await balance(low,1);
  const snapshot=await report();
  expect(snapshot.kpis).toMatchObject({totalProducts:1106,lowStockProducts:1,outOfStockProducts:0});
  expect(snapshot.alerts[0].productId).toBe(low);
});
it('does not turn an archived product into an active stock alert and revokes direct browser access',async()=>{
  const archived=await product('Archived');
  await db.query('UPDATE products SET archived_at=now() WHERE id=$1',[archived]);
  expect((await report()).kpis.totalProducts).toBe(0);
  expect((await report()).alerts).toEqual([]);
  expect(await scalar("SELECT has_function_privilege('authenticated','public.get_inventory_report_snapshot(uuid)','EXECUTE')")).toBe(false);
});
