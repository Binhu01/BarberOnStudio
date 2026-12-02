import { connection } from 'next/server';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { DashboardShell } from '@/app/dashboard/shell';
import { DashboardHome } from '@/app/dashboard/_components/dashboard-home';
import { OrganizationProvider } from '@/app/dashboard/organization-context';
import { isLocalPublicPreview } from '@/lib/preview/public-catalog';
import { demoLabels, demoOrganization as org, demoSections } from '@/lib/preview/dashboard-data';

export const metadata = { title: 'Dashboard — demonstração local', robots: { index: false, follow: false } };

export default async function DashboardPreview({ params }: { params: Promise<{ section?: string[] }> }) {
  await connection();
  if (!isLocalPublicPreview()) notFound();
  const { section = [] } = await params;
  const key = section[0] ?? '';
  const data = demoSections[key];
  const title = data?.title ?? demoLabels[key] ?? 'Demonstração';
  return <OrganizationProvider org={org} allOrgs={[org]}>
    <DashboardShell preview user={{id:org.created_by!,name:'Administrador de demonstração',email:'demo@example.invalid',avatarUrl:null}} activeOrg={{id:org.id,name:org.name,slug:org.slug,role:'OWNER'}} allOrgs={[org]}>
      {!key ? <><DashboardHome preview /><div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{[['Agendamentos','agenda','3 exemplos'],['Comandas','comandas','3 exemplos'],['Clientes','clientes','3 exemplos'],['Financeiro','financeiro','Valores fictícios']].map(([name,path,value])=><Link key={path} href={'/preview/dashboard/'+path} className="rounded-xl border border-barber-border bg-barber-graphite p-5 hover:border-barber-gold"><p className="font-semibold text-barber-white">{name}</p><p className="mt-2 text-sm text-barber-gold">{value} →</p></Link>)}</div></> : <div className="space-y-6">
        <div><h1 className="font-display text-2xl font-bold text-barber-white">{title}</h1><p className="mt-1 text-sm text-barber-muted">Visualização demonstrativa · nenhum dado real é utilizado.</p></div>
        {data ? <div className="overflow-x-auto rounded-xl border border-barber-border bg-barber-graphite"><table className="w-full text-left text-sm"><thead className="border-b border-barber-border text-barber-muted"><tr>{data.columns.map(column=><th key={column} className="whitespace-nowrap px-5 py-4 font-medium">{column}</th>)}</tr></thead><tbody className="divide-y divide-barber-border">{data.rows.map((row,index)=><tr key={index}>{row.map((cell,i)=><td key={i} className="whitespace-nowrap px-5 py-4 text-barber-light">{cell}</td>)}</tr>)}</tbody></table></div> : <div className="rounded-xl border border-barber-border bg-barber-graphite p-6"><h2 className="font-semibold text-barber-white">{title} em demonstração</h2><p className="mt-2 text-sm text-barber-muted">Esta seção apresenta a estrutura de navegação do painel. A configuração e os registros reais ficam disponíveis no ambiente autenticado de homologação.</p></div>}
        <p className="text-xs text-barber-muted">Criação, edição, pagamentos e envios estão desativados nesta demonstração.</p>
      </div>}
    </DashboardShell>
  </OrganizationProvider>;
}
