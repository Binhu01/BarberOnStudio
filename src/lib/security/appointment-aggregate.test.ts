// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "../../../scripts/check-database.mjs";
let db: PGlite, org: string;
const owner = "78000000-0000-4000-8000-000000000001";
const outsider = "78000000-0000-4000-8000-000000000002";
async function scalar<T>(sql: string, args: unknown[] = []): Promise<T> {
  return Object.values((await db.query<Record<string,T>>(sql,args)).rows[0])[0];
}
async function stats(at = "2026-12-02T15:00:00Z") {
  return scalar<Record<string,number>>("SELECT get_appointment_stats($1,$2)",[org,at]);
}
async function event(start: string, status = "scheduled", completed: string | null = null, cancelled: string | null = null, price = 35) {
  await db.query("INSERT INTO calendar_events(organization_id,title,start_at,end_at,status,completed_at,cancelled_at,total_price,created_by) VALUES($1,'Aggregate',$2::timestamptz,$2::timestamptz+interval '30 minutes',$3,$4,$5,$6,$7)",[org,start,status,completed,cancelled,price,owner]);
}
beforeAll(async () => {
  db = await createTestDatabase();
  await db.exec("SELECT set_config('request.jwt.claim.role','service_role',false)");
  await db.query("INSERT INTO auth.users(id,email) VALUES($1,'aggregate@local.invalid'),($2,'outsider@local.invalid')",[owner,outsider]);
  org = await scalar<string>("SELECT create_organization_with_owner($1,'Aggregate','aggregate-local')",[owner]);
  await db.query("SELECT activate_initial_subscription($1,$2)",[org,owner]);
  await db.query("INSERT INTO barbershop_settings(organization_id,shop_name,default_timezone) VALUES($1,'Aggregate','America/Sao_Paulo')",[org]);
},60000);
afterAll(async () => { await db?.close(); });
beforeEach(async () => { await db.exec("BEGIN"); });
afterEach(async () => { await db.exec("ROLLBACK"); });

it("counts local day boundaries and Sunday-based weeks without counting cancelled appointments",async () => {
  await event("2026-12-02T02:59:59Z");
  await event("2026-12-02T03:00:00Z");
  await event("2026-12-03T02:59:59Z","no_show");
  await event("2026-12-03T03:00:00Z");
  await event("2026-11-29T02:59:59Z");
  await event("2026-12-02T15:00:00Z","cancelled",null,"2026-12-02T15:00:00Z");
  expect(await stats()).toMatchObject({ today:2,this_week:4,pending:1,cancelled_this_month:1,no_show_this_month:1 });
});
it("counts completion and cancellation by their own timestamps, including appointments booked in older months",async () => {
  await event("2026-11-01T15:00:00Z","completed","2026-12-01T03:00:00Z",null,10.25);
  await event("2026-11-02T15:00:00Z","completed","2026-12-01T02:59:59Z",null,999);
  await event("2026-11-03T15:00:00Z","cancelled",null,"2027-01-01T02:59:59Z");
  await event("2026-11-04T15:00:00Z","cancelled",null,"2027-01-01T03:00:00Z");
  await event("2027-03-01T15:00:00Z","confirmed");
  expect(await stats()).toMatchObject({ completed_this_month:1,revenue_this_month:10.25,cancelled_this_month:1,pending:1 });
});
it("handles the 25-hour DST day using calendar boundaries rather than adding 24 hours",async () => {
  await db.query("UPDATE barbershop_settings SET default_timezone='America/New_York' WHERE organization_id=$1",[org]);
  await event("2026-11-01T03:59:59Z");
  await event("2026-11-01T04:00:00Z");
  await event("2026-11-02T04:59:59Z");
  await event("2026-11-02T05:00:00Z");
  expect((await stats("2026-11-01T18:00:00Z")).today).toBe(2);
});
it("sums more than 1000 records exactly without a Data API page limit",async () => {
  await db.query("INSERT INTO calendar_events(organization_id,title,start_at,end_at,status,completed_at,total_price,created_by) SELECT $1,'Bulk','2026-11-01T15:00:00Z','2026-11-01T15:30:00Z','completed','2026-12-02T15:00:00Z',0.01,$2 FROM generate_series(1,1105)",[org,owner]);
  expect(await stats()).toMatchObject({ completed_this_month:1105,revenue_this_month:11.05 });
});
it("does not expose another organization's appointments",async () => {
  const foreign = await scalar<string>("SELECT create_organization_with_owner($1,'Foreign','foreign-aggregate')",[outsider]);
  await db.query("SELECT activate_initial_subscription($1,$2)",[foreign,outsider]);
  await db.query("INSERT INTO calendar_events(organization_id,title,start_at,end_at,total_price,created_by) VALUES($1,'Private','2026-12-02T15:00:00Z','2026-12-02T15:30:00Z',9000,$2)",[foreign,outsider]);
  expect(await stats()).toMatchObject({ today:0,revenue_this_month:0 });
});
it("revokes direct browser execution and checks tenant permission even inside the definer function",async () => {
  for (const role of ['anon','authenticated']) expect(await scalar("SELECT has_function_privilege($1,'public.get_appointment_stats(uuid,timestamptz)','EXECUTE')",[role])).toBe(false);
  await db.query("SELECT set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.sub',$1,true)",[outsider]);
  await expect(stats()).rejects.toThrow(/negad|Permiss/i);
});
