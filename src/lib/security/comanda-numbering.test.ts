// @vitest-environment node
import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import { createTestDatabase } from "../../../scripts/check-database.mjs";
import { formatComandaNumber } from "@/lib/comanda-number";

const migration = "202612180001_sequential_comanda_numbers.sql";
const owner = "88000000-0000-4000-8000-000000000001";
const firstOrg = "88000000-0000-4000-8000-000000000002";
const secondOrg = "88000000-0000-4000-8000-000000000003";

it("numbers existing comandas and new ones independently for each barbershop", async () => {
  const db = await createTestDatabase({ stopBefore: migration });
  try {
    await db.query("SELECT set_config('request.jwt.claim.role','service_role',false)");
    await db.query("INSERT INTO auth.users(id,email) VALUES($1,'numbering@local.invalid')", [owner]);
    for (const [id, slug] of [[firstOrg, "numbering-first"], [secondOrg, "numbering-second"]]) {
      await db.query("INSERT INTO organizations(id,name,slug,created_by) VALUES($1,$2,$2,$3)", [id, slug, owner]);
      await db.query("INSERT INTO memberships(organization_id,user_id,role,status) VALUES($1,$2,'OWNER','active')", [id, owner]);
      await db.query("SELECT activate_initial_subscription($1,$2)", [id, owner]);
    }
    await db.query(
      `INSERT INTO orders(organization_id,created_by,document_number,status,created_at,updated_at)
       SELECT org_id, $3, reference, status,
         date_trunc('month',now()) + created_age, timestamp '2026-12-01' + updated_age
       FROM (VALUES ($1::uuid,'COM-newer','open',interval '3 seconds',interval '12 seconds'),
                    ($1::uuid,'PED-2026-000001','draft',interval '2 seconds',interval '9 seconds'),
                    ($1::uuid,'COM-older','cancelled',interval '1 second',interval '11 seconds'),
                    ($2::uuid,'COM-another-shop','open',interval '2 seconds',interval '9 seconds'))
         AS seed(org_id,reference,status,created_age,updated_age)`,
      [firstOrg, secondOrg, owner],
    );
    await db.exec(await readFile(`supabase/migrations/${migration}`, "utf8"));

    const { rows } = await db.query<{ document_number: string; number: string | null; revised: string }>(
      "SELECT document_number, comanda_number::text AS number, to_char(updated_at,'SS') AS revised FROM orders ORDER BY document_number",
    );
    expect(rows).toEqual([
      { document_number: "COM-another-shop", number: "1", revised: "09" },
      { document_number: "COM-newer", number: "2", revised: "12" },
      { document_number: "COM-older", number: "1", revised: "11" },
      { document_number: "PED-2026-000001", number: null, revised: "09" },
    ]);

    async function addComanda(org: string, reference: string) {
      const result = await db.query<{ number: string }>(
        "INSERT INTO orders(organization_id,created_by,document_number,status) VALUES($1,$2,$3,'open') RETURNING comanda_number::text AS number",
        [org, owner, reference],
      );
      return result.rows[0].number;
    }

    await expect(db.query("UPDATE orders SET comanda_number=9 WHERE document_number='COM-newer'")).rejects.toThrow("atribuído pelo sistema");
    await expect(db.query("INSERT INTO orders(organization_id,created_by,document_number,status,comanda_number) VALUES($1,$2,'COM-manual','open',9)", [firstOrg, owner])).rejects.toThrow("atribuído pelo sistema");
    await db.query("DELETE FROM orders WHERE document_number='COM-newer'");
    expect(await addComanda(firstOrg, "COM-next")).toBe("3");
    expect(await addComanda(secondOrg, "COM-second-shop-next")).toBe("2");

    const { rows: privileges } = await db.query<{ can_update: boolean }>(
      "SELECT has_table_privilege('authenticated', 'barberon_internal.comanda_counters', 'UPDATE') AS can_update",
    );
    expect(privileges[0].can_update).toBe(false);
  } finally {
    await db.close();
  }
});

it("pads small comanda numbers and continues past 999", () => {
  const id = "fd55ef24-996e-4fae-beb3-c546902b7ba0";
  expect(formatComandaNumber({ id, comanda_number: 1 })).toBe("#001");
  expect(formatComandaNumber({ id, comanda_number: 999 })).toBe("#999");
  expect(formatComandaNumber({ id, comanda_number: 1000 })).toBe("#1000");
  expect(formatComandaNumber({ id, comanda_number: null })).toBe("#fd55ef24");
});
