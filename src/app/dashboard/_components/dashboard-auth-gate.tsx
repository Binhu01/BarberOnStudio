import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getActiveOrganization } from '@/lib/organizations';
import { getAuthenticatedUser } from '@/lib/auth-user';
import { requireAdminClient } from "@/lib/supabase/admin";
import { DashboardShell } from "../shell";
import { OrganizationProvider } from "../organization-context";
import Link from "next/link";
import { getOrganizationLicenseState } from "@/lib/billing/license-state";

/** Resolve the dashboard context from a verified session and active membership. */
export async function DashboardAuthGate({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getAuthenticatedUser();
  if (!user) redirect('/login');
  const adminSupabase = requireAdminClient();
  const [activeData, { data: profile }] = await Promise.all([
    getActiveOrganization(),
    adminSupabase.from("profiles").select("full_name, avatar_url, email, platform_admins(is_active)").eq("id", user.id).maybeSingle(),
  ]);
  // Authenticated onboarding must work before the first membership exists.
  if (!activeData) return <>{children}</>;
  const license = await getOrganizationLicenseState();
  const userId = user.id;

  const userName = profile?.full_name ?? null;
  const userAvatar = profile?.avatar_url ?? null;
  const userEmail = profile?.email ?? null;

  // Force dynamic rendering — ensures RSC payload streams correctly
  await connection();

  return (
    <OrganizationProvider org={activeData.org} allOrgs={activeData.allOrgs}>
      <Suspense
        fallback={
          <div className="flex min-h-screen items-center justify-center bg-barber-dark">
            <p className="text-barber-muted">Carregando dashboard...</p>
          </div>
        }
      >
        <DashboardShell
          platformAdmin={profile?.platform_admins?.is_active === true}
          user={{
            id: userId,
            name: userName,
            email: userEmail ?? "",
            avatarUrl: userAvatar,
          }}
          activeOrg={{
            id: activeData.org.id,
            name: activeData.org.name,
            slug: activeData.org.slug,
            role: activeData.org.membership.role as "OWNER" | "ADMIN" | "MANAGER" | "EMPLOYEE",
          }}
          allOrgs={activeData.allOrgs.map((o) => ({
            id: o.id,
            name: o.name,
            slug: o.slug,
          }))}
        >
          {!license.valid && <div role="status" className="mb-5 rounded-xl border border-barber-gold/30 bg-barber-gold/10 p-4 text-sm text-barber-light">
            <p className="font-semibold text-barber-gold">Licença aguardando regularização</p>
            <p className="mt-1">Solicite a ativação ou renovação ao responsável pela plataforma. Seu login e seus dados foram preservados.</p>
            {["OWNER","ADMIN"].includes(activeData.org.membership.role) && <Link href="/dashboard/billing" className="mt-2 inline-block underline">Consultar minha licença</Link>}
          </div>}
          {children}
        </DashboardShell>
      </Suspense>
    </OrganizationProvider>
  );
}
