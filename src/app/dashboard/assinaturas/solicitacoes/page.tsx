import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { checkPermission } from "@/lib/permissions";
import { CLUB_REQUEST_SOURCE } from "@/lib/club-on";
import { formatBRL } from "@/lib/currency";
import { getLeads } from "../../leads/actions";

export const metadata: Metadata = { title: "Solicitações de assinatura | Barber-On Studio" };

const requestsPath = "/dashboard/assinaturas/solicitacoes";
const requestDate = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });
const linkClass = "inline-flex min-h-10 items-center gap-2 rounded-lg px-2 text-sm font-semibold text-barber-gold hover:underline";

export default async function ClubRequestsPage({ searchParams }: { searchParams: Promise<{ pagina?: string }> }) {
  const permissions = await Promise.all([checkPermission("client_subscriptions.view"), checkPermission("leads.view")]);
  if (!permissions.every(Boolean)) redirect("/dashboard/acesso-negado");

  const { pagina } = await searchParams;
  const page = pagina && /^[1-9]\d{0,5}$/.test(pagina) ? Number(pagina) : 1;
  const { leads, total, pageSize } = await getLeads({ source: CLUB_REQUEST_SOURCE, page });

  return (
    <div className="space-y-5">
      <header className="space-y-2">
        <Link href="/dashboard/assinaturas" className={linkClass}><ArrowLeft className="size-4" aria-hidden /> Assinaturas</Link>
        <h1 className="font-display text-2xl font-bold text-barber-white">Solicitações de assinatura</h1>
        <p className="text-sm text-barber-muted">Pedidos de contratação do Club On enviados pelo site.</p>
      </header>
      {leads.length ? (
        <ul className="grid gap-4 xl:grid-cols-2">
          {leads.map(lead => (
            <li key={lead.id} className="min-w-0 space-y-4 rounded-xl border border-barber-border bg-barber-graphite p-5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="font-display text-lg font-semibold break-words text-barber-white">{lead.name}</h2>
                  <p className="text-sm text-barber-muted">{lead.phone?.startsWith("55") ? `+${lead.phone}` : lead.phone}</p>
                </div>
                <span className="rounded-full bg-barber-gold/10 px-3 py-1 text-xs font-medium text-barber-gold">{lead.stage.name}</span>
              </div>
              <dl className="grid grid-cols-2 gap-3 border-t border-barber-border pt-4 text-sm">
                <div>
                  <dt className="text-barber-muted">Plano</dt>
                  <dd className="mt-1 font-medium text-barber-white">{lead.interest}</dd>
                  {lead.estimated_value != null && <dd className="text-barber-muted">{formatBRL(lead.estimated_value)} por mês</dd>}
                </div>
                <div>
                  <dt className="text-barber-muted">Recebida em</dt>
                  <dd className="mt-1 text-barber-white"><time dateTime={lead.created_at}>{requestDate.format(new Date(lead.created_at))}</time></dd>
                </div>
                <div className="col-span-2">
                  <dt className="text-barber-muted">Pacote escolhido</dt>
                  <dd className="mt-1 text-barber-white">{lead.club_package ?? "Não informado"}</dd>
                </div>
              </dl>
              <Link href={`/dashboard/leads/${lead.id}`} className={linkClass}>Ver solicitação <ArrowRight className="size-4" aria-hidden /></Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-xl border border-barber-border bg-barber-graphite p-6 text-sm text-barber-muted">{page === 1 ? "Nenhuma solicitação de assinatura recebida." : "Nenhuma solicitação nesta página."}</p>
      )}
      {(page > 1 || total > pageSize) && (
        <nav className="flex flex-wrap gap-2" aria-label="Páginas de solicitações">
          {page > 1 && <Link href={`${requestsPath}?pagina=${page - 1}`} className={linkClass}>Anterior</Link>}
          {page * pageSize < total && <Link href={`${requestsPath}?pagina=${page + 1}`} className={linkClass}>Próxima</Link>}
        </nav>
      )}
    </div>
  );
}
