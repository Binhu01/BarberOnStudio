// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "../../../scripts/check-database.mjs";
let db: PGlite, org: string, foreignOrg: string, role: string;
const owner = "95000000-0000-4000-8000-000000000001";
async function scalar<T = string>(sql: string, args: unknown[] = []): Promise<T> {
  return Object.values((await db.query<Record<string, T>>(sql, args)).rows[0])[0];
}
async function rejected(sql: string, args: unknown[], message: string) {
  await db.exec("SAVEPOINT expected_error");
  try { await expect(scalar(sql, args)).rejects.toThrow(message); }
  finally { await db.exec("ROLLBACK TO SAVEPOINT expected_error; RELEASE SAVEPOINT expected_error"); }
}
beforeAll(async () => {
  db = await createTestDatabase();
  await db.exec("SELECT set_config('request.jwt.claim.role','service_role',false)");
  await db.query("INSERT INTO auth.users(id,email) VALUES($1,'role-test@example.invalid')", [owner]);
  org = await scalar("SELECT create_organization_with_owner($1,'Roles','roles-one')", [owner]);
  foreignOrg = await scalar("SELECT create_organization_with_owner($1,'Foreign','roles-two')", [owner]);
  role = await scalar("SELECT save_custom_role_permissions($1,$2,NULL,'Atendimento','Descrição inicial',ARRAY['customers.view'])", [org, owner]);
}, 60000);
afterAll(async () => { await db?.close(); });
beforeEach(async () => { await db.exec("BEGIN"); });
afterEach(async () => { await db.exec("ROLLBACK"); });

it("persists metadata and permission changes together without replacing the role ID", async () => {
  expect(await scalar("SELECT save_custom_role_permissions($1,$2,$3,' Recepção ','Nova descrição',ARRAY['customers.edit'])", [org, owner, role])).toBe(role);
  expect((await db.query("SELECT name,description FROM organization_roles WHERE id=$1", [role])).rows).toEqual([{ name: "Recepção", description: "Nova descrição" }]);
  expect((await db.query("SELECT p.permission_key FROM role_permissions rp JOIN permissions p ON p.id=rp.permission_id WHERE rp.role_id=$1", [role])).rows).toEqual([{ permission_key: "customers.edit" }]);
});

it("rejects invalid metadata before changing existing permissions", async () => {
  for (const [name, description] of [["X", "valid"], ["x".repeat(101), "valid"], ["Valid", "x".repeat(501)]])
    await rejected("SELECT save_custom_role_permissions($1,$2,$3,$4,$5,ARRAY['customers.edit'])", [org, owner, role, name, description], "Dados do cargo inválidos");
  expect(await scalar("SELECT name FROM organization_roles WHERE id=$1", [role])).toBe("Atendimento");
  expect(await scalar("SELECT p.permission_key FROM role_permissions rp JOIN permissions p ON p.id=rp.permission_id WHERE rp.role_id=$1", [role])).toBe("customers.view");
});

it("preserves the tenant boundary and system-role immutability", async () => {
  await rejected("SELECT save_custom_role_permissions($1,$2,$3,'Foreign','Edit',ARRAY['customers.edit'])", [foreignOrg, owner, role], "Papel não encontrado");
  const systemRole = await scalar("SELECT id FROM organization_roles WHERE organization_id=$1 AND name='OWNER'", [org]);
  await rejected("SELECT save_custom_role_permissions($1,$2,$3,'Changed','Edit',ARRAY['customers.view'])", [org, owner, systemRole], "Papéis do sistema não podem ser editados");
});
