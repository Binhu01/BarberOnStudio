// This page uses dynamic server data

import { firstRelation } from "@/lib/relations";
import { Metadata } from "next";
import { requireOrganizationPermission } from "@/lib/permissions";
import { queryAll } from "@/lib/query-all";
import { getLandingOrganizationSlug, publicSiteOrigin } from "@/lib/public-site";
import { requireAdminClient } from "@/lib/supabase/admin";
import { PublicAgendaManager } from "./_components/public-agenda-manager";
import { getBarbershopSettings } from "../bloqueios/actions";

export const metadata: Metadata = {
  title: "Agenda Pública | Barber-On Studio",
  description: "Configure o agendamento online da sua barbearia",
};

export default async function AgendaPublicaPage() {
  const org = await requireOrganizationPermission("appointments.view");
  const db = requireAdminClient();
  const [settings, services, barberRows] = await Promise.all([
    getBarbershopSettings(),
    queryAll(
      db
        .from("barber_services")
        .select("id,name,price,duration_minutes")
        .eq("organization_id", org.id)
        .eq("is_active", true)
        .order("name")
        .order("id"),
    ),
    queryAll(
      db
        .from("memberships")
        .select("id,profiles:user_id(full_name)")
        .eq("organization_id", org.id)
        .eq("status", "active")
        .in("role", ["EMPLOYEE", "MANAGER", "OWNER"])
        .order("id"),
    ),
  ]);
  const barbers = {
    data: barberRows.data.map((row) => ({
      id: row.id,
      full_name: firstRelation(row.profiles)?.full_name ?? null,
    })),
  };
  const publicSlug = settings?.public_slug || org.slug;
  const publicPageHref = org.slug === getLandingOrganizationSlug()
    ? publicSiteOrigin
    : `/agendar/${publicSlug}`;
  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold text-barber-white">Agenda Pública</h1>
          <p className="mt-1 text-sm text-barber-muted">
            Configure como os clientes agendam online pela sua página pública
          </p>
        </div>
        {settings?.booking_enabled && publicSlug && (
          <a
            href={publicPageHref}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-2 rounded-lg border border-barber-gold/30 px-4 py-2 text-sm font-medium text-barber-gold transition-colors hover:bg-barber-gold/10"
          >
            🔗 Ver página pública
          </a>
        )}
      </div>

      {/* Main Content */}
      <PublicAgendaManager
        key={org.id}
        settings={settings}
        services={services.data ?? []}
        barbers={barbers.data ?? []}
        publicPageHref={publicPageHref}
      />
    </div>
  );
}
