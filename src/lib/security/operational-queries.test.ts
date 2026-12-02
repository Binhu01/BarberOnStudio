// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "../../../scripts/check-database.mjs";
let db: PGlite, org: string, account: string;
const owner = "94000000-0000-4000-8000-000000000001",
  employee = "94000000-0000-4000-8000-000000000002";
async function scalar<T = unknown>(sql: string, args: unknown[] = []): Promise<T> {
  return Object.values((await db.query<Record<string, T>>(sql, args)).rows[0])[0];
}
async function rejects(sql: string, args: unknown[], message: string) {
  await db.exec("SAVEPOINT expected_error");
  try {
    await expect(scalar(sql, args)).rejects.toThrow(message);
  } finally {
    await db.exec("ROLLBACK TO SAVEPOINT expected_error; RELEASE SAVEPOINT expected_error");
  }
}
beforeAll(async () => {
  db = await createTestDatabase();
  await db.exec("SELECT set_config('request.jwt.claim.role','service_role',false)");
  await db.query(
    "INSERT INTO auth.users(id,email) VALUES($1,'query-owner@example.invalid'),($2,'query-reader@example.invalid')",
    [owner, employee],
  );
  org = await scalar<string>(
    "SELECT create_organization_with_owner($1,'Queries','query-regressions')",
    [owner],
  );
  await db.query('SELECT activate_initial_subscription($1,$2)', [org, owner]);
  // This fixture exercises pagination beyond 1000 records, independently of commercial caps.
  await db.query("UPDATE plan_entitlements SET limit_value=5000 WHERE plan_version_id=(SELECT plan_version_id FROM subscriptions WHERE organization_id=$1) AND feature_key IN ('team.users','sales.orders','crm.customers')", [org]);
  await db.query(
    "INSERT INTO memberships(organization_id,user_id,role,status) VALUES($1,$2,'EMPLOYEE','active')",
    [org, employee],
  );
  account = await scalar<string>(
    "INSERT INTO financial_accounts(organization_id,name,account_type) VALUES($1,'Queries','cash') RETURNING id",
    [org],
  );
}, 60000);
afterAll(async () => {
  await db?.close();
});
beforeEach(async () => {
  await db.exec("BEGIN");
});
afterEach(async () => {
  await db.exec("ROLLBACK");
});

it("calculates all ledger rows beyond the Data API limit", async () => {
  await db.query(
    "INSERT INTO financial_transactions(organization_id,financial_account_id,transaction_type,amount,occurred_at) SELECT $1,$2,'opening_balance',1,'2020-01-01' FROM generate_series(1,1105)",
    [org, account],
  );
  expect(
    Number(await scalar("SELECT get_financial_account_balance($1,$2,$3)", [org, owner, account])),
  ).toBe(1105);
  const summary = await scalar<{ total_balance: number }>(
    "SELECT get_financial_dashboard_summary($1,$2)",
    [org, owner],
  );
  expect(summary.total_balance).toBe(1105);
});

it("prevents archiving even a one-cent balance through either the RPC or a direct edit", async () => {
  await db.query(
    "INSERT INTO financial_transactions(organization_id,financial_account_id,transaction_type,amount) VALUES($1,$2,'opening_balance',0.01)",
    [org, account],
  );
  await rejects(
    "SELECT archive_financial_account($1,$2,$3)",
    [org, owner, account],
    "saldo diferente",
  );
  await rejects(
    "UPDATE financial_accounts SET is_active=false WHERE id=$1",
    [account],
    "saldo diferente",
  );
  expect(await scalar("SELECT is_active FROM financial_accounts WHERE id=$1", [account])).toBe(
    true,
  );
});

it("rejects new ledger movements on an archived account", async () => {
  await scalar("SELECT archive_financial_account($1,$2,$3)", [org, owner, account]);
  await rejects(
    "INSERT INTO financial_transactions(organization_id,financial_account_id,transaction_type,amount) VALUES($1,$2,'income',1)",
    [org, account],
    "Conta inativa",
  );
  expect(
    Number(
      await scalar("SELECT count(*) FROM financial_transactions WHERE financial_account_id=$1", [
        account,
      ]),
    ),
  ).toBe(0);
});

