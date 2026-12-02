// This page uses dynamic server data

import { connection } from "next/server";
import { ShieldCheck, Users, Lock } from "lucide-react";
import { getRoles, getPermissionsCatalog, getRolePermissions, createCustomRole, updateRolePermissions, deleteCustomRole } from "../actions";
import { ActionDialog } from "@/components/ui/mutation-form";

const roleLabels: Record<string, string> = {
  OWNER: "Proprietário",
  ADMIN: "Administrador",
  MANAGER: "Gerente",
  EMPLOYEE: "Colaborador",
};

const roleDescriptions: Record<string, string> = {
  OWNER: "Acesso total incluindo gestão de proprietários e aprovações",
  ADMIN: "Acesso administrativo completo exceto remoção de proprietários",
  MANAGER: "Gestão operacional de clientes, vendas, produtos e financeiro básico",
  EMPLOYEE: "Acesso básico de visualização e operações simples",
};

export default async function CargosPage() {
  // Opt out of static prerendering — required when cacheComponents: true
  await connection();
  const [roles, catalog] = await Promise.all([getRoles(), getPermissionsCatalog()]);
  const rolePermissions = Object.fromEntries(await Promise.all(roles.map(async (role) => [
    role.id, (await getRolePermissions(role.id)).filter((permission) => permission.granted).map((permission) => permission.permissions.permission_key),
  ])));
  async function saveRole(id: string | null, data: FormData) {
    "use server";
    const input = { name: String(data.get("name") ?? ""), description: String(data.get("description") ?? ""), permissions: data.getAll("permissions").map(String) };
    if (id) await updateRolePermissions(id, input);
    else await createCustomRole(input);
  }
  function fields(role?: { id: string; name: string; description: string | null }) {
    const selected: string[] = role ? rolePermissions[role.id] : [];
    return <>
      <label className="block">Nome do cargo<input name="name" required minLength={2} maxLength={100} defaultValue={role?.name ?? ""} className="block w-full rounded border p-2" /></label>
      <label className="block">Descrição<textarea name="description" maxLength={500} defaultValue={role?.description ?? ""} className="block w-full rounded border p-2" /></label>
      <fieldset className="max-h-64 overflow-y-auto"><legend>Permissões</legend>{Object.values(catalog).flat().map((permission) => <label key={permission.key} className="block text-sm"><input type="checkbox" name="permissions" value={permission.key} defaultChecked={selected.includes(permission.key)} /> {permission.key}</label>)}</fieldset>
    </>;
  }

  const systemRoles = roles.filter((r) => r.is_system_role);
  const customRoles = roles.filter((r) => !r.is_system_role);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold text-barber-white">Cargos e Permissões</h1>
          <p className="mt-1 text-sm text-barber-muted">
            Gerencie papéis e configure permissões granulares por módulo
          </p>
        </div>
        <ActionDialog label="Novo cargo personalizado" action={saveRole.bind(null, null)}>{fields()}</ActionDialog>
      </div>

      {/* System Roles */}
      <div className="space-y-3">
        <h2 className="font-display text-lg font-semibold text-barber-white">Papéis do sistema</h2>
        <div className="grid gap-4 md:grid-cols-2">
          {systemRoles.map((role) => (
            <div
              key={role.id}
              className="rounded-xl border border-barber-border bg-barber-graphite p-5 shadow-sm"
            >
              <div className="flex items-start justify-between">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-barber-gold/10">
                    <ShieldCheck className="h-5 w-5 text-barber-gold" />
                  </div>
                  <div>
                    <h3 className="font-display text-base font-semibold text-barber-white">
                      {roleLabels[role.name] ?? role.name}
                    </h3>
                    <p className="text-xs text-barber-muted">
                      {role.member_count} {role.member_count === 1 ? "membro" : "membros"}
                    </p>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 rounded-full bg-barber-dark px-2.5 py-0.5 text-xs font-medium text-barber-muted">
                  <Lock className="h-3 w-3" />
                  Sistema
                </span>
              </div>
              <p className="mt-3 text-sm text-barber-muted">
                {role.description ?? roleDescriptions[role.name] ?? "Papel do sistema"}
              </p>
              <div className="mt-4 flex items-center gap-2">
                <details className="text-sm"><summary className="cursor-pointer">Ver permissões</summary><ul className="mt-2 max-h-48 overflow-y-auto">{rolePermissions[role.id].map((key: string) => <li key={key}>{key}</li>)}</ul></details>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Custom Roles */}
      <div className="space-y-3">
        <h2 className="font-display text-lg font-semibold text-barber-white">Cargos personalizados</h2>
        {customRoles.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-barber-border bg-barber-graphite py-12">
            <Users className="mb-4 h-10 w-10 text-barber-muted/40" />
            <p className="text-base font-medium text-barber-white">Nenhum cargo personalizado</p>
            <p className="text-sm text-barber-muted">
              Crie cargos customizados para atender necessidades específicas da sua organização.
            </p>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {customRoles.map((role) => (
              <div
                key={role.id}
                className="group rounded-xl border border-barber-border bg-barber-graphite p-5 shadow-sm transition-all hover:border-barber-gold/30 hover:shadow-md"
              >
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-barber-cyan/10">
                      <Users className="h-5 w-5 text-barber-cyan" />
                    </div>
                    <div>
                      <h3 className="font-display text-base font-semibold text-barber-white">{role.name}</h3>
                      <p className="text-xs text-barber-muted">
                        {role.member_count} {role.member_count === 1 ? "membro" : "membros"}
                      </p>
                    </div>
                  </div>
                </div>
                {role.description && (
                  <p className="mt-3 line-clamp-2 text-sm text-barber-muted">{role.description}</p>
                )}
                <div className="mt-4 flex items-center gap-2 opacity-0 transition-opacity group-hover:opacity-100">
                  <ActionDialog label="Editar" title="Editar cargo" action={saveRole.bind(null, role.id)}>{fields(role)}</ActionDialog>
                  <ActionDialog label="Excluir" title="Excluir cargo" submitLabel="Confirmar exclusão" action={async () => {
                    "use server";
                    await deleteCustomRole(role.id);
                  }}><p>Excluir o cargo {role.name}?</p></ActionDialog>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Permission Catalog Reference */}
      <div className="rounded-xl border border-barber-border bg-barber-graphite p-6 shadow-sm">
        <h2 className="font-display text-lg font-semibold text-barber-white">Catálogo de permissões</h2>
        <p className="mt-1 text-sm text-barber-muted">
          {Object.keys(catalog).length} módulos com permissões granulares disponíveis para configuração
        </p>
        <div className="mt-4 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {Object.entries(catalog).map(([module, permissions]) => (
            <div key={module} className="rounded-lg border border-barber-border/50 p-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-barber-gold">{module}</p>
              <div className="mt-2 space-y-1">
                {permissions.map((p: { key: string; label: string }) => (
                  <p key={p.key} className="text-xs text-barber-muted">
                    {p.label}
                  </p>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
