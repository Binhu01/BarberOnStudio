// This page uses dynamic server data

import { Metadata } from "next";
import { requireOrganizationPermission } from "@/lib/permissions";
import { queryAll } from "@/lib/query-all";
import { requireAdminClient } from "@/lib/supabase/admin";
import { RecurrenceManager } from "./_components/recurrence-manager";
import {
  getSubscriptionPlans,
  getClientSubscriptions,
  getSubscriptionSummary,
} from "../assinaturas/actions";

export const metadata: Metadata = {
  title: "Recorrências | Barber-On Studio",
  description: "Controle mensal de assinaturas e renovações automáticas",
};

export default async function RecorrenciasPage({ searchParams }: { searchParams: Promise<{ new?: string }> }) {
  const params = await searchParams;
  const org = await requireOrganizationPermission("client_subscriptions.view");
  const db = requireAdminClient();
  const { data: customers } = await queryAll(
    db
      .from("customers")
      .select("id,full_name:name,phone")
      .eq("organization_id", org.id)
      .is("archived_at", null)
      .order("name")
      .order("id"),
  );
  const [plans, subscriptions, summary] = await Promise.all([
    getSubscriptionPlans(),
    getClientSubscriptions(),
    getSubscriptionSummary(),
  ]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold text-barber-white">Recorrências</h1>
          <p className="mt-1 text-sm text-barber-muted">
            Controle mensal de assinaturas, renovações e uso de serviços
          </p>
        </div>
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-xl border border-barber-border bg-barber-graphite p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-barber-muted">
            Assinaturas Ativas
          </p>
          <p className="mt-1 text-2xl font-bold text-barber-gold">{summary.total_active}</p>
        </div>
        <div className="rounded-xl border border-barber-border bg-barber-graphite p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-barber-muted">
            Receita Mensal
          </p>
          <p className="mt-1 text-2xl font-bold text-barber-green">
            R$ {summary.monthly_revenue.toFixed(2)}
          </p>
        </div>
        <div className="rounded-xl border border-barber-border bg-barber-graphite p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-barber-muted">
            Renovações Próximas
          </p>
          <p className="mt-1 text-2xl font-bold text-barber-copper">
            {summary.upcoming_renewals_7d}
          </p>
        </div>
        <div className="rounded-xl border border-barber-border bg-barber-graphite p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-barber-muted">
            Pausadas / Canceladas
          </p>
          <p className="mt-1 text-2xl font-bold text-barber-white">
            {summary.total_paused + summary.total_cancelled}
          </p>
        </div>
      </div>

      {/* Main Content */}
      <RecurrenceManager
        initialShowForm={params.new === "1"}
        plans={plans.filter((p) => p.is_active)}
        subscriptions={subscriptions}
        customers={customers ?? []}
        summary={summary}
      />
    </div>
  );
}
