"use server";
import type { QueryData } from "@supabase/supabase-js";
import { getOrganizationTimeZone } from "@/lib/organizations";
import {
  businessDate,
  dayStartISO,
  nextDayStartISO,
  addCalendarDays,
  monthBounds,
} from "@/lib/business-date";
import { queryAll } from "@/lib/query-all";
import { tenantRpc } from "@/lib/tenant-rpc";

import { firstRelation } from "@/lib/relations";

import { requirePermission as requireActionPermission } from "@/lib/permissions";

import { createAdminClient, requireAdminClient } from "@/lib/supabase/admin";
import { getOrgFromHeader } from "@/lib/organizations";
import { getUserIdFromHeader } from "@/lib/auth-user";
import {
  createAppointmentSchema,
  changeStatusSchema,
  rescheduleAppointmentSchema,
} from "./schemas";
import type {
  AppointmentStatus,
  AppointmentWithDetails,
  AppointmentStatusHistoryEntry,
} from "./schemas";
import type { z } from "zod";

// Re-export types for backward compatibility (pages import from actions)
export type { AppointmentStatus, AppointmentWithDetails, AppointmentStatusHistoryEntry };

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function getOrg() {
  const result = await getOrgFromHeader();
  if (!result) return null;
  return result.org;
}

// ---------------------------------------------------------------------------
// GET — Listar agendamentos com detalhes completos
// ---------------------------------------------------------------------------
export async function getAppointments(params?: {
  startDate?: string;
  endDate?: string;
  barberId?: string;
  status?: AppointmentStatus;
  limit?: number;
}): Promise<AppointmentWithDetails[]> {
  await requireActionPermission("appointments.view");
  const db = requireAdminClient(),
    org = await getOrg();
  if (!org) throw new Error("Organização não encontrada");
  let query = appointmentQuery(db, org.id).order("start_at").order("id");
  if (params?.startDate) query = query.gte("start_at", params.startDate);
  if (params?.endDate) query = query.lte("start_at", params.endDate);
  if (params?.barberId) query = query.eq("assigned_barber_id", params.barberId);
  if (params?.status) query = query.eq("status", params.status);
  if (params?.limit != null) {
    const { data, error } = await query.limit(
      Math.min(1000, Math.max(1, Math.trunc(params.limit) || 200)),
    );
    if (error) throw error;
    return (data ?? []).map(toAppointment);
  }
  return (await queryAll(query)).data.map(toAppointment);
}

// ---------------------------------------------------------------------------
// GET — Agendamento individual com detalhes
// ---------------------------------------------------------------------------
export async function getAppointmentById(eventId: string): Promise<AppointmentWithDetails | null> {
  await requireActionPermission("appointments.view");
  const db = requireAdminClient(),
    org = await getOrg();
  if (!org) throw new Error("Organização não encontrada");
  const { data, error } = await appointmentQuery(db, org.id).eq("id", eventId).maybeSingle();
  if (error) throw error;
  return data ? toAppointment(data) : null;
}

// ---------------------------------------------------------------------------
// CREATE — Criar agendamento
// ---------------------------------------------------------------------------
export async function createAppointment(
  input: z.infer<typeof createAppointmentSchema>,
): Promise<{ id: string }> {
  await requireActionPermission("appointments.manage");
  const parsed = createAppointmentSchema.parse(input);
  const org = await getOrg();
  if (!org) throw new Error("Organização não encontrada");
  const userId = await getUserIdFromHeader();
  const { data, error } = await tenantRpc("create_appointment_with_conflict_check", {
    p_org_id: org.id,
    p_title: parsed.title,
    p_barber_membership_id: parsed.assigned_barber_id ?? null,
    p_customer_id: parsed.customer_id ?? null,
    p_service_id: parsed.barber_service_id ?? null,
    p_start_time: parsed.start_at,
    p_end_time: parsed.end_at,
    p_total_price: parsed.total_price ?? 0,
    p_notes: parsed.notes ?? null,
    p_created_by: userId,
    p_status: "scheduled",
  });
  if (error) throw error;
  return { id: data as string };
}

