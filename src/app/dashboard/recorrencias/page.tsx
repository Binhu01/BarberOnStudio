// This page uses dynamic server data

import { Metadata } from "next";
import { DashboardShell } from "../shell";
import { getOrgFromHeader } from "@/lib/organizations";
import { requireAdminClient } from "@/lib/supabase/admin";
import { createAdminClient } from "@/lib/supabase/admin";
import { getUserIdFromHeader } from "@/lib/auth-user";
import { redirect } from "next/navigation";
import { RecurrenceManager } from "./_components/recurrence-manager";
import { getSubscriptionPlans, getClientSubscriptions, getSubscriptionSummary } from "../assinaturas/actions";

export const metadata: Metadata = {
  title: "Recorrências | Barber-On Studio",
  description: "Controle mensal de assinaturas e renovações automáticas",
};

export default async function RecorrenciasPage() {
  const supabase = requireAdminClient();
  let userId: string;
  try {
    userId = await getUserIdFromHeader();
  } catch {
    redirect("/login");
  }

  const orgResult = await getOrgFromHeader();
  if (!orgResult) redirect("/onboarding");

  const { data: profile } = await supabase
    .from("profiles")
    .select("full_name, email, avatar_url")
    .eq("id", userId)
    .single();

  // Buscar também lista de clientes para o formulário (admin client para evitar RLS 42501)
  const admin = createAdminClient();
  let customers: any[] | null = null;
  if (admin) {
    const result = await admin
      .from("profiles")
      .select("id, full_name, phone")
      .order("full_name");
    customers = result.data;
  }

  const [plans, subscriptions, summary] = await Promise.all([
    getSubscriptionPlans(),
    getClientSubscriptions(),
    getSubscriptionSummary(),
  ]);

  return (
    <DashboardShell
      user={{
        id: userId,
        name: profile?.full_name ?? null,
        email: profile?.email ?? "",
        avatarUrl: profile?.avatar_url ?? null,
      }}
      activeOrg={{
        id: orgResult.org.id,
        name: orgResult.org.name,
        slug: orgResult.org.slug,
        role: (orgResult.org as any).role ?? "OWNER",
      }}
      allOrgs={orgResult.allOrgs}
    >
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="font-display text-2xl font-bold text-barber-white">
              Recorrências
            </h1>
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
            <p className="mt-1 text-2xl font-bold text-barber-gold">
              {summary.total_active}
            </p>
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
          plans={plans.filter((p) => p.is_active)}
          subscriptions={subscriptions}
          customers={customers ?? []}
          summary={summary}
        />
      </div>
    </DashboardShell>
  );
}