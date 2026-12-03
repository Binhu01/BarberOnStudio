// @vitest-environment node
import {afterAll,afterEach,beforeAll,beforeEach,expect,it} from "vitest";
import type {PGlite} from "@electric-sql/pglite";
import {createTestDatabase} from "../../../scripts/check-database.mjs";
let db:PGlite,org:string,account:string,today:string;
const owner="7b000000-0000-4000-8000-000000000001";
async function scalar<T=unknown>(sql:string,args:unknown[]=[]):Promise<T>{return Object.values((await db.query<Record<string,T>>(sql,args)).rows[0])[0];}
async function report(from=today,to=today,previousFrom:string|null=null,previousTo:string|null=null){return scalar<Record<string,number>>("SELECT get_financial_report_kpis($1,$2,$3,$4,$5)",[org,from,to,previousFrom,previousTo]);}
async function reject(run:()=>Promise<unknown>,pattern:RegExp){await db.exec('SAVEPOINT denied');try{await expect(run()).rejects.toThrow(pattern);}finally{await db.exec('ROLLBACK TO SAVEPOINT denied; RELEASE SAVEPOINT denied');}}
beforeAll(async()=>{
  db=await createTestDatabase();
  await db.exec("SELECT set_config('request.jwt.claim.role','service_role',false)");
  await db.query("INSERT INTO auth.users(id,email) VALUES($1,'financial-report@local.invalid')",[owner]);
  org=await scalar<string>("SELECT create_organization_with_owner($1,'Financial reports','financial-report-local')",[owner]);
  await db.query('SELECT activate_initial_subscription($1,$2)',[org,owner]);
  account=await scalar<string>("INSERT INTO financial_accounts(organization_id,name,account_type) VALUES($1,'Report cash','cash') RETURNING id",[org]);
  today=await scalar<string>("SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date::text");
  await db.query("INSERT INTO financial_transactions(organization_id,financial_account_id,transaction_type,amount,occurred_at) VALUES($1,$2,'opening_balance',1000,'2019-01-01')",[org,account]);
},60000);
afterAll(async()=>{await db?.close();});beforeEach(async()=>{await db.exec('BEGIN');});afterEach(async()=>{await db.exec('ROLLBACK');});
it('includes fees and both directions of reversal, while opening balances stay out of period cash movements',async()=>{
  const payment=await scalar<string>("SELECT register_payment($1,$2,'inbound','cash',100,3,now(),'Report payment',$3,NULL)",[org,account,owner]);
  expect(await report()).toMatchObject({totalReceived:100,totalPaid:3,netCashflow:97,accountBalance:1097});
  await db.query("SELECT reverse_payment($1,$2,'Report reversal',$3)",[org,payment,owner]);
  expect(await report()).toMatchObject({totalReceived:103,totalPaid:103,netCashflow:0,accountBalance:1000});
  const monthly=await db.query<{total_income:string;total_expense:string;net_flow:string}>('SELECT * FROM get_report_monthly_cashflow($1,1)',[org]);
  expect(Number(monthly.rows[0].net_flow)).toBe(0);
  expect(Number(monthly.rows[0].total_income)).toBe(103);
});
it('excludes internal transfers from income and expense but reconciles account balances',async()=>{
  const destination=await scalar<string>("INSERT INTO financial_accounts(organization_id,name,account_type) VALUES($1,'Destination','cash') RETURNING id",[org]);
  await db.query("SELECT transfer_between_accounts($1,$2,$3,100,'Internal transfer',$4)",[org,account,destination,owner]);
  expect(await report()).toMatchObject({totalReceived:0,totalPaid:0,netCashflow:0,accountBalance:1000});
  const balances=await db.query<{balance:string}>('SELECT * FROM get_report_account_balances($1)',[org]);
  expect(balances.rows.reduce((sum,row)=>sum+Number(row.balance),0)).toBe(1000);
});
it('uses business-day boundaries and compares the specified previous period',async()=>{
  await db.query("INSERT INTO financial_transactions(organization_id,financial_account_id,transaction_type,amount,occurred_at) VALUES($1,$2,'income',30,'2026-12-01T02:59:59Z'),($1,$2,'income',60,'2026-12-01T03:00:00Z')",[org,account]);
  expect(await report('2026-12-01','2026-12-01','2026-11-01','2026-11-30')).toMatchObject({totalReceived:60,previousReceived:30,receivedChange:100});
});
it('sums every row beyond pagination and uses outstanding amounts without treating today as overdue',async()=>{
  await db.query("INSERT INTO financial_transactions(organization_id,financial_account_id,transaction_type,amount) SELECT $1,$2,'income',0.01 FROM generate_series(1,1105)",[org,account]);
  await db.query("INSERT INTO receivables(organization_id,description,original_amount,amount_received,issue_date,due_date,status) VALUES($1,'Partial',100,30,$2::date,$2::date,'partially_received'),($1,'Past',20,0,$2::date,$2::date-1,'open')",[org,today]);
  expect(await report()).toMatchObject({totalReceived:11.05,openReceivables:90,overdueReceivables:20});
});
it('revokes browser entry points and fails closed on invalid periods and unavailable licenses',async()=>{
  expect(await scalar("SELECT has_function_privilege('authenticated','public.get_financial_report_kpis(uuid,date,date,date,date)','EXECUTE')")).toBe(false);
  await reject(()=>report('2026-12-02','2026-12-01'),/Período/);
  await db.query("UPDATE subscriptions SET current_period_end=now()-interval '1 second' WHERE organization_id=$1",[org]);
  await reject(()=>report(),/plano vigente/);
});
