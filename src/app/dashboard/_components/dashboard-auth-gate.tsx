import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getActiveOrganization } from '@/lib/organizations';
import { getAuthenticatedUser } from '@/lib/auth-user';
import { requireAdminClient } from "@/lib/supabase/admin";
import { DashboardShell } from "../shell";
import { OrganizationProvider } from "../organization-context";

/** Resolve the dashboard context from a verified session and active membership. */
export async function DashboardAuthGate({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getAuthenticatedUser();
  if (!user) redirect('/login');
  const activeData = await getActiveOrganization();
  // Authenticated onboarding must work before the first membership exists.
  if (!activeData) return <>{children}</>;
  const userId = user.id;

  // Fetch profile using admin client (bypasses RLS, no cookie dependency)
  const adminSupabase = requireAdminClient();
  let userName: string | null = null;
  let userAvatar: string | null = null;
  let userEmail: string | null = null;

  const { data: profile } = await adminSupabase
    .from("profiles")
    .select("full_name, avatar_url, email")
    .eq("id", userId)
    .maybeSingle();

  userName = profile?.full_name ?? null;
  userAvatar = profile?.avatar_url ?? null;
  userEmail = profile?.email ?? null;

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
          {children}
        </DashboardShell>
      </Suspense>
    </OrganizationProvider>
  );
}