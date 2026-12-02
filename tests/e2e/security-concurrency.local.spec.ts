import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { localPostgres, sqlLiteral as q } from "../helpers/local-postgres";

test("serializa limite de clientes, resgate de pontos e quota de IA no PostgreSQL local", async ({
  baseURL,
}) => {
  test.skip(
    process.env.BARBER_LOCAL_E2E !== "1" || process.platform !== "win32",
    "Exige Docker/Supabase local no Windows.",
  );
  test.setTimeout(120000);
  const url = new URL(baseURL!);
  expect(url.protocol).toBe("http:");
  expect(["127.0.0.1", "localhost"]).toContain(url.hostname);
  expect(url.port).toBe("3000");

  const query = localPostgres();
  const [login] = JSON.parse(
    readFileSync(".test-artifacts/local-stack/credentials.json", "utf8"),
  ) as { email: string }[];
  expect(login.email).toMatch(/@barberon\.local\.test$/);
  const owner = await query(`SELECT id FROM auth.users WHERE email=${q(login.email)}`);
  expect(owner).toMatch(/^[0-9a-f-]{36}$/);

  const slug = "qa-security-concurrency-" + randomUUID();
  const plan = randomUUID();
  const version = randomUUID();
  let org = "";

  // Each query starts a separate psql connection. Holding the first transaction
  // open after its mutation makes the second connection compete for its locks.
  const race = (first: string, second: string) => Promise.allSettled([
    query(`BEGIN; ${first}; SELECT pg_sleep(0.25); COMMIT;`),
    query(second),
  ]);
  function expectOneRejected(outcomes: PromiseSettledResult<string>[], message: string) {
    expect(outcomes.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const rejected = outcomes.filter((result) => result.status === "rejected");
    expect(rejected).toHaveLength(1);
    if (rejected[0]?.status === "rejected") expect(String(rejected[0].reason)).toContain(message);
  }

  try {
    org = await query(
      `SELECT create_organization_with_owner(${q(owner)},'Segurança concorrente local',${q(slug)})`,
    );
    expect(org).toMatch(/^[0-9a-f-]{36}$/);
    const source = await query(`
      SELECT v.id FROM subscription_plan_versions v
      JOIN subscription_plans p ON p.id=v.plan_id
      WHERE p.organization_id IS NULL AND p.slug='pro' AND p.is_active
        AND v.published_at IS NOT NULL AND v.valid_until IS NULL
      ORDER BY v.version DESC LIMIT 1
    `);
    expect(source).toMatch(/^[0-9a-f-]{36}$/);

    // Clone a global plan only for this temporary tenant. Shared seed plans and
    // their entitlements are never changed by this test.
    await query(`
      BEGIN;
      INSERT INTO subscription_plans(id,organization_id,slug,name)
        VALUES(${q(plan)},NULL,${q(slug)},'CUSTOM — concorrência local');
      INSERT INTO subscription_plan_versions(id,plan_id,version,monthly_price,annual_price,currency,trial_days,grace_period_days,published_at)
        SELECT ${q(version)},${q(plan)},1,monthly_price,annual_price,currency,trial_days,grace_period_days,now()
        FROM subscription_plan_versions WHERE id=${q(source)};
      INSERT INTO plan_entitlements(plan_version_id,feature_key,is_enabled,limit_value,limit_unit,configuration)
        SELECT ${q(version)},feature_key,is_enabled,limit_value,limit_unit,configuration
        FROM plan_entitlements WHERE plan_version_id=${q(source)};
      UPDATE plan_entitlements SET is_enabled=true,limit_value=1
        WHERE plan_version_id=${q(version)} AND feature_key IN ('crm.customers','ai.assistant');
      INSERT INTO subscriptions(organization_id,plan_version_id,status,current_period_start,current_period_end)
        VALUES(${q(org)},${q(version)},'active',now()-interval '1 day',now()+interval '1 month');
      COMMIT;
    `);
    expect(await query(`SELECT check_entitlement(${q(org)},'crm.customers')`)).toBe("t");
    expect(await query(`SELECT get_entitlement_limit(${q(org)},'crm.customers')`)).toBe("1");

    await test.step("duas sessões não ultrapassam o único cliente permitido", async () => {
      const insert = (name: string) =>
        `INSERT INTO customers(organization_id,name) VALUES(${q(org)},${q(name)}) RETURNING id`;
      const outcomes = await race(insert("Cliente concorrente A"), insert("Cliente concorrente B"));
      expectOneRejected(outcomes, "Limite do plano atingido");
      expect(await query(`SELECT count(*) FROM customers WHERE organization_id=${q(org)}`)).toBe("1");
    });

    await test.step("dois resgates não gastam os mesmos cem pontos", async () => {
      const customer = await query(`SELECT id FROM customers WHERE organization_id=${q(org)}`);
      expect(customer).toMatch(/^[0-9a-f-]{36}$/);
      const program = await query(`
        INSERT INTO loyalty_programs(organization_id,name)
        VALUES(${q(org)},'Fidelidade concorrente local') RETURNING id
      `);
      const card = await query(`
        INSERT INTO loyalty_cards(organization_id,customer_profile_id,loyalty_program_id,current_points,lifetime_points)
        VALUES(${q(org)},${q(customer)},${q(program)},100,100) RETURNING id
      `);
      const redeem = () =>
        `SELECT mutate_loyalty_points(${q(org)},${q(owner)},${q(card)},${q(randomUUID())},'redeem',100,'Resgate concorrente','manual',NULL)`;
      expectOneRejected(await race(redeem(), redeem()), "Saldo insuficiente");
      expect(await query(`SELECT current_points FROM loyalty_cards WHERE id=${q(card)}`)).toBe("0");
      expect(await query(`
        SELECT count(*) FROM loyalty_transactions
        WHERE organization_id=${q(org)} AND loyalty_card_id=${q(card)} AND transaction_type='redeem'
      `)).toBe("1");
    });

    await test.step("duas reservas de IA respeitam o limite diário de uma chamada", async () => {
      await query(`
        INSERT INTO ai_settings(organization_id,is_enabled,daily_limit,usage_limit_monthly,updated_by)
          VALUES(${q(org)},true,1,100,${q(owner)})
        ON CONFLICT(organization_id) DO UPDATE
          SET is_enabled=true,daily_limit=1,usage_limit_monthly=100,updated_by=excluded.updated_by
      `);
      const reserve = () =>
        `SELECT consume_ai_quota(${q(org)},${q(owner)},${q(randomUUID())})`;
      const outcomes = await race(reserve(), reserve());
      expect(outcomes.every((result) => result.status === "fulfilled")).toBe(true);
      const values = outcomes.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
      expect(values.sort()).toEqual(["f", "t"]);
      expect(await query(`
        SELECT count(*) FROM ai_request_reservations WHERE organization_id=${q(org)}
      `)).toBe("1");
    });
  } finally {
    await query(`
      BEGIN;
      ${org ? `DELETE FROM organizations WHERE id=${q(org)} AND slug=${q(slug)} AND created_by=${q(owner)};` : ""}
      DELETE FROM subscription_plans WHERE id=${q(plan)} AND slug=${q(slug)} AND organization_id IS NULL;
      COMMIT;
    `);
  }
});
