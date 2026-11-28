import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { headers } from "next/headers";
import { requireAdminClient } from "@/lib/supabase/admin";
import { DashboardShell } from "../shell";
import { OrganizationProvider, type ClientOrganization } from "../organization-context";

/**
 * Server component that handles auth + org resolution for the dashboard.
 *
 * IMPORTANT: Org data AND user ID are passed from middleware via x-barber-org-data header.
 * The middleware already verified the user is authenticated and has an active organization.
 * We do NOT call auth.getUser() here because neither admin client (no cookies) nor
 * server client (unreliable cookies in SC) can reliably resolve the user in this context.
 */
export async function DashboardAuthGate({
  children,
}: {
  children: React.ReactNode;
}) {
  // Read org data from middleware header — this is our single source of truth
  const headersList = await headers();
  const orgDataHeader = headersList.get("x-barber-org-data");

  let activeData: { org: ClientOrganization; allOrgs: ClientOrganization[] } | null = null;

  if (orgDataHeader) {
    try {
      const decoded = Buffer.from(orgDataHeader, "base64").toString("utf-8");
      activeData = JSON.parse(decoded);
    } catch (e) {
      console.error("[AuthGate] failed to parse org header:", e);
    }
  }

  if (!activeData) {
    // No valid org header means either not authenticated or no org
    // Middleware should have redirected to /login already, but safety net:
    redirect("/login");
  }

  // Extract user_id from the membership data in the header (set by middleware)
  const userId = activeData.org.membership?.user_id;
  if (!userId) {
    redirect("/login");
  }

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
  userEmail = (profile as any)?.email ?? null;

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