it("rejects cancelled destinations and reversed payments while preserving balances", async () => {
  const target = await scalar(
    "INSERT INTO receivables(organization_id,description,original_amount,issue_date,due_date,status) VALUES($1,'Alocação',35,current_date,current_date,'cancelled') RETURNING id",
    [org],
  );
  const paid = await scalar(
    "SELECT register_payment($1,$2,'inbound','cash',50,0,now(),NULL,$3,NULL)",
    [org, account, owner],
  );
  await rejects("SELECT allocate_payment($1,$2,$3,NULL,10)", [org, paid, target], "cancelado");
  await db.query("UPDATE receivables SET status='open' WHERE id=$1", [target]);
  await scalar("SELECT allocate_payment($1,$2,$3,NULL,35)", [org, paid, target]);
  await rejects(
    "SELECT allocate_payment($1,$2,$3,NULL,20)",
    [org, paid, target],
    "saldo disponível",
  );
  await scalar("SELECT reverse_payment($1,$2,'Teste',$3)", [org, paid, owner]);
  await rejects("SELECT allocate_payment($1,$2,$3,NULL,1)", [org, paid, target], "estornado");
  expect(
    Number(await scalar("SELECT amount_received FROM receivables WHERE id=$1", [target])),
  ).toBe(0);
});
it("includes the last day of the month and excludes the next month", async () => {
  await db.query(
    "INSERT INTO financial_transactions(organization_id,financial_account_id,transaction_type,amount,occurred_at) VALUES($1,$2,'income',17,((date_trunc('month',now() AT TIME ZONE 'America/Sao_Paulo')+interval '1 month'-interval '12 hours') AT TIME ZONE 'America/Sao_Paulo')),($1,$2,'income',99,((date_trunc('month',now() AT TIME ZONE 'America/Sao_Paulo')+interval '1 month') AT TIME ZONE 'America/Sao_Paulo'))",
    [org, account],
  );
  const summary = await scalar<{ income_this_month: number }>(
    "SELECT get_financial_dashboard_summary($1,$2)",
    [org, owner],
  );
  expect(summary.income_this_month).toBe(17);
});
it("filters the whole team before pagination and returns the filtered total even on empty pages", async () => {
  for (let i = 0; i < 22; i++) {
    const user = crypto.randomUUID();
    await db.query("INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES($1,$2,$3)", [
      user,
      `query-${i}@example.invalid`,
      { full_name: i === 0 ? "Alvo, 100%" : "Outro " + i },
    ]);
    await db.query(
      "INSERT INTO memberships(organization_id,user_id,role,status,created_at) VALUES($1,$2,'EMPLOYEE','active',now()+$3*interval '1 minute')",
      [org, user, i],
    );
  }
  const result = await scalar<{ total: number; members: { full_name: string }[] }>(
    "SELECT search_team_members($1,$2,$3,NULL,NULL,NULL,1,20)",
    [org, owner, "Alvo, 100%"],
  );
  expect(result.total).toBe(1);
  expect(result.members).toHaveLength(1);
  expect(result.members[0].full_name).toBe("Alvo, 100%");
  const empty = await scalar<{ total: number; members: unknown[] }>(
    "SELECT search_team_members($1,$2,$3,NULL,NULL,NULL,99,20)",
    [org, owner, "Alvo, 100%"],
  );
  expect(empty).toEqual({ members: [], total: 1 });
});
it("returns professional fields from the one-to-one employee profile and filters by department", async () => {
  const department = await scalar(
    "INSERT INTO departments(organization_id,name) VALUES($1,'Departamento') RETURNING id",
    [org],
  );
  await db.query(
    "INSERT INTO employee_profiles(organization_id,membership_id,department_id,job_title) SELECT $2,id,$1,'Barbeiro' FROM memberships WHERE organization_id=$2 AND user_id=$3 ON CONFLICT(membership_id) DO UPDATE SET department_id=excluded.department_id,job_title=excluded.job_title",
    [department, org, employee],
  );
  const result = await scalar<{
    total: number;
    members: { job_title: string; department_name: string }[];
  }>("SELECT search_team_members($1,$2,NULL,NULL,NULL,$3,1,20)", [org, owner, department]);
  expect(result.total).toBe(1);
  expect(result.members[0]).toMatchObject({
    job_title: "Barbeiro",
    department_name: "Departamento",
  });
});
it("denies team and financial queries without the exact permission or for a foreign account", async () => {
  await rejects("SELECT search_team_members($1,$2)", [org, employee], "Permissão negada");
  await rejects(
    "SELECT get_financial_account_balance($1,$2,$3)",
    [org, employee, account],
    "Permissão negada",
  );
  await rejects(
    "SELECT get_financial_account_balance($1,$2,$3)",
    [org, owner, crypto.randomUUID()],
    "Conta não encontrada",
  );
});
for (const kind of ["receivable", "payable"] as const)
  it(`requires edit permission and cancels an unpaid ${kind} once, with audit`, async () => {
    const table = kind === "receivable" ? "receivables" : "payables";
    const id = await scalar(
      `INSERT INTO ${table}(organization_id,description,original_amount,issue_date,due_date${kind === "payable" ? ",counterparty_name" : ""}) VALUES($1,'Cancelamento',35,current_date,current_date${kind === "payable" ? ",'Fornecedor fictício'" : ""}) RETURNING id`,
      [org],
    );
    await rejects(
      "SELECT cancel_financial_document($1,$2,$3,$4)",
      [org, employee, id, kind],
      "Permissão negada",
    );
    await scalar("SELECT cancel_financial_document($1,$2,$3,$4)", [org, owner, id, kind]);
    await scalar("SELECT cancel_financial_document($1,$2,$3,$4)", [org, owner, id, kind]);
    expect(await scalar(`SELECT status FROM ${table} WHERE id=$1`, [id])).toBe("cancelled");
    expect(Number(await scalar("SELECT count(*) FROM audit_logs WHERE resource_id=$1", [id]))).toBe(
      1,
    );
    await db.query(
      `UPDATE ${table} SET status='open',${kind === "receivable" ? "amount_received" : "amount_paid"}=15 WHERE id=$1`,
      [id],
    );
    await rejects(
      "SELECT cancel_financial_document($1,$2,$3,$4)",
      [org, owner, id, kind],
      "Faça o estorno",
    );
    expect(await scalar(`SELECT status FROM ${table} WHERE id=$1`, [id])).toBe("open");
  });