// ---------------------------------------------------------------------------
// CHANGE STATUS — Alterar status do agendamento via RPC
// ---------------------------------------------------------------------------
export async function changeAppointmentStatus(
  input: z.infer<typeof changeStatusSchema>,
): Promise<void> {
  await requireActionPermission("appointments.manage");
  const parsed = changeStatusSchema.parse(input);
  const org = await getOrg();
  if (!org) throw new Error("Organização não encontrada");
  const db = requireAdminClient();
  const { data: event, error: lookupError } = await db
    .from("calendar_events")
    .select("id")
    .eq("id", parsed.event_id)
    .eq("organization_id", org.id)
    .single();
  if (lookupError || !event) throw new Error("Agendamento não encontrado");
  const { error } = await tenantRpc("change_appointment_status", {
    p_event_id: event.id,
    p_new_status: parsed.new_status,
    p_reason: parsed.reason ?? null,
    p_changed_by: await getUserIdFromHeader(),
  });
  if (error) throw error;
}

// ---------------------------------------------------------------------------
// RESCHEDULE — Atualiza o horário e registra o histórico na mesma transação.
// ---------------------------------------------------------------------------
export async function rescheduleAppointment(
  input: z.infer<typeof rescheduleAppointmentSchema>,
): Promise<{ event_id: string }> {
  await requireActionPermission("appointments.manage");
  const parsed = rescheduleAppointmentSchema.parse(input);
  const org = await getOrg();
  if (!org) throw new Error("Organização não encontrada");
  const { data, error } = await tenantRpc("reschedule_appointment_atomic", {
    p_org_id: org.id,
    p_user_id: await getUserIdFromHeader(),
    p_event_id: parsed.event_id,
    p_start: parsed.new_start_at,
    p_end: parsed.new_end_at,
    p_reason: parsed.reason ?? null,
  });
  if (error) throw error;
  if (!data) throw new Error("Não foi possível remarcar o agendamento.");
  return { event_id: data };
}

// ---------------------------------------------------------------------------
// GET — Histórico de status do agendamento
// ---------------------------------------------------------------------------
export async function getAppointmentStatusHistory(
  eventId: string,
): Promise<AppointmentStatusHistoryEntry[]> {
  await requireActionPermission("appointments.view");
  const supabase = createAdminClient();
  if (!supabase) return [];
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { data } = await queryAll(
    supabase
      .from("appointment_status_history")
      .select(
        `
      id,
      previous_status,
      new_status,
      reason,
      created_at,
      changed_by
    `,
      )
      .eq("organization_id", org.id)
      .eq("calendar_event_id", eventId)
      .order("created_at", { ascending: false })
      .order("id"),
  );

  const authorIds = [
    ...new Set((data ?? []).flatMap((row) => (row.changed_by ? [row.changed_by] : []))),
  ];
  const { data: authors, error: authorError } = authorIds.length
    ? await queryAll(
        supabase.from("profiles").select("id,full_name").in("id", authorIds).order("id"),
      )
    : { data: [], error: null };
  if (authorError) throw authorError;
  const authorNames = new Map((authors ?? []).map((author) => [author.id, author.full_name]));
  return (data ?? []).map((row) => ({
    id: row.id,
    previous_status: row.previous_status,
    new_status: row.new_status,
    reason: row.reason,
    created_at: row.created_at,
    changed_by_name: row.changed_by ? (authorNames.get(row.changed_by) ?? null) : null,
  }));
}

