import {listAdministrativeAccesses} from "./actions";
import {AdministrativeAccessForm} from "./access-form";
export default async function AdministrativeAccessPage() {
  const admins=await listAdministrativeAccesses();
  return <div className="space-y-6 text-slate-900">
    <h1 className="text-2xl font-bold">Acessos administrativos</h1>
    <p>Somente super administradores podem gerenciar estes acessos. O último super administrador ativo não pode ser removido ou rebaixado.</p>
    <AdministrativeAccessForm/>
    <section className="grid gap-3 sm:grid-cols-2">{admins.map(admin=><article key={admin.id} className="min-w-0 rounded-xl border border-slate-200 bg-white p-4">
      <h2 className="break-words font-semibold">{admin.profiles?.full_name||"Administrador"}</h2>
      <p className="break-all text-sm text-slate-600">{admin.profiles?.email}</p>
      <p>{admin.internal_role} · {admin.is_active?"Ativo":"Inativo"}</p>
    </article>)}</section>
  </div>;
}
