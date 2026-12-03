import Link from "next/link";
import { getLicenseOrganizations } from "./actions";
export default async function LicensesPage() {
  const organizations = await getLicenseOrganizations();
  return <div className="space-y-5 text-slate-900">
    <h1 className="text-2xl font-bold">Licenças da plataforma</h1>
    <p>Concessões administrativas independentes dos planos de serviços vendidos pelas barbearias.</p>
    <div className="grid gap-3 sm:grid-cols-2">
      {organizations.map(org => {
        return <Link key={org.id} href={`/admin/licencas/${org.id}`} className="min-w-0 space-y-2 rounded-xl border border-slate-200 bg-white p-4 hover:border-blue-500">
          <h2 className="break-words font-semibold">{org.name}</h2>
          <p className="text-sm text-slate-600">{!org.subscription_id ? "Aguardando ativação" : org.is_valid ? "Licença vigente" : `Verificar licença (${org.status})`}</p>
          <p className="text-sm text-slate-500">{org.license_is_permanent ? "Permanente" : org.current_period_end ? `Fim da vigência: ${new Date(org.current_period_end).toLocaleDateString("pt-BR")}` : "Sem vigência definida"}</p>
        </Link>;
      })}
    </div>
  </div>;
}
