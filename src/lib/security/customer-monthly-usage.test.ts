// @vitest-environment node
import { expect, it } from "vitest";
import { createTestDatabase } from "../../../scripts/check-database.mjs";

it("restricts and audits adjustments, and rejects an outdated adjustment revision", async () => {
  const db = await createTestDatabase();
  const owner = "28000000-0000-4000-8000-000000000001";
  async function scalar(statement: string, args: unknown[] = []) {
    const { rows } = await db.query<{ value: string }>(statement, args);
    return rows[0].value;
  }

  try {
    await db.query("SELECT set_config('request.jwt.claim.role','service_role',false)");
    await db.query("INSERT INTO auth.users(id,email) VALUES($1,'usage@local.invalid')", [owner]);
    const org = await scalar("SELECT create_organization_with_owner($1,'Uso QA','uso-qa') AS value", [owner]);
    const foreign = await scalar("SELECT create_organization_with_owner($1,'Uso externo QA','uso-externo-qa') AS value", [owner]);
    for (const id of [org, foreign]) await db.query("SELECT activate_initial_subscription($1,$2)", [id, owner]);
    const customer = await scalar("INSERT INTO customers(organization_id,name) VALUES($1,'Cliente QA') RETURNING id AS value", [org]);
    const foreignCustomer = await scalar("INSERT INTO customers(organization_id,name) VALUES($1,'Cliente externo QA') RETURNING id AS value", [foreign]);
    const month = await scalar("SELECT date_trunc('month', now() AT TIME ZONE 'America/Sao_Paulo')::date::text AS value");
    const apply = "SELECT set_customer_monthly_service_adjustment($1,$2,$3,$4,$5,$6,$7)";
    expect(await scalar("SELECT has_function_privilege('authenticated','public.set_customer_monthly_service_adjustment(uuid,uuid,uuid,date,uuid,numeric,numeric)','EXECUTE')::text AS value")).toBe("false");
    expect(await scalar("SELECT has_table_privilege('service_role','public.customer_monthly_service_adjustments','UPDATE')::text AS value")).toBe("false");
    await expect(db.query(apply, [org, owner, foreignCustomer, month, null, 2, 1])).rejects.toThrow("Cliente indisponível");
    await expect(db.query(apply, [org, owner, customer, "2000-01-01", null, 2, 1])).rejects.toThrow("Mês ou quantidade");
    await db.query(apply, [org, owner, customer, month, null, 2, 1]);
    const revision = await scalar("SELECT revision AS value FROM customer_monthly_service_adjustments WHERE customer_id=$1", [customer]);
    await db.query(apply, [org, owner, customer, month, revision, -1, 3]);
    await expect(db.query(apply, [org, owner, customer, month, revision, 9, 9])).rejects.toThrow("O uso do mês mudou");
    expect(await scalar("SELECT concat(haircut_delta::int,':',beard_delta::int) AS value FROM customer_monthly_service_adjustments WHERE customer_id=$1", [customer])).toBe("-1:3");
    expect(await scalar("SELECT count(*)::text AS value FROM audit_logs WHERE action='customer_service_usage_adjusted' AND resource_id=$1", [customer])).toBe("2");
  } finally {
    await db.close();
  }
});
