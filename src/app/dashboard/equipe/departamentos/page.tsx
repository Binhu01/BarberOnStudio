// This page uses dynamic server data

import { connection } from "next/server";
import { Building2, Archive, Users } from "lucide-react";
import { getDepartments, createDepartment, updateDepartment, archiveDepartment } from "../actions";
import { ActionDialog } from "@/components/ui/mutation-form";

async function saveDepartment(id: string | null, data: FormData) {
  "use server";
  const input = { name: String(data.get("name") ?? ""), description: String(data.get("description") ?? "") || null };
  if (id) await updateDepartment(id, input);
  else await createDepartment(input);
}
function DepartmentFields({ name = "", description = "" }: { name?: string; description?: string | null }) {
  return <>
    <label className="block">Nome do departamento<input name="name" required minLength={2} maxLength={100} defaultValue={name} className="block w-full rounded border p-2" /></label>
    <label className="block">Descrição<textarea name="description" maxLength={500} defaultValue={description ?? ""} className="block w-full rounded border p-2" /></label>
  </>;
}

export default async function DepartamentosPage() {
  // Opt out of static prerendering — required when cacheComponents: true
  await connection();
  const departments = await getDepartments();

  const active = departments.filter((d) => d.is_active);
  const archived = departments.filter((d) => !d.is_active);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold text-barber-white">Departamentos</h1>
          <p className="mt-1 text-sm text-barber-muted">
            Organize sua equipe em departamentos para melhor gestão
          </p>
        </div>
        <ActionDialog label="Novo departamento" action={saveDepartment.bind(null, null)}><DepartmentFields /></ActionDialog>
      </div>

      {/* Active Departments Grid */}
      {active.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-barber-border bg-barber-graphite py-16">
          <Building2 className="mb-4 h-12 w-12 text-barber-muted/40" />
          <p className="text-lg font-medium text-barber-white">Nenhum departamento ativo</p>
          <p className="text-sm text-barber-muted">Crie departamentos para organizar sua equipe.</p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {active.map((dept) => (
            <div
              key={dept.id}
              className="group relative rounded-xl border border-barber-border bg-barber-graphite p-5 shadow-sm transition-all hover:border-barber-gold/30 hover:shadow-md"
            >
              <div className="flex items-start justify-between">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-barber-gold/10">
                  <Building2 className="h-5 w-5 text-barber-gold" />
                </div>
                <span className="inline-flex items-center gap-1 rounded-full bg-barber-dark px-2.5 py-0.5 text-xs font-medium text-barber-muted">
                  <Users className="h-3 w-3" />
                  {dept.member_count} {dept.member_count === 1 ? "membro" : "membros"}
                </span>
              </div>
              <h3 className="mt-3 font-display text-lg font-semibold text-barber-white">{dept.name}</h3>
              {dept.description && (
                <p className="mt-1 line-clamp-2 text-sm text-barber-muted">{dept.description}</p>
              )}
              {!dept.description && (
                <p className="mt-1 text-sm italic text-barber-muted/60">Sem descrição</p>
              )}
              <div className="mt-4 flex items-center gap-2 opacity-0 transition-opacity group-hover:opacity-100">
                <ActionDialog label="Editar" title="Editar departamento" action={saveDepartment.bind(null, dept.id)}><DepartmentFields name={dept.name} description={dept.description} /></ActionDialog>
                <ActionDialog label="Arquivar" title="Arquivar departamento" submitLabel="Confirmar arquivamento" action={async () => {
                  "use server";
                  await archiveDepartment(dept.id);
                }}><p>Arquivar {dept.name}?</p></ActionDialog>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Archived Section */}
      {archived.length > 0 && (
        <div className="space-y-3">
          <h2 className="font-display text-lg font-semibold text-barber-muted">Arquivados</h2>
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {archived.map((dept) => (
              <div
                key={dept.id}
                className="rounded-xl border border-barber-border/50 bg-barber-dark/50 p-4 opacity-70"
              >
                <div className="flex items-center gap-2">
                  <Archive className="h-4 w-4 text-barber-muted" />
                  <span className="font-medium text-barber-muted">{dept.name}</span>
                </div>
                {dept.description && (
                  <p className="mt-1 truncate text-xs text-barber-muted/60">{dept.description}</p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
