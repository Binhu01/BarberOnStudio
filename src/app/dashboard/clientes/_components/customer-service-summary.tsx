import { CalendarCheck, Scissors } from "lucide-react";
import type { getCustomerServiceHistory } from "../actions";
import type { getSubscriptionUsageSummary } from "../../assinaturas/actions";

export function CustomerServiceSummary({ history, plans }: {
  history: Awaited<ReturnType<typeof getCustomerServiceHistory>>;
  plans: { id: string; name: string; usage: NonNullable<Awaited<ReturnType<typeof getSubscriptionUsageSummary>>> }[];
}) {
  if (!history && !plans.length) return null;
  const number = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 4 });
  const date = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeZone: history?.timeZone });

  return (
    <section className="space-y-5 rounded-xl border border-barber-border bg-barber-graphite p-5 shadow-sm sm:p-6">
      <h2 className="flex items-center gap-2 text-base font-semibold text-barber-white">
        <Scissors className="size-5 text-barber-gold" aria-hidden />
        Histórico de serviços
      </h2>

      {history && (
        <>
          <dl className="grid gap-2 sm:grid-cols-3">
            <div className="rounded-lg bg-barber-dark p-3">
              <dt className="text-xs text-barber-muted">Atendimentos concluídos</dt>
              <dd className="text-xl font-semibold text-barber-white">{number.format(history.visits)}</dd>
            </div>
            <div className="rounded-lg bg-barber-dark p-3">
              <dt className="text-xs text-barber-muted">Atendimentos neste mês</dt>
              <dd className="text-xl font-semibold text-barber-white">{number.format(history.visitsThisMonth)}</dd>
            </div>
            <div className="rounded-lg bg-barber-dark p-3">
              <dt className="text-xs text-barber-muted">Último atendimento</dt>
              <dd className="text-lg font-semibold text-barber-white">
                {history.lastVisit ? date.format(new Date(history.lastVisit)) : "—"}
              </dd>
            </div>
          </dl>
          {history.partial && <p className="text-xs text-barber-muted">Contagem dos registros disponíveis para seu perfil.</p>}
          {!history.partial && (
            <p className="text-sm text-barber-light">
              Uso no mês · <strong>{number.format(history.monthlyUsage.haircuts)}</strong> {history.monthlyUsage.haircuts === 1 ? "corte" : "cortes"} e{" "}
              <strong>{number.format(history.monthlyUsage.beards)}</strong> {history.monthlyUsage.beards === 1 ? "barba" : "barbas"}
            </p>
          )}
          {history.services.length ? (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-barber-border text-xs text-barber-muted">
                <tr>
                  <th scope="col" className="pb-2 pr-2 font-medium">Serviço</th>
                  <th scope="col" className="pb-2 pr-2 text-right font-medium">Neste mês</th>
                  <th scope="col" className="pb-2 text-right font-medium">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-barber-border/60">
                {history.services.map((service) => (
                  <tr key={service.name}>
                    <th scope="row" className="wrap-anywhere py-2 pr-2 font-medium text-barber-white">{service.name}</th>
                    <td className="py-2 pr-2 text-right tabular-nums text-barber-muted">{number.format(service.thisMonth)}</td>
                    <td className="py-2 text-right tabular-nums text-barber-white">{number.format(service.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="text-sm text-barber-muted">Nenhum serviço concluído no histórico deste cliente.</p>}
        </>
      )}

      {plans.length > 0 && (
        <div className="space-y-2 border-t border-barber-border pt-4">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-barber-white">
            <CalendarCheck className="size-4 text-barber-gold" aria-hidden />
            Uso registrado no plano neste mês
          </h3>
          {plans.map(({ id, name, usage }) => (
            <div key={id} className="flex flex-wrap justify-between gap-2 rounded-lg bg-barber-dark p-3 text-sm">
              <p className="font-medium text-barber-white">{name}</p>
              <p className="text-barber-muted">
                {usage.max_services === null
                  ? `${number.format(usage.services_used)} usos registrados · Consulte o pacote contratado`
                  : `${number.format(usage.services_used)} de ${number.format(usage.max_services)} usados · ${number.format(usage.remaining_services ?? 0)} disponíveis`}
              </p>
            </div>
          ))}
          <p className="text-xs text-barber-muted">
            As comandas sem agendamento concluído aparecem no histórico de serviços. O uso do plano vem da agenda.
          </p>
        </div>
      )}
    </section>
  );
}
