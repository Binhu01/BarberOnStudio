import "server-only";
import { queryAll } from "@/lib/query-all";
import { firstRelation } from "@/lib/relations";
import type { requireAdminClient } from "@/lib/supabase/admin";

export async function getPublishedBarbers(db: ReturnType<typeof requireAdminClient>, organizationId: string) {
  const { data } = await queryAll(
    db.from("memberships")
      .select("id, role, profiles!inner(id, full_name, avatar_url), employee_profiles(job_title, is_available_for_booking), barber_schedules(id)")
      .eq("organization_id", organizationId)
      .eq("status", "active")
      .in("role", ["OWNER", "MANAGER", "EMPLOYEE"])
      .eq("employee_profiles.organization_id", organizationId)
      .eq("barber_schedules.organization_id", organizationId)
      .eq("barber_schedules.is_working_day", true)
      .limit(1, { referencedTable: "barber_schedules" })
      .order("id"),
  );

  return data.flatMap((member) => {
    const profile = firstRelation(member.profiles);
    const professional = firstRelation(member.employee_profiles);
    if (!profile || professional?.is_available_for_booking === false) return [];
    // Ownership grants dashboard access. Owners join the public team when they also take bookings.
    if (member.role === "OWNER" && professional?.is_available_for_booking !== true && !member.barber_schedules?.length) {
      return [];
    }
    return [{
      ...profile,
      membership_id: member.id,
      is_owner: member.role === "OWNER" || professional?.job_title === "Proprietário",
      is_manager: member.role === "MANAGER",
    }];
  }).sort((a, b) =>
    Number(b.is_owner) - Number(a.is_owner) ||
    (a.full_name ?? "").localeCompare(b.full_name ?? "", "pt-BR"));
}
