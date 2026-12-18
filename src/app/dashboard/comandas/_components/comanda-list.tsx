import Link from "next/link";
import { Receipt, Clock, CheckCircle2, XCircle, ChevronRight } from "lucide-react";
import { formatComandaNumber } from "@/lib/comanda-number";
import { businessDate } from "@/lib/business-date";
import type { Comanda } from "@/types/comanda";

interface ComandaListProps {
  comandas: Comanda[];
  currentStatus?: string;
  currentBarber?: string;
  history: boolean;
  todayCount: number;
  timeZone: string;
}

const STATUS_CONFIG = {
  open: { label: "Aberta", icon: Clock, color: "text-barber-warning", bg: "bg-barber-warning/10", border: "border-barber-warning/30" },
  in_progress: { label: "Em Atendimento", icon: Receipt, color: "text-barber-gold", bg: "bg-barber-gold/10", border: "border-barber-gold/30" },
  completed: { label: "Finalizada", icon: CheckCircle2, color: "text-barber-success", bg: "bg-barber-success/10", border: "border-barber-success/30" },
  cancelled: { label: "Cancelada", icon: XCircle, color: "text-barber-muted", bg: "bg-barber-muted/10", border: "border-barber-muted/30" },
};

const FILTER_TABS = [
  { value: "all", label: "Todas" },
  { value: "open", label: "Abertas" },
  { value: "in_progress", label: "Em Atendimento" },
  { value: "completed", label: "Finalizadas" },
  { value: "cancelled", label: "Canceladas" },
];

const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

function operationalDate(comanda: Comanda) {
  return new Date(comanda.status === "completed" ? comanda.completed_at ?? comanda.issued_at : comanda.issued_at);
}

export function ComandaList({ comandas, currentStatus, currentBarber, history, todayCount, timeZone }: ComandaListProps) {
  const activeTab = currentStatus ?? "all";
  function listHref(showHistory: boolean, status: string) {
    const params = new URLSearchParams();
    if (showHistory) params.set("periodo", "historico");
    if (status !== "all") params.set("status", status);
    if (currentBarber) params.set("barber", currentBarber);
    const query = params.toString();
    return query ? `/dashboard/comandas?${query}` : "/dashboard/comandas";
  }

  const clock = new Intl.DateTimeFormat("pt-BR", { timeZone, timeStyle: "short" });
  const day = new Intl.DateTimeFormat("pt-BR", { timeZone, dateStyle: "short" });
  const groups = new Map<string, Comanda[]>();
  for (const comanda of [...comandas].sort((a, b) => operationalDate(b).getTime() - operationalDate(a).getTime())) {
    const key = history ? businessDate(operationalDate(comanda), timeZone) : "today";
    const group = groups.get(key);
    if (group) group.push(comanda);
    else groups.set(key, [comanda]);
  }

  return (
    <div className="space-y-4">
      <nav aria-label="Período das comandas" className="flex flex-wrap gap-2">
        <Link href={listHref(false, activeTab)} aria-current={!history ? "page" : undefined}
          className={`rounded-lg border border-barber-border px-3 py-2 text-sm font-medium ${!history ? "bg-barber-graphite text-barber-gold" : "text-barber-muted hover:text-barber-white"}`}>
          Comandas do dia <span className="ml-1 tabular-nums">({todayCount})</span>
        </Link>
        <Link href={listHref(true, activeTab)} aria-current={history ? "page" : undefined}
          className={`rounded-lg border border-barber-border px-3 py-2 text-sm font-medium ${history ? "bg-barber-graphite text-barber-gold" : "text-barber-muted hover:text-barber-white"}`}>
          Dias anteriores
        </Link>
      </nav>
      {/* Filter Tabs */}
      <div className="grid grid-cols-2 gap-1 rounded-lg border border-barber-border bg-barber-dark p-1 sm:flex sm:flex-wrap">
        {FILTER_TABS.map((tab) => (
          <Link
            key={tab.value}
            href={listHref(history, tab.value)}
            className={`rounded-md px-2 py-1.5 text-center text-sm font-medium transition-colors sm:px-3 ${
              activeTab === tab.value
                ? "bg-barber-graphite text-barber-gold"
                : "text-barber-muted hover:text-barber-white"
            }`}
          >
            {tab.label}
          </Link>
        ))}
      </div>

      {/* List */}
      {comandas.length === 0 ? (
        <div className="flex h-48 items-center justify-center rounded-xl border border-dashed border-barber-border bg-barber-graphite/50">
          <div className="text-center">
            <Receipt className="mx-auto mb-2 h-8 w-8 text-barber-muted opacity-50" />
            <p className="text-sm text-barber-muted">
              {history ? "Nenhuma comanda de dias anteriores neste filtro" : "Nenhuma comanda do dia neste filtro"}
            </p>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {[...groups].map(([date, entries]) => (
            <section key={date} className="space-y-2">
              {history && <h2 className="text-sm font-medium text-barber-muted">{day.format(operationalDate(entries[0]))}</h2>}
              {entries.map((comanda) => {
                const config = STATUS_CONFIG[comanda.status] ?? STATUS_CONFIG.open;
                const StatusIcon = config.icon;
                return (
                  <Link
                    key={comanda.id}
                    href={`/dashboard/comandas/${comanda.id}${history ? "?periodo=historico" : ""}`}
                    className="group flex items-center gap-2 rounded-xl border border-barber-border bg-barber-graphite p-3 transition-colors hover:border-barber-gold/30 hover:bg-barber-graphite/80 sm:gap-4 sm:p-4"
                  >
                    <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${config.bg} ${config.color}`}>
                      <StatusIcon className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-barber-white">{formatComandaNumber(comanda)}</span>
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${config.bg} ${config.color}`}>
                          {config.label}
                        </span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-barber-muted">
                        <span>{clock.format(operationalDate(comanda))}</span>
                        {comanda.barber_name && (
                          <>
                            <span className="h-3 w-px bg-barber-border" />
                            <span className="min-w-0 wrap-anywhere">{comanda.barber_name}</span>
                          </>
                        )}
                        {comanda.customer_name && (
                          <>
                            <span className="h-3 w-px bg-barber-border" />
                            <span className="min-w-0 wrap-anywhere">{comanda.customer_name}</span>
                          </>
                        )}
                      </div>
                    </div>
                    <p className="text-right text-sm font-bold text-barber-white">{currency.format(comanda.total)}</p>
                    <ChevronRight className="h-4 w-4 shrink-0 text-barber-muted transition-colors group-hover:text-barber-gold" />
                  </Link>
                );
              })}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