// ---------------------------------------------------------------------------
// GET — Estatísticas de agendamentos para dashboard
// ---------------------------------------------------------------------------
export async function getAppointmentStats(): Promise<{
  today: number;
  this_week: number;
  pending: number;
  completed_this_month: number;
  cancelled_this_month: number;
  no_show_this_month: number;
  revenue_this_month: number;
}> {
  await requireActionPermission("appointments.view");
  const supabase = createAdminClient();
  if (!supabase) throw new Error("Configuração indisponível");
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const now = new Date(),
    timeZone = await getOrganizationTimeZone();
  const today = businessDate(now, timeZone),
    todayStart = dayStartISO(today, timeZone),
    todayEnd = nextDayStartISO(today, timeZone);
  const weekday = new Date(today + "T00:00:00Z").getUTCDay();
  const weekDate = addCalendarDays(today, -weekday);
  const weekStart = dayStartISO(weekDate, timeZone),
    weekEnd = dayStartISO(addCalendarDays(weekDate, 7), timeZone);
  const { start: monthStart, end: monthEnd } = monthBounds(now, timeZone);

  // Hoje
  const { count: todayCount } = await supabase
    .from("calendar_events")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", org.id)
    .gte("start_at", todayStart)
    .lt("start_at", todayEnd)
    .neq("status", "cancelled");

  // Esta semana
  const { count: weekCount } = await supabase
    .from("calendar_events")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", org.id)
    .gte("start_at", weekStart)
    .lt("start_at", weekEnd)
    .neq("status", "cancelled");

  // Pendentes
  const { count: pendingCount } = await supabase
    .from("calendar_events")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", org.id)
    .in("status", ["scheduled", "confirmed"])
    .gte("start_at", now.toISOString());

  // Completados este mês
  const { count: completedCount } = await supabase
    .from("calendar_events")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", org.id)
    .eq("status", "completed")
    .gte("completed_at", monthStart)
    .lt("completed_at", monthEnd);

  // Cancelados este mês
  const { count: cancelledCount } = await supabase
    .from("calendar_events")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", org.id)
    .eq("status", "cancelled")
    .gte("cancelled_at", monthStart)
    .lt("cancelled_at", monthEnd);

  // No-show este mês
  const { count: noShowCount } = await supabase
    .from("calendar_events")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", org.id)
    .eq("status", "no_show")
    .gte("start_at", monthStart)
    .lt("start_at", monthEnd);

  // Receita este mês (soma de total_price dos completados)
  const { data: revenueData } = await queryAll(
    supabase
      .from("calendar_events")
      .select("total_price")
      .eq("organization_id", org.id)
      .eq("status", "completed")
      .gte("completed_at", monthStart)
      .lt("completed_at", monthEnd)
      .order("id"),
  );

  const revenueThisMonth = (revenueData ?? []).reduce(
    (sum, row) => sum + Number(row.total_price ?? 0),
    0,
  );

  return {
    today: todayCount ?? 0,
    this_week: weekCount ?? 0,
    pending: pendingCount ?? 0,
    completed_this_month: completedCount ?? 0,
    cancelled_this_month: cancelledCount ?? 0,
    no_show_this_month: noShowCount ?? 0,
    revenue_this_month: revenueThisMonth,
  };
}

function appointmentQuery(db: ReturnType<typeof requireAdminClient>, orgId: string) {
  return db
    .from("calendar_events")
    .select(
      `
    id,title,description,start_at,end_at,status,origin,total_price,notes,confirmed_at,cancelled_at,cancellation_reason,completed_at,
    barber:memberships!calendar_events_assigned_barber_id_fkey(profiles:user_id(full_name,avatar_url)),
    service:barber_services!calendar_events_barber_service_id_fkey(name,duration_minutes),
    customer:customers!calendar_events_customer_id_fkey(name,full_name,phone,email),
    creator:profiles!calendar_events_created_by_fkey(full_name)
  `,
    )
    .eq("organization_id", orgId)
    .eq("barber.organization_id", orgId)
    .eq("service.organization_id", orgId)
    .eq("customer.organization_id", orgId);
}
function toAppointment(
  row: QueryData<ReturnType<typeof appointmentQuery>>[number],
): AppointmentWithDetails {
  const barber = firstRelation(firstRelation(row.barber)?.profiles),
    service = firstRelation(row.service),
    customer = firstRelation(row.customer);
  return {
    event_id: row.id,
    title: row.title,
    description: row.description,
    start_at: row.start_at,
    end_at: row.end_at,
    status: row.status ?? "scheduled",
    origin: row.origin ?? "manual",
    total_price: row.total_price == null ? null : Number(row.total_price),
    notes: row.notes,
    confirmed_at: row.confirmed_at,
    cancelled_at: row.cancelled_at,
    cancellation_reason: row.cancellation_reason,
    completed_at: row.completed_at,
    barber_name: barber?.full_name ?? null,
    barber_avatar: barber?.avatar_url ?? null,
    service_name: service?.name ?? null,
    service_duration: service?.duration_minutes ?? null,
    customer_name: customer?.name ?? customer?.full_name ?? null,
    customer_phone: customer?.phone ?? null,
    customer_email: customer?.email ?? null,
    creator_name: firstRelation(row.creator)?.full_name ?? null,
  };
}
