import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { localPostgres, sqlLiteral as q } from "../helpers/local-postgres";

test("serializa alocações, cancelamento, transferências e arquivamento no PostgreSQL local", async ({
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
  const slug = "qa-concurrency-" + Date.now();
  const org = await query(
    `SELECT create_organization_with_owner(${q(owner)},'Concorrência local',${q(slug)})`,
  );
  await query(`SELECT activate_initial_subscription(${q(org)},${q(owner)})`);
  const account = async (name: string, balance = 0) =>
    query(
      `SELECT create_financial_account_atomic(${q(org)},${q(owner)},${q(crypto.randomUUID())},${q(name)},'cash',NULL,NULL,${balance})`,
    );
  const receivable = async (amount: number) =>
    query(
      `INSERT INTO receivables(organization_id,description,original_amount,issue_date,due_date) VALUES(${q(org)},'Teste concorrente',${amount},current_date,current_date) RETURNING id`,
    );
  const payment = async (bank: string, amount: number) =>
    query(
      `SELECT register_payment(${q(org)},${q(bank)},'inbound','cash',${amount},0,now(),NULL,${q(owner)},NULL)`,
    );
  const allocate = (paid: string, target: string, amount: number) =>
    `SELECT allocate_payment(${q(org)},${q(paid)},${q(target)},NULL,${amount})`;
  async function race(first: string, second: string) {
    const outcomes = await Promise.allSettled([
      query(`BEGIN; ${first}; SELECT pg_sleep(0.25); COMMIT;`),
      query(second),
    ]);
    expect(outcomes.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.filter((result) => result.status === "rejected")).toHaveLength(1);
  }
  try {
    const bank = await account("Alocações");
    await test.step("duas alocações não gastam o mesmo saldo do pagamento", async () => {
      const paid = await payment(bank, 50),
        one = await receivable(50),
        two = await receivable(50);
      await race(allocate(paid, one, 30), allocate(paid, two, 30));
      expect(
        Number(
          await query(
            `SELECT sum(allocated_amount) FROM payment_allocations WHERE payment_id=${q(paid)}`,
          ),
        ),
      ).toBe(30);
    });
    await test.step("pagamentos diferentes não excedem o saldo do mesmo recebível", async () => {
      const target = await receivable(50),
        one = await payment(bank, 50),
        two = await payment(bank, 50);
      await race(allocate(one, target, 40), allocate(two, target, 40));
      expect(
        Number(await query(`SELECT amount_received FROM receivables WHERE id=${q(target)}`)),
      ).toBe(40);
    });
    await test.step("cancelamento e alocação produzem um único resultado válido", async () => {
      const target = await receivable(35),
        paid = await payment(bank, 35);
      await race(
        `SELECT cancel_financial_document(${q(org)},${q(owner)},${q(target)},'receivable')`,
        allocate(paid, target, 35),
      );
      const row = JSON.parse(
        await query(
          `SELECT json_build_object('status',status,'amount',amount_received) FROM receivables WHERE id=${q(target)}`,
        ),
      );
      expect([
        { status: "cancelled", amount: 0 },
        { status: "received", amount: 35 },
      ]).toContainEqual(row);
    });
    await test.step("duas transferências não deixam a origem negativa", async () => {
      const source = await account("Origem", 100),
        one = await account("Destino 1"),
        two = await account("Destino 2");
      const transfer = (target: string) =>
        `SELECT transfer_between_accounts(${q(org)},${q(source)},${q(target)},80,NULL,${q(owner)})`;
      await race(transfer(one), transfer(two));
      expect(
        Number(
          await query(
            `SELECT sum(amount) FROM financial_transactions WHERE financial_account_id=${q(source)}`,
          ),
        ),
      ).toBe(20);
    });
    await test.step("uma conta não termina arquivada com lançamento concorrente", async () => {
      const target = await account("Arquivamento");
      await race(
        `SELECT archive_financial_account(${q(org)},${q(owner)},${q(target)})`,
        `SELECT register_payment(${q(org)},${q(target)},'inbound','cash',1,0,now(),NULL,${q(owner)},NULL)`,
      );
      const row = JSON.parse(
        await query(
          `SELECT json_build_object('active',a.is_active,'balance',coalesce(sum(t.amount),0)) FROM financial_accounts a LEFT JOIN financial_transactions t ON t.financial_account_id=a.id WHERE a.id=${q(target)} GROUP BY a.id`,
        ),
      );
      expect([
        { active: false, balance: 0 },
        { active: true, balance: 1 },
      ]).toContainEqual(row);
    });
  } finally {
    await query(
      `DELETE FROM organizations WHERE id=${q(org)} AND slug=${q(slug)} AND created_by=${q(owner)}`,
    );
  }
});
