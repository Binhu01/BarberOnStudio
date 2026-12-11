import { requireAdminClient } from "@/lib/supabase/admin";
import { isPublicBarber } from "@/lib/public-barbers";
import { firstRelation } from "@/lib/relations";
import { getActiveOrganization } from "@/lib/organizations";
import { checkPermission } from "@/lib/permissions";
import { z } from "zod";

const notFound = () => new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return notFound();

  const db = requireAdminClient();
  const { data: member, error } = await db.from("memberships")
    .select("role, status, organization_id, employee_profiles(organization_id, is_available_for_booking), barber_schedules(organization_id), barber_profile_photos!inner(webp_base64)")
    .eq("id", id)
    .eq("barber_schedules.is_working_day", true)
    .maybeSingle();

  if (error) return new Response(null, { status: 503, headers: { "Cache-Control": "no-store" } });
  const photo = firstRelation(member?.barber_profile_photos);
  if (!member || !photo) return notFound();

  const profile = firstRelation(member.employee_profiles);
  const available = profile?.organization_id === member.organization_id ? profile.is_available_for_booking : undefined;
  const hasSchedule = member.barber_schedules.some((schedule) => schedule.organization_id === member.organization_id);
  if (member.status !== "active" || !isPublicBarber(member.role, available, hasSchedule)) {
    const active = await getActiveOrganization();
    if (active?.org.id !== member.organization_id || !(await checkPermission("team.view"))) return notFound();
  }

  return new Response(Uint8Array.from(Buffer.from(photo.webp_base64, "base64")), {
    headers: {
      "Content-Type": "image/webp",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    },
  });
}
