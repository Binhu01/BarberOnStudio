// @vitest-environment node
import { afterAll, beforeAll, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "../../../scripts/check-database.mjs";
let db: PGlite, org: string, program: string, card: string;
const owner="97000000-0000-4000-8000-000000000001";
async function scalar(sql: string,args: unknown[]=[]){return Object.values((await db.query<Record<string,unknown>>(sql,args)).rows[0]??{})[0];}
async function summary(){return (await db.query<Record<string,unknown>>("SELECT * FROM get_loyalty_summary($1)",[org])).rows[0];}
beforeAll(async()=>{
 db=await createTestDatabase();await db.exec("SELECT set_config('request.jwt.claim.role','service_role',false)");
 await db.query("INSERT INTO auth.users(id,email) VALUES($1,'summary-owner@example.invalid')",[owner]);
 org=await scalar("SELECT create_organization_with_owner($1,'Summary org','summary-org')",[owner]) as string;
 await db.query("SELECT activate_initial_subscription($1,$2)",[org,owner]);
 program=await scalar("INSERT INTO loyalty_programs(organization_id,name) VALUES($1,'Summary program') RETURNING id",[org]) as string;
},60000);
afterAll(async()=>{await db?.close();});
it("counts an active program without cards and returns zero-valued totals",async()=>{
 expect(await summary()).toEqual({total_programs:1,active_cards:0,total_points_issued:0,avg_points_per_card:"0",redemptions_this_month:0});
});
it("does not multiply cards or points by the number of earning/redemption transactions",async()=>{
 const customer=await scalar("INSERT INTO customers(organization_id,name) VALUES($1,'Summary customer') RETURNING id",[org]);
 card=await scalar("INSERT INTO loyalty_cards(organization_id,customer_profile_id,loyalty_program_id) VALUES($1,$2,$3) RETURNING id",[org,customer,program]) as string;
 await db.query("SELECT mutate_loyalty_points($1,$2,$3,gen_random_uuid(),'add',100)",[org,owner,card]);
 await db.query("SELECT mutate_loyalty_points($1,$2,$3,gen_random_uuid(),'redeem',40)",[org,owner,card]);
 const result=await summary();expect(result.active_cards).toBe(1);expect(Number(result.total_points_issued)).toBe(100);expect(Number(result.avg_points_per_card)).toBe(60);expect(result.redemptions_this_month).toBe(1);
 await db.query("SELECT mutate_loyalty_points($1,$2,$3,gen_random_uuid(),'redeem',10)",[org,owner,card]);
 const updated=await summary();expect(updated.active_cards).toBe(1);expect(Number(updated.total_points_issued)).toBe(100);expect(Number(updated.avg_points_per_card)).toBe(50);expect(updated.redemptions_this_month).toBe(2);
});
it("excludes an inactive program and its cards from the active-program summary",async()=>{
 await db.query("UPDATE loyalty_programs SET is_active=false WHERE id=$1",[program]);
 const result=await summary();expect(result.total_programs).toBe(0);expect(result.active_cards).toBe(0);expect(Number(result.total_points_issued)).toBe(0);expect(result.redemptions_this_month).toBe(0);
});
