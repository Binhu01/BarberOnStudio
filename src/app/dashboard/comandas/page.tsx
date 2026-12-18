// With cacheComponents: true, instant=false allows blocking render + connection() opts out of prerender

import { connection } from "next/server";
import { getComandas, getComandaStats, getComandaProfessionals, getComandaAppointment } from "./actions";
import { checkPermission, requireOrganizationPermission } from '@/lib/permissions';
import { businessDate, dayStartISO, nextDayStartISO } from "@/lib/business-date";
import { getOrganizationTimeZone } from "@/lib/organizations";
import { getOpenCashSession } from "./cash-actions";
import { ComandaList } from "./_components/comanda-list";
import { getCustomerById } from "../clientes/actions";
import { NewComandaForm } from "./_components/new-comanda-form";
import { Receipt, TrendingUp, DollarSign, Clock } from "lucide-react";
import { z } from "zod";

export default async function ComandasPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; barber?: string; periodo?: string; cliente?: string; agendamento?: string }>;
}) {
  // Opt out of static prerendering — required when cacheComponents: true
  await connection();

  const [params, timeZone, org] = await Promise.all([
    searchParams, getOrganizationTimeZone(), requireOrganizationPermission("orders.view"),
  ]);
  const today = businessDate(new Date(), timeZone);
  const start = dayStartISO(today, timeZone);
  const end = nextDayStartISO(today, timeZone);
  const history = params.periodo === "historico";

  const canCreatePromise = checkPermission("orders.create");
  const customerPermission = checkPermission("customers.view");
  const initialSelection = Promise.all([canCreatePromise, customerPermission]).then(async ([canCreate, canView]) => {
    if (!canCreate || !canView) return null;
    const appointmentId = z.uuid().safeParse(params.agendamento);
    const source = appointmentId.success && await checkPermission("appointments.view")
      ? await getComandaAppointment(appointmentId.data)
      : null;
    const appointment = source?.customer_id ? source : null;
    const customerId = z.uuid().safeParse(appointment?.customer_id ?? params.cliente);
    const customer = customerId.success ? await getCustomerById(customerId.data) : null;
    if (!customer || customer.archived_at) return null;
    return { customer: { id: customer.id, name: customer.name }, appointment };
  });

  const [comandas, stats, openSession, professionals, canCreate, canSelectCustomer, selection] = await Promise.all([
    getComandas({
      status: params.status,
      barber_id: params.barber,
      period: history ? { end: start } : { start, end },
    }),
    getComandaStats(start, end),
    getOpenCashSession(),
    canCreatePromise.then((allowed) => allowed ? getComandaProfessionals() : []),
    canCreatePromise,
    customerPermission,
    initialSelection,
  ]);

  const formatCurrency = (value: number) =>
    new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold text-barber-white">
            Comandas
          </h1>
          <p className="mt-1 text-sm text-barber-muted">
            Gerencie atendimentos, serviços e pagamentos
          </p>
        </div>
        <div className="flex items-center gap-3">
          {openSession ? (
            <span className="inline-flex items-center gap-2 rounded-full border border-barber-success/30 bg-barber-success/10 px-3 py-1.5 text-xs font-medium text-barber-success">
              <span className="h-2 w-2 animate-pulse rounded-full bg-barber-success" />
              Caixa Aberto
            </span>
          ) : (
            <span className="inline-flex items-center gap-2 rounded-full border border-barber-warning/30 bg-barber-warning/10 px-3 py-1.5 text-xs font-medium text-barber-warning">
              <span className="h-2 w-2 rounded-full bg-barber-warning" />
              Caixa Fechado
            </span>
          )}
        </div>
      </div>

      {/* Stats Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-barber-border bg-barber-graphite p-5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-barber-gold/10 text-barber-gold">
              <Receipt className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm text-barber-muted">Em Aberto</p>
              <p className="text-xl font-bold text-barber-white">
                {stats.total_open}
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-barber-border bg-barber-graphite p-5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-barber-success/10 text-barber-success">
              <TrendingUp className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm text-barber-muted">Finalizadas Hoje</p>
              <p className="text-xl font-bold text-barber-white">
                {stats.total_completed_today}
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-barber-border bg-barber-graphite p-5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-barber-copper/10 text-barber-copper">
              <DollarSign className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm text-barber-muted">Receita Hoje</p>
              <p className="text-xl font-bold text-barber-white">
                {formatCurrency(stats.revenue_today)}
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-barber-border bg-barber-graphite p-5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-barber-white/10 text-barber-white">
              <Clock className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm text-barber-muted">Ticket Médio</p>
              <p className="text-xl font-bold text-barber-white">
                {formatCurrency(stats.avg_ticket)}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Main Content: Two columns on desktop */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[380px_minmax(0,1fr)]">
        {/* Left: New Comanda Form */}
        <div className="space-y-4">
          {canCreate && (
            <NewComandaForm
              key={`${org.id}:${selection?.customer.id ?? ""}:${selection?.appointment?.id ?? ""}`}
              professionals={professionals}
              history={history}
              canSelectCustomer={canSelectCustomer}
              initialCustomer={selection?.customer ?? null}
              appointment={selection?.appointment ?? null}
            />
          )}
        </div>

        {/* Right: Comanda List */}
        <div>
          <ComandaList
            comandas={comandas}
            currentStatus={params.status}
            currentBarber={params.barber}
            history={history}
            todayCount={stats.total_today}
            timeZone={timeZone}
          />
        </div>
      </div>
    </div>
  );
}