it("does not grant authenticated callers direct access to service-only RPCs", async () => {
  for (const signature of [
    "search_team_members(uuid,uuid,text,text,text,uuid,integer,integer)",
    "get_financial_account_balance(uuid,uuid,uuid)",
    "get_financial_dashboard_summary(uuid,uuid)",
    "cancel_financial_document(uuid,uuid,uuid,text)",
    "save_custom_role_permissions(uuid,uuid,uuid,text,text,text[])",
    "set_member_permission_overrides(uuid,uuid,uuid,jsonb)",
  ])
    expect(
      await scalar("SELECT has_function_privilege('authenticated',$1,'EXECUTE')", [
        "public." + signature,
      ]),
    ).toBe(false);
});
it("preserves role permissions when validation or an insert fails", async () => {
  const role = await scalar(
    "SELECT save_custom_role_permissions($1,$2,NULL,'Custom',NULL,ARRAY['customers.view'])",
    [org, owner],
  );
  await rejects(
    "SELECT save_custom_role_permissions($1,$2,$3,NULL,NULL,ARRAY['unknown.permission'])",
    [org, owner, role],
    "Permissão inválida",
  );
  expect(
    Number(await scalar("SELECT count(*) FROM role_permissions WHERE role_id=$1", [role])),
  ).toBe(1);
  await db.exec(
    "CREATE FUNCTION reject_permission_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'insert failure'; END $$; CREATE TRIGGER reject_permission_test BEFORE INSERT ON role_permissions FOR EACH ROW EXECUTE FUNCTION reject_permission_test()",
  );
  await rejects(
    "SELECT save_custom_role_permissions($1,$2,$3,NULL,NULL,ARRAY['customers.edit'])",
    [org, owner, role],
    "insert failure",
  );
  expect(
    await scalar(
      "SELECT p.permission_key FROM role_permissions rp JOIN permissions p ON p.id=rp.permission_id WHERE rp.role_id=$1",
      [role],
    ),
  ).toBe("customers.view");
});
it("preserves overrides on invalid input, denies peers and higher roles, and supports clearing", async () => {
  const member = await scalar(
    "SELECT id FROM memberships WHERE organization_id=$1 AND user_id=$2",
    [org, employee],
  );
  await scalar("SELECT set_member_permission_overrides($1,$2,$3,$4)", [
    org,
    owner,
    member,
    JSON.stringify([{ permission_key: "customers.view", effect: "deny" }]),
  ]);
  for (const overrides of [
    [{ permission_key: "unknown", effect: "grant" }],
    [
      { permission_key: "customers.view", effect: "grant" },
      { permission_key: "customers.view", effect: "deny" },
    ],
  ])
    await rejects(
      "SELECT set_member_permission_overrides($1,$2,$3,$4)",
      [org, owner, member, JSON.stringify(overrides)],
      "Permissões inválidas",
    );
  expect(
    await scalar("SELECT effect FROM membership_permissions WHERE membership_id=$1", [member]),
  ).toBe("deny");
  await db.query(
    "INSERT INTO membership_permissions(organization_id,membership_id,permission_id,effect,created_by) SELECT $1,$2,id,'grant',$3 FROM permissions WHERE permission_key='roles.manage'",
    [org, member, owner],
  );
  await rejects(
    "SELECT set_member_permission_overrides($1,$2,$3,'[]')",
    [org, employee, member],
    "Sem autoridade",
  );
  const ownerMember = await scalar(
    "SELECT id FROM memberships WHERE organization_id=$1 AND user_id=$2",
    [org, owner],
  );
  await rejects(
    "SELECT set_member_permission_overrides($1,$2,$3,'[]')",
    [org, employee, ownerMember],
    "Sem autoridade",
  );
  await scalar("SELECT set_member_permission_overrides($1,$2,$3,'[]')", [org, owner, member]);
  expect(
    Number(
      await scalar("SELECT count(*) FROM membership_permissions WHERE membership_id=$1", [member]),
    ),
  ).toBe(0);
});
