// @vitest-environment node
import {afterAll,afterEach,beforeAll,beforeEach,expect,it} from "vitest";
import type {PGlite} from "@electric-sql/pglite";
import {createTestDatabase} from "../../../scripts/check-database.mjs";
let db:PGlite,org:string,account:string,receivable:string,payable:string;
const owner="7e000000-0000-4000-8000-000000000001";
async function scalar<T=unknown>(sql:string,args:unknown[]=[]):Promise<T>{return Object.values((await db.query<Record<string,T>>(sql,args)).rows[0])[0];}
async function settle(operation='receive_document',amount=100,fee=3,request=crypto.randomUUID()){
  return scalar<string>('SELECT execute_financial_operation($1,$2,$3,$4,$5)',[org,owner,request,operation,JSON.stringify({document_id:operation==='receive_document'?receivable:payable,account_id:account,amount,fee_amount:fee,paid_at:'2026-01-01T12:00:00Z',payment_method:'cash',description:'Atomic settlement'})]);
}
async function reject(run:()=>Promise<unknown>,pattern:RegExp){await db.exec('SAVEPOINT denied');try{await expect(run()).rejects.toThrow(pattern);}finally{await db.exec('ROLLBACK TO SAVEPOINT denied; RELEASE SAVEPOINT denied');}}
beforeAll(async()=>{
  db=await createTestDatabase();await db.exec("SELECT set_config('request.jwt.claim.role','service_role',false)");
  await db.query("INSERT INTO auth.users(id,email) VALUES($1,'settlement@local.invalid')",[owner]);
  org=await scalar<string>("SELECT create_organization_with_owner($1,'Document settlement','settlement-local')",[owner]);await db.query('SELECT activate_initial_subscription($1,$2)',[org,owner]);
  account=await scalar<string>("INSERT INTO financial_accounts(organization_id,name,account_type) VALUES($1,'Settlement account','cash') RETURNING id",[org]);
  receivable=await scalar<string>("INSERT INTO receivables(organization_id,description,original_amount,issue_date,due_date) VALUES($1,'Due receipt',100,current_date,current_date) RETURNING id",[org]);
  payable=await scalar<string>("INSERT INTO payables(organization_id,description,counterparty_name,original_amount,issue_date,due_date) VALUES($1,'Due supplier','Local supplier',100,current_date,current_date) RETURNING id",[org]);
},60000);
afterAll(async()=>{await db?.close();});beforeEach(async()=>{await db.exec('BEGIN');});afterEach(async()=>{await db.exec('ROLLBACK');});
it('registers payment and allocation once, retaining a correct fee-adjusted balance',async()=>{
  const request=crypto.randomUUID(),payment=await settle('receive_document',100,3,request);
  expect(await settle('receive_document',100,3,request)).toBe(payment);
  expect(await scalar('SELECT amount_received FROM receivables WHERE id=$1',[receivable])).toBe('100.00');
  expect(Number(await scalar('SELECT sum(amount) FROM financial_transactions WHERE organization_id=$1',[org]))).toBe(97);
  expect(await scalar('SELECT count(*) FROM financial_payments WHERE organization_id=$1',[org])).toBe(1);
  await reject(()=>settle('receive_document',99,3,request),/outros dados/);
});
it('adds outgoing fees to the debit without allocating the fee to the supplier invoice',async()=>{
  const payment=await settle('pay_document',100,3);
  expect(Number(await scalar('SELECT amount_paid FROM payables WHERE id=$1',[payable]))).toBe(100);
  expect(Number(await scalar('SELECT sum(amount) FROM financial_transactions WHERE organization_id=$1',[org]))).toBe(-103);
  expect(Number(await scalar('SELECT net_amount FROM financial_payments WHERE id=$1',[payment]))).toBe(100);
  const other=await scalar<string>("INSERT INTO payables(organization_id,description,counterparty_name,original_amount,issue_date,due_date) VALUES($1,'Other supplier','Other supplier',3,current_date,current_date) RETURNING id",[org]);
  await reject(()=>db.query('SELECT allocate_payment($1,$2,NULL,$3,3)',[org,payment,other]),/saldo disponível/);
  await db.query("SELECT reverse_payment($1,$2,'Reversal test',$3)",[org,payment,owner]);
  expect(Number(await scalar('SELECT sum(amount) FROM financial_transactions WHERE organization_id=$1',[org]))).toBe(0);
  expect(Number(await scalar('SELECT amount_paid FROM payables WHERE id=$1',[payable]))).toBe(0);
});
it('rolls back payment, ledger and request receipt if updating the target fails',async()=>{
  await db.exec("CREATE FUNCTION qa_fail_settlement() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Settlement failure'; END $$; CREATE TRIGGER qa_settlement BEFORE UPDATE ON receivables FOR EACH ROW EXECUTE FUNCTION qa_fail_settlement()");
  await reject(()=>settle(),/Settlement failure/);
  expect(await scalar('SELECT count(*) FROM financial_payments WHERE organization_id=$1',[org])).toBe(0);
  expect(await scalar('SELECT count(*) FROM financial_transactions WHERE organization_id=$1',[org])).toBe(0);
  expect(await scalar('SELECT count(*) FROM financial_operation_requests WHERE organization_id=$1',[org])).toBe(0);
});
it('rejects overpayment and expired licenses before recording money',async()=>{
  await reject(()=>settle('receive_document',101,0),/saldo pendente/);
  await db.query("UPDATE subscriptions SET current_period_end=now()-interval '1 second' WHERE organization_id=$1",[org]);
  await reject(()=>settle(),/Licença/);
  expect(await scalar('SELECT count(*) FROM financial_payments WHERE organization_id=$1',[org])).toBe(0);
});
