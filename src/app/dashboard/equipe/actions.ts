"use server";
import { tenantRpc } from "@/lib/tenant-rpc";

import { createAdminClient, requireAdminClient } from "@/lib/supabase/admin";
import { firstRelation } from "@/lib/relations";
import { queryAll } from "@/lib/query-all";
import { dateFilterStart, dateFilterEnd } from "@/lib/business-date";
import { getOrganizationTimeZone } from "@/lib/organizations";
import { requireOrganizationPermission, checkPermission, canManageRole } from "@/lib/permissions";
import { revalidatePath } from "next/cache";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { UserRole } from "@/types/database";
import type {
  MemberWithDetails,
  TeamDashboardStats,
  Department,
  OrganizationRole,
  InvitationWithDetails,
  AuditLog,
  ApprovalRequestWithDetails,
  RoleWithMemberCount,
  MemberFilters,
  AuditFilters,
} from "@/types/team";
import {
  createDepartmentSchema,
  updateDepartmentSchema,
  updateMemberProfileSchema,
  updateMemberRoleSchema,
  createInvitationSchema,
  createCustomRoleSchema,
  updateRolePermissionsSchema,
  updateMemberPermissionsSchema,
  createApprovalRequestSchema,
  voteOnApprovalSchema,
  type CreateDepartmentInput,
  type UpdateDepartmentInput,
  type UpdateMemberProfileInput,
  type UpdateMemberRoleInput,
  type CreateInvitationInput,
  type CreateCustomRoleInput,
  type UpdateRolePermissionsInput,
  type UpdateMemberPermissionsInput,
  type CreateApprovalRequestInput,
  type VoteOnApprovalInput,
} from "./schemas";

async function getCtx(permission = "team.view") {
  const org = await requireOrganizationPermission(permission);
  return {
    supabase: requireAdminClient(),
    userId: org.membership.user_id,
    orgId: org.id,
    membership: org.membership,
  };
}

function reval() {
  revalidatePath("/dashboard/equipe", "layout");
}

function revalidatePublicTeam() {
  reval();
  revalidatePath("/dashboard/profissionais");
  revalidatePath("/");
  revalidatePath("/agendar/[slug]", "page");
}

const barberSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome completo.").max(120, "Use até 120 caracteres no nome."),
  email: z.string().trim().max(254).toLowerCase().pipe(z.email("Informe um e-mail válido.")),
  phone: z.union([z.literal(""), z.string().regex(/^\+?[\d ()-]+$/).refine((phone) => /^\d{10,15}$/.test(phone.replace(/\D/g, "")))]),
  startDate: z.union([z.literal(""), z.iso.date()]),
});

const imageFormats: Readonly<Record<string, string>> = {
  "image/jpeg": "jpeg",
  "image/png": "png",
  "image/webp": "webp",
};

async function encodeBarberPhoto(photo: File) {
  const format = imageFormats[photo.type];
  if (!format || photo.size > 900 * 1024) throw new Error("Foto inválida");
  const { default: sharp } = await import("sharp");
  const image = sharp(Buffer.from(await photo.arrayBuffer()), { limitInputPixels: 16_000_000 });
  const metadata = await image.metadata();
  if (metadata.format !== format || (metadata.pages ?? 1) > 1) throw new Error("Foto inválida");
  const webp = await image.autoOrient().resize(384, 384, { withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
  return webp.toString("base64");
}

export async function registerBarber(formData: FormData): Promise<{ membershipId: string } | { error: string }> {
  const { supabase, orgId, userId, membership } = await getCtx("team.invite");
  if (membership.role !== "OWNER") return { error: "Somente o proprietário pode cadastrar barbeiros." };

  const parsed = barberSchema.safeParse({
    name: formData.get("name"),
    email: formData.get("email"),
    phone: formData.get("phone") ?? "",
    startDate: formData.get("startDate") ?? "",
  });
  if (!parsed.success) {
    const fields = parsed.error.flatten().fieldErrors;
    return { error: fields.name?.[0] ?? fields.email?.[0] ?? (fields.phone ? "Informe um telefone com DDD." : "Informe uma data de entrada válida.") };
  }

  let photo: string | null = null;
  const file = formData.get("photo");
  if (file instanceof File && file.size > 0) {
    try {
      photo = await encodeBarberPhoto(file);
    } catch {
      return { error: "Envie uma foto JPG, PNG ou WebP válida de até 900 KB." };
    }
  }

  const { name, email, phone, startDate } = parsed.data;
  const id = randomUUID();
  // Memberships need a profile, but a staff record never invites the contact to sign in.
  const { data: authData, error: authError } = await supabase.auth.admin.createUser({
    id,
    email: `${id}@barberon-staff.invalid`,
    email_confirm: false,
    ban_duration: "87600h",
    user_metadata: { full_name: name },
  });
  if (authError || authData.user?.id !== id) {
    console.error("[registerBarber] Falha ao criar o perfil auxiliar:", authError?.code);
    return { error: "Não foi possível iniciar o cadastro do barbeiro. Tente novamente." };
  }

  // The RPC validates the actor and the newly created, separate staff identity.
  const { data: membershipId, error } = await supabase.rpc("register_barber", {
    p_org_id: orgId,
    p_actor_id: userId,
    p_user_id: id,
    p_email: email,
    p_phone: phone || null,
    p_start_date: startDate || null,
    p_photo: photo,
  });
  if (error || !membershipId) {
    const responses: Record<string, string> = {
      "23505": "Este e-mail já está cadastrado na equipe. Se o barbeiro estiver suspenso, reative-o nos detalhes.",
      "23514": "O plano atingiu o limite de profissionais ativos.",
      "42501": "Seu acesso ou plano atual não permite cadastrar barbeiros.",
      "22023": "Não foi possível validar o perfil do barbeiro. Tente novamente.",
    };
    const rejection = error && responses[error.code];
    if (rejection) {
      const { error: cleanupError } = await supabase.auth.admin.deleteUser(id);
      if (cleanupError) console.error("[registerBarber] Não foi possível limpar o perfil auxiliar:", id, cleanupError.code);
      return { error: rejection };
    }

    // A network error can arrive after commit. Keep the identity and check the result.
    const { data: registered } = await supabase.from("memberships").select("id")
      .eq("organization_id", orgId).eq("user_id", id).maybeSingle();
    if (!registered) return { error: "Não foi possível confirmar o cadastro. Confira a lista de funcionários antes de tentar novamente." };
    revalidatePublicTeam();
    return { membershipId: registered.id };
  }

  revalidatePublicTeam();
  return { membershipId };
}

// ============================================================
// DASHBOARD
// ============================================================

export async function getTeamDashboard(): Promise<TeamDashboardStats> {
  const { supabase, orgId } = await getCtx("team.view");

  const canReadAudit = await checkPermission("audit.view");
  const [membersResult, invitesResult, deptsResult, auditResult] = await Promise.all([
    queryAll(
      supabase.from("memberships").select("role, status").eq("organization_id", orgId).order("id"),
    ),
    supabase
      .from("invitations")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", orgId)
      .is("accepted_at", null)
      .is("revoked_at", null),
    supabase
      .from("departments")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", orgId)
      .eq("is_active", true),
    canReadAudit
      ? supabase
          .from("audit_logs")
          .select("*")
          .eq("organization_id", orgId)
          .order("created_at", { ascending: false })
          .limit(10)
      : Promise.resolve({ data: [], error: null }),
  ]);

  for (const result of [membersResult, invitesResult, deptsResult, auditResult])
    if (result.error) throw result.error;
  const members = membersResult.data ?? [];
  const activeMembers = members.filter((m) => m.status === "active");

  return {
    total_active_members: activeMembers.length,
    pending_invitations: invitesResult.count ?? 0,
    owner_count: activeMembers.filter((m) => m.role === "OWNER").length,
    admin_count: activeMembers.filter((m) => m.role === "ADMIN").length,
    manager_count: activeMembers.filter((m) => m.role === "MANAGER").length,
    employee_count: activeMembers.filter((m) => m.role === "EMPLOYEE").length,
    department_count: deptsResult.count ?? 0,
    recent_activities: (auditResult.data ?? []) as AuditLog[],
  };
}

// ============================================================
// MEMBERS
// ============================================================

export async function getMembers(filters?: MemberFilters) {
  const { orgId, userId } = await getCtx("team.view");
  const { data, error } = await tenantRpc("search_team_members", {
    p_org_id: orgId,
    p_user_id: userId,
    p_search: filters?.search?.trim() || null,
    p_role: filters?.role || null,
    p_status: filters?.status || null,
    p_department_id: filters?.department_id || null,
    p_page: Number.isSafeInteger(filters?.page) ? Math.max(1, filters!.page!) : 1,
    p_per_page: Number.isSafeInteger(filters?.perPage)
      ? Math.min(100, Math.max(1, filters!.perPage!))
      : 20,
  });
  if (error) throw error;
  if (!data) throw new Error("Não foi possível consultar a equipe");
  return data as unknown as { members: MemberWithDetails[]; total: number };
}

export async function getMemberById(membershipId: string) {
  const { supabase, orgId } = await getCtx("team.view");
  const { data, error } = await supabase
    .from("memberships")
    .select(
      `
      id,
      user_id,
      role,
      status,
      created_at,
      profiles!inner(id, full_name, email, avatar_url),
      employee_profiles(id, department_id, job_title, professional_email, professional_phone, start_date, notes, departments(id, name))
    `,
    )
    .eq("id", membershipId)
    .eq("organization_id", orgId)
    .maybeSingle();

  if (error) throw error;
  if (!data) return null;

  const profile = firstRelation(data.profiles);
  const employee = firstRelation(data.employee_profiles);
  if (!profile) throw new Error("Perfil do membro não encontrado");
  return {
    membership_id: data.id,
    user_id: data.user_id,
    full_name: profile.full_name,
    email: employee?.professional_email ?? profile.email,
    avatar_url: profile.avatar_url,
    role: data.role as UserRole,
    status: data.status as "active" | "suspended",
    joined_at: data.created_at,
    department_id: employee?.department_id ?? null,
    department_name: firstRelation(employee?.departments)?.name ?? null,
    job_title: employee?.job_title ?? null,
    professional_phone: employee?.professional_phone ?? null,
    start_date: employee?.start_date ?? null,
    notes: employee?.notes ?? null,
  } satisfies MemberWithDetails;
}

export async function updateMemberProfile(membershipId: string, input: UpdateMemberProfileInput) {
  const parsed = updateMemberProfileSchema.parse(input);
  const { supabase, userId, orgId } = await getCtx("team.edit_profile");

  // Verify membership belongs to this org
  const { data: mem } = await supabase
    .from("memberships")
    .select("id")
    .eq("id", membershipId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!mem) throw new Error("Membro não encontrado");

  // Upsert employee_profile
  const { error } = await supabase.from("employee_profiles").upsert(
    {
      organization_id: orgId,
      membership_id: membershipId,
      job_title: parsed.job_title ?? null,
      department_id: parsed.department_id ?? null,
      professional_phone: parsed.professional_phone ?? null,
      start_date: parsed.start_date ?? null,
      notes: parsed.notes ?? null,
    },
    { onConflict: "membership_id" },
  );

  if (error) throw error;

  await tenantRpc("log_audit", {
    p_org_id: orgId,
    p_actor: userId,
    p_action: "member_profile_updated",
    p_module: "team",
    p_resource_type: "membership",
    p_resource_id: membershipId,
  });

  reval();
  return { success: true };
}

export async function updateMemberRole(membershipId: string, input: UpdateMemberRoleInput) {
  const parsed = updateMemberRoleSchema.parse(input);
  const { supabase, userId, orgId, membership } = await getCtx("team.edit_role");

  // Get target member
  const { data: target } = await supabase
    .from("memberships")
    .select("id, role, user_id, status")
    .eq("id", membershipId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!target) throw new Error("Membro não encontrado");

  // Hierarchy check
  if (!canManageRole(membership.role, target.role)) {
    throw new Error("Você não tem autoridade para alterar o papel deste membro");
  }
  if (!canManageRole(membership.role, parsed.role)) {
    throw new Error("Você não pode promover alguém a um nível superior ao seu");
  }

  // If promoting to OWNER, requires approval flow
  if (parsed.role === "OWNER" && target.role !== "OWNER") {
    throw new Error(
      "Promoção para Proprietário requer aprovação. Use a funcionalidade de aprovações.",
    );
  }

  // Cannot change OWNER role through this endpoint
  if (target.role === "OWNER") {
    throw new Error("Alterações de Proprietário devem ser feitas através da área de Aprovações.");
  }

  const { error } = await supabase
    .from("memberships")
    .update({ role: parsed.role })
    .eq("id", membershipId)
    .eq("organization_id", orgId);
  if (error) throw error;

  await tenantRpc("log_audit", {
    p_org_id: orgId,
    p_actor: userId,
    p_action: "member_role_changed",
    p_module: "team",
    p_resource_type: "membership",
    p_resource_id: membershipId,
    p_metadata: JSON.stringify({ from: target.role, to: parsed.role }),
  });

  revalidatePublicTeam();
  return { success: true };
}

export async function suspendMember(membershipId: string) {
  const { supabase, userId, orgId, membership } = await getCtx("team.suspend");

  const { data: target } = await supabase
    .from("memberships")
    .select("id, role")
    .eq("id", membershipId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!target) throw new Error("Membro não encontrado");
  if (!canManageRole(membership.role, target.role))
    throw new Error("Você não tem autoridade para suspender este membro");
  if (target.role === "OWNER") throw new Error("Proprietários não podem ser suspensos");
  if (target.id === membership.id) throw new Error("Você não pode suspender a si mesmo");

  const { error } = await supabase
    .from("memberships")
    .update({ status: "suspended" })
    .eq("id", membershipId)
    .eq("organization_id", orgId);
  if (error) throw error;

  await tenantRpc("log_audit", {
    p_org_id: orgId,
    p_actor: userId,
    p_action: "member_suspended",
    p_module: "team",
    p_resource_type: "membership",
    p_resource_id: membershipId,
  });

  revalidatePublicTeam();
  return { success: true };
}

export async function reactivateMember(membershipId: string) {
  const { supabase, userId, orgId, membership } = await getCtx("team.suspend");

  const { data: target, error: targetError } = await supabase
    .from("memberships")
    .select("role")
    .eq("id", membershipId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (targetError) throw targetError;
  if (!target) throw new Error("Membro não encontrado");
  if (!canManageRole(membership.role, target.role))
    throw new Error("Você não tem autoridade para reativar este membro");
  const { error } = await supabase
    .from("memberships")
    .update({ status: "active" })
    .eq("id", membershipId)
    .eq("organization_id", orgId);
  if (error) throw error;

  await tenantRpc("log_audit", {
    p_org_id: orgId,
    p_actor: userId,
    p_action: "member_reactivated",
    p_module: "team",
    p_resource_type: "membership",
    p_resource_id: membershipId,
  });

  revalidatePublicTeam();
  return { success: true };
}

export async function removeMember(membershipId: string) {
  const { supabase, userId, orgId, membership } = await getCtx("team.remove");

  const { data: target } = await supabase
    .from("memberships")
    .select("id, role, user_id")
    .eq("id", membershipId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!target) throw new Error("Membro não encontrado");
  if (!canManageRole(membership.role, target.role))
    throw new Error("Você não tem autoridade para remover este membro");
  if (target.role === "OWNER")
    throw new Error("Remoção de Proprietário requer aprovação. Use a área de Aprovações.");
  if (target.id === membership.id) throw new Error("Você não pode remover a si mesmo");

  // Delete membership (cascades employee_profile)
  const { error } = await supabase
    .from("memberships")
    .delete()
    .eq("id", membershipId)
    .eq("organization_id", orgId);
  if (error) throw error;

  await tenantRpc("log_audit", {
    p_org_id: orgId,
    p_actor: userId,
    p_action: "member_removed",
    p_module: "team",
    p_resource_type: "membership",
    p_resource_id: membershipId,
    p_metadata: JSON.stringify({ removed_user_id: target.user_id }),
  });

  revalidatePublicTeam();
  return { success: true };
}

// ============================================================
// DEPARTMENTS
// ============================================================

export async function getDepartments() {
  const { supabase, orgId } = await getCtx("departments.view");

  const { data } = await queryAll(
    supabase
      .from("departments")
      .select("*, employee_profiles(count)")
      .eq("organization_id", orgId)
      .order("name")
      .order("id"),
  );

  return (data ?? []).map((d) => ({
    ...d,
    member_count: d.employee_profiles?.[0]?.count ?? 0,
  })) as (Department & { member_count: number })[];
}

export async function createDepartment(input: CreateDepartmentInput) {
  const parsed = createDepartmentSchema.parse(input);
  const { supabase, userId, orgId } = await getCtx("departments.manage");

  const { data, error } = await supabase
    .from("departments")
    .insert({ organization_id: orgId, name: parsed.name, description: parsed.description ?? null })
    .select()
    .single();
  if (error) throw error;

  await tenantRpc("log_audit", {
    p_org_id: orgId,
    p_actor: userId,
    p_action: "department_created",
    p_module: "team",
    p_resource_type: "department",
    p_resource_id: data.id,
  });

  reval();
  return { success: true, id: data.id };
}

export async function updateDepartment(id: string, input: UpdateDepartmentInput) {
  const parsed = updateDepartmentSchema.parse(input);
  const { supabase, userId, orgId } = await getCtx("departments.manage");

  const { error } = await supabase
    .from("departments")
    .update({ name: parsed.name, description: parsed.description ?? null })
    .eq("id", id)
    .eq("organization_id", orgId);
  if (error) throw error;

  await tenantRpc("log_audit", {
    p_org_id: orgId,
    p_actor: userId,
    p_action: "department_updated",
    p_module: "team",
    p_resource_type: "department",
    p_resource_id: id,
  });

  reval();
  return { success: true };
}

export async function archiveDepartment(id: string) {
  const { supabase, userId, orgId } = await getCtx("departments.manage");

  // Check for active members
  const { count } = await supabase
    .from("employee_profiles")
    .select("id", { count: "exact", head: true })
    .eq("department_id", id)
    .eq("organization_id", orgId);

  if ((count ?? 0) > 0) {
    throw new Error(
      "Não é possível arquivar um departamento com membros ativos. Reatribua os membros primeiro.",
    );
  }

  const { error } = await supabase
    .from("departments")
    .update({ is_active: false })
    .eq("id", id)
    .eq("organization_id", orgId);
  if (error) throw error;

  await tenantRpc("log_audit", {
    p_org_id: orgId,
    p_actor: userId,
    p_action: "department_archived",
    p_module: "team",
    p_resource_type: "department",
    p_resource_id: id,
  });

  reval();
  return { success: true };
}

// ============================================================
// INVITATIONS
// ============================================================

export async function getInvitations(status?: "pending" | "accepted" | "revoked") {
  const { supabase, orgId } = await getCtx("team.invite");

  const query = supabase
    .from("invitations")
    .select(
      `
      id,organization_id,email,role_id,department_id,job_title,invited_by,expires_at,accepted_at,revoked_at,created_at,
      organization_roles(name),
      departments(name),
      inviter:profiles!invited_by(full_name)
    `,
    )
    .eq("organization_id", orgId)
    .order("created_at", { ascending: false });

  const { data, error } = await queryAll(query.order("id"));
  if (error) throw error;

  let results = data ?? [];

  if (status === "pending") {
    results = results.filter(
      (i) => !i.accepted_at && !i.revoked_at && new Date(i.expires_at) > new Date(),
    );
  } else if (status === "accepted") {
    results = results.filter((i) => i.accepted_at);
  } else if (status === "revoked") {
    results = results.filter((i) => i.revoked_at);
  }

  return results.map((i) => ({
    ...i,
    role_name: i.organization_roles?.name ?? "—",
    department_name: i.departments?.name ?? null,
    inviter_name: i.inviter?.full_name ?? null,
  })) as InvitationWithDetails[];
}

export async function createInvitation(input: CreateInvitationInput) {
  const parsed = createInvitationSchema.parse(input);
  const { supabase, userId, orgId, membership } = await getCtx("team.invite");

  if (!canManageRole(membership.role, parsed.role))
    throw new Error("Você não pode convidar alguém para esse papel");
  // Check if email already a member
  const { data: existingUser } = await supabase
    .from("profiles")
    .select("id")
    .eq("email", parsed.email)
    .maybeSingle();

  if (existingUser) {
    const { data: existingMembership } = await supabase
      .from("memberships")
      .select("id")
      .eq("organization_id", orgId)
      .eq("user_id", existingUser.id)
      .maybeSingle();
    if (existingMembership) throw new Error("Este e-mail já é membro desta organização");
  }

  // Check pending invitations for same email
  const { data: pendingInvite } = await supabase
    .from("invitations")
    .select("id")
    .eq("organization_id", orgId)
    .eq("email", parsed.email.toLowerCase())
    .is("accepted_at", null)
    .is("revoked_at", null)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();
  if (pendingInvite) return { success: false as const, error: "Já existe um convite pendente para este e-mail" };

  // Get role_id for the selected system role
  const { data: role } = await supabase
    .from("organization_roles")
    .select("id")
    .eq("organization_id", orgId)
    .eq("name", parsed.role)
    .eq("is_system_role", true)
    .maybeSingle();
  if (!role) throw new Error("Papel inválido");

  // Generate secure token
  const token = crypto.randomUUID() + "-" + crypto.randomUUID();
  const encoder = new TextEncoder();
  const hashBuffer = await crypto.subtle.digest("SHA-256", encoder.encode(token));
  const tokenHash = Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  // Expires in 7 days
  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + 7);

  const { data: invitation, error } = await supabase
    .from("invitations")
    .insert({
      organization_id: orgId,
      email: parsed.email.toLowerCase(),
      role_id: role.id,
      department_id: parsed.department_id ?? null,
      job_title: parsed.job_title ?? null,
      token_hash: tokenHash,
      invited_by: userId,
      expires_at: expiresAt.toISOString(),
    })
    .select()
    .single();
  if (error) throw error;

  await tenantRpc("log_audit", {
    p_org_id: orgId,
    p_actor: userId,
    p_action: "invitation_created",
    p_module: "team",
    p_resource_type: "invitation",
    p_resource_id: invitation.id,
    p_metadata: JSON.stringify({ email: parsed.email, role: parsed.role }),
  });

  reval();
  // Return token ONCE — it cannot be retrieved again
  return { success: true as const, id: invitation.id, token };
}

export async function revokeInvitation(invitationId: string) {
  const { supabase, userId, orgId } = await getCtx("team.invite");

  const { error } = await supabase
    .from("invitations")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", invitationId)
    .eq("organization_id", orgId)
    .is("accepted_at", null);
  if (error) throw error;

  await tenantRpc("log_audit", {
    p_org_id: orgId,
    p_actor: userId,
    p_action: "invitation_revoked",
    p_module: "team",
    p_resource_type: "invitation",
    p_resource_id: invitationId,
  });

  reval();
  return { success: true };
}

// ============================================================
// ROLES & PERMISSIONS
// ============================================================

export async function getRoles(): Promise<RoleWithMemberCount[]> {
  const { supabase, orgId } = await getCtx("roles.view");

  const { data: roles } = await queryAll(
    supabase
      .from("organization_roles")
      .select("*")
      .eq("organization_id", orgId)
      .order("is_system_role", { ascending: false })
      .order("name")
      .order("id"),
  );

  // Count members per role (system roles match by name, custom by role_id)
  const { data: memberships } = await queryAll(
    supabase
      .from("memberships")
      .select("role")
      .eq("organization_id", orgId)
      .eq("status", "active")
      .order("id"),
  );

  const roleCounts: Record<string, number> = {};
  for (const m of memberships ?? []) {
    roleCounts[m.role] = (roleCounts[m.role] ?? 0) + 1;
  }

  return ((roles ?? []) as OrganizationRole[]).map((r) => ({
    ...r,
    member_count: r.is_system_role ? (roleCounts[r.name] ?? 0) : 0,
  }));
}

export async function getRolePermissions(roleId: string) {
  const { supabase, orgId } = await getCtx("roles.view");

  const { data } = await queryAll(
    supabase
      .from("role_permissions")
      .select(
        "permission_id, granted, permissions!inner(permission_key, module, action, description)",
      )
      .eq("organization_id", orgId)
      .eq("role_id", roleId)
      .order("id"),
  );

  return data ?? [];
}

export async function createCustomRole(input: CreateCustomRoleInput) {
  const parsed = createCustomRoleSchema.parse(input);
  const { orgId, userId } = await getCtx("roles.manage");
  const { data, error } = await tenantRpc("save_custom_role_permissions", {
    p_org_id: orgId,
    p_user_id: userId,
    p_role_id: null,
    p_name: parsed.name,
    p_description: parsed.description ?? null,
    p_keys: parsed.permissions,
  });
  if (error) throw error;
  if (!data) throw new Error("Papel não criado");
  reval();
  return { success: true, id: data };
}

export async function updateRolePermissions(roleId: string, input: UpdateRolePermissionsInput) {
  const parsed = updateRolePermissionsSchema.parse(input);
  const { orgId, userId } = await getCtx("roles.manage");
  const { error } = await tenantRpc("save_custom_role_permissions", {
    p_org_id: orgId,
    p_user_id: userId,
    p_role_id: roleId,
    p_name: parsed.name ?? null,
    p_description: parsed.description ?? null,
    p_keys: parsed.permissions,
  });
  if (error) throw error;
  reval();
  return { success: true };
}

export async function deleteCustomRole(roleId: string) {
  const { supabase, orgId } = await getCtx("roles.manage");
  const { data, error } = await supabase.from("organization_roles")
    .delete().eq("id", roleId).eq("organization_id", orgId).eq("is_system_role", false).select("id").maybeSingle();
  if (error) throw new Error("Não foi possível excluir o cargo. Verifique se ele está em uso.");
  if (!data) throw new Error("Cargo personalizado não encontrado.");
  reval();
}

export async function updateMemberPermissions(
  membershipId: string,
  input: UpdateMemberPermissionsInput,
) {
  const parsed = updateMemberPermissionsSchema.parse(input);
  const { orgId, userId } = await getCtx("roles.manage");
  const { error } = await tenantRpc("set_member_permission_overrides", {
    p_org_id: orgId,
    p_user_id: userId,
    p_membership_id: membershipId,
    p_overrides: parsed.overrides,
  });
  if (error) throw error;
  reval();
  return { success: true };
}

export async function resetMemberPermissions(membershipId: string) {
  return updateMemberPermissions(membershipId, { overrides: [] });
}

// ============================================================
// APPROVAL REQUESTS
// ============================================================

export async function getApprovalRequests(status?: string): Promise<ApprovalRequestWithDetails[]> {
  const { supabase, orgId } = await getCtx("approvals.view");

  let query = supabase
    .from("approval_requests")
    .select(
      `
      *,
      requester:profiles!requested_by(full_name),
      target:memberships!target_membership_id(user_id, profiles(full_name)),
      votes:approval_votes(voter_user_id, decision, note, created_at, voter:profiles(full_name))
    `,
    )
    .eq("organization_id", orgId)
    .order("created_at", { ascending: false });

  if (status) query = query.filter("status", "eq", status);

  const { data, error } = await queryAll(query.order("id"));
  if (error) throw error;

  return (data ?? []).map((r) => ({
    ...r,
    requester_name: r.requester?.full_name ?? null,
    target_member_name: r.target?.profiles?.full_name ?? null,
    votes: (r.votes ?? []).map(
      (v: {
        voter?: { full_name?: string | null };
        decision: string;
        note?: string | null;
        created_at: string;
      }) => ({
        voter_name: v.voter?.full_name ?? null,
        decision: v.decision,
        note: v.note,
        created_at: v.created_at,
      }),
    ),
  })) as ApprovalRequestWithDetails[];
}

export async function createApprovalRequest(input: CreateApprovalRequestInput) {
  const parsed = createApprovalRequestSchema.parse(input);
  const { supabase, userId, orgId, membership } = await getCtx();

  // Only OWNERs can create approval requests
  if (membership.role !== "OWNER")
    throw new Error("Apenas proprietários podem criar solicitações de aprovação");

  // Validate target exists
  const { data: target } = await supabase
    .from("memberships")
    .select("id, role")
    .eq("id", parsed.target_membership_id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!target) throw new Error("Membro alvo não encontrado");

  // Validate operation makes sense
  if (parsed.request_type === "promote_to_owner" && target.role === "OWNER") {
    throw new Error("Este membro já é proprietário");
  }
  if (
    (parsed.request_type === "demote_owner" || parsed.request_type === "remove_owner") &&
    target.role !== "OWNER"
  ) {
    throw new Error("Este membro não é proprietário");
  }

  // Check for existing pending request for same target+type
  const { data: existing } = await supabase
    .from("approval_requests")
    .select("id")
    .eq("organization_id", orgId)
    .eq("target_membership_id", parsed.target_membership_id)
    .eq("request_type", parsed.request_type)
    .eq("status", "pending")
    .maybeSingle();
  if (existing) throw new Error("Já existe uma solicitação pendente para esta operação");

  const { data: request, error } = await supabase
    .from("approval_requests")
    .insert({
      organization_id: orgId,
      request_type: parsed.request_type,
      requested_by: userId,
      target_membership_id: parsed.target_membership_id,
      description: parsed.description,
      payload: {},
    })
    .select()
    .single();
  if (error) throw error;

  await tenantRpc("log_audit", {
    p_org_id: orgId,
    p_actor: userId,
    p_action: "approval_request_created",
    p_module: "team",
    p_resource_type: "approval_request",
    p_resource_id: request.id,
    p_metadata: JSON.stringify({ type: parsed.request_type }),
  });

  reval();
  return { success: true, id: request.id };
}

export async function voteOnApproval(requestId: string, input: VoteOnApprovalInput) {
  const parsed = voteOnApprovalSchema.parse(input);
  const { supabase, userId, orgId, membership } = await getCtx();

  if (membership.role !== "OWNER") throw new Error("Apenas proprietários podem votar");

  // Check request exists and is pending
  const { data: request } = await supabase
    .from("approval_requests")
    .select("id, status")
    .eq("id", requestId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!request) throw new Error("Solicitação não encontrada");
  if (request.status !== "pending") throw new Error("Esta solicitação já foi resolvida");

  // Check if already voted
  const { data: existingVote } = await supabase
    .from("approval_votes")
    .select("id")
    .eq("approval_request_id", requestId)
    .eq("voter_user_id", userId)
    .maybeSingle();
  if (existingVote) throw new Error("Você já votou nesta solicitação");

  // Cast vote
  const { error: voteErr } = await supabase.from("approval_votes").insert({
    organization_id: orgId,
    approval_request_id: requestId,
    voter_user_id: userId,
    decision: parsed.decision,
    note: parsed.note ?? null,
  });
  if (voteErr) throw voteErr;

  await tenantRpc("log_audit", {
    p_org_id: orgId,
    p_actor: userId,
    p_action: `approval_${parsed.decision}d`,
    p_module: "team",
    p_resource_type: "approval_request",
    p_resource_id: requestId,
  });

  // Try to resolve
  await tenantRpc("resolve_approval", { p_request_id: requestId });

  reval();
  return { success: true };
}

export async function cancelApprovalRequest(requestId: string) {
  const { supabase, userId, orgId, membership } = await getCtx();

  if (membership.role !== "OWNER")
    throw new Error("Apenas proprietários podem cancelar solicitações");

  const { error } = await supabase
    .from("approval_requests")
    .update({ status: "cancelled", resolved_at: new Date().toISOString() })
    .eq("id", requestId)
    .eq("organization_id", orgId)
    .eq("status", "pending");
  if (error) throw error;

  await tenantRpc("log_audit", {
    p_org_id: orgId,
    p_actor: userId,
    p_action: "approval_cancelled",
    p_module: "team",
    p_resource_type: "approval_request",
    p_resource_id: requestId,
  });

  reval();
  return { success: true };
}

// ============================================================
// AUDIT LOGS
// ============================================================

export async function getAuditLogs(filters?: AuditFilters) {
  const { supabase, orgId } = await getCtx("audit.view");

  const page = filters?.page ?? 1;
  const perPage = filters?.perPage ?? 20;
  const from = (page - 1) * perPage;
  const to = from + perPage - 1;

  let query = supabase
    .from("audit_logs")
    .select(`*, actor:profiles!actor_user_id(full_name, email)`, { count: "exact" })
    .eq("organization_id", orgId)
    .order("created_at", { ascending: false })
    .range(from, to);

  if (filters?.user_id) query = query.eq("actor_user_id", filters.user_id);
  if (filters?.module) query = query.eq("module", filters.module);
  if (filters?.action) query = query.eq("action", filters.action);
  const zone = await getOrganizationTimeZone();
  if (filters?.date_from) query = query.gte("created_at", dateFilterStart(filters.date_from, zone));
  if (filters?.date_to) query = query.lt("created_at", dateFilterEnd(filters.date_to, zone));

  const { data, error, count } = await query;
  if (error) throw error;

  return {
    logs: (data ?? []) as (AuditLog & { actor?: { full_name: string | null; email: string } })[],
    total: count ?? 0,
  };
}

// ============================================================
// PERMISSIONS CATALOG (for UI)
// ============================================================

export async function getPermissionsCatalog(): Promise<
  Record<string, { key: string; label: string }[]>
> {
  await getCtx("roles.view");
  const supabase = createAdminClient();
  if (!supabase) return {};

  const { data } = await queryAll(
    supabase
      .from("permissions")
      .select("permission_key, module, description")
      .order("module")
      .order("action")
      .order("id"),
  );

  const grouped: Record<string, { key: string; label: string }[]> = {};
  for (const p of data ?? []) {
    if (!grouped[p.module]) grouped[p.module] = [];
    grouped[p.module].push({ key: p.permission_key, label: p.description });
  }
  return grouped;
}
