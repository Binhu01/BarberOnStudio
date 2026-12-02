"use server";
import {requirePermission as requireActionPermission} from '@/lib/permissions';


import { createClient } from "@/lib/supabase/server";
import { getActiveOrganization } from '@/lib/organizations';

import { createInteractionSchema, type CreateInteractionInput } from "./interaction-schemas";

// Schemas and types are in ./interaction-schemas.ts (cannot export non-functions from "use server")

// ---------------------------------------------------------------------------
// Helper
// ---------------------------------------------------------------------------

async function getActiveOrgId(userId: string): Promise<string> {
  const active = await getActiveOrganization();
  if (!active || active.org.membership.user_id !== userId) throw new Error('Organização não encontrada');
  return active.org.id;
}

// ---------------------------------------------------------------------------
// Server Actions
// ---------------------------------------------------------------------------

/**
 * Fetch interactions for a customer or lead, ordered by most recent first.
 * Exactly one of customerId or leadId must be provided.
 */
export async function getInteractions(params: {
  customerId?: string;
  leadId?: string;
}) {
  await requireActionPermission("customers.view");
  const { customerId, leadId } = params;

  if (Boolean(customerId) === Boolean(leadId)) {
    return { error: "Exactly one of customerId or leadId must be provided" };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { error: "Not authenticated" };
  }

  const organizationId = await getActiveOrgId(user.id);

  let query = supabase
    .from("interactions")
    .select("*, profiles!interactions_created_by_fkey(full_name)")
    .eq("organization_id", organizationId)
    .order("occurred_at", { ascending: false });

  if (customerId) {
    query = query.eq("customer_id", customerId);
  } else {
    query = query.eq("lead_id", leadId!);
  }

  const { data, error } = await query;

  if (error) {
    return { error: error.message };
  }

  return { interactions: data };
}

/**
 * Create a new interaction linked to a customer or lead.
 */
export async function createInteraction(data: CreateInteractionInput) {
  await requireActionPermission("customers.create");
  const parsed = createInteractionSchema.safeParse(data);

  if (!parsed.success) {
    return { error: parsed.error.flatten() };
  }

  const { type, description, customerId, leadId, occurredAt } = parsed.data;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { error: "Not authenticated" };
  }

  const organizationId = await getActiveOrgId(user.id);

  // Verify the target customer/lead belongs to the org
  if (customerId) {
    const { data: customer } = await supabase
      .from("customers")
      .select("id")
      .eq("id", customerId)
      .eq("organization_id", organizationId)
      .maybeSingle();

    if (!customer) {
      return { error: "Customer not found or does not belong to your organization" };
    }
  } else {
    const { data: lead } = await supabase
      .from("leads")
      .select("id")
      .eq("id", leadId!)
      .eq("organization_id", organizationId)
      .maybeSingle();

    if (!lead) {
      return { error: "Lead not found or does not belong to your organization" };
    }
  }

  const { data: interaction, error } = await supabase
    .from("interactions")
    .insert({
      organization_id: organizationId,
      customer_id: customerId ?? null,
      lead_id: leadId ?? null,
      type,
      description,
      created_by: user.id,
      occurred_at: occurredAt ?? new Date().toISOString(),
    })
    .select()
    .single();

  if (error) {
    return { error: error.message };
  }

  return { interaction };
}

/**
 * Delete an interaction. Only the creator can delete it, and it must belong
 * to the user's active organization.
 */
export async function deleteInteraction(id: string) {
  await requireActionPermission("customers.delete");
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { error: "Not authenticated" };
  }

  const organizationId = await getActiveOrgId(user.id);

  // Verify the interaction belongs to the org and was created by this user
  const { data: existing } = await supabase
    .from("interactions")
    .select("id")
    .eq("id", id)
    .eq("organization_id", organizationId)
    .eq("created_by", user.id)
    .maybeSingle();

  if (!existing) {
    return { error: "Interaction not found or you do not have permission to delete it" };
  }

  const { error } = await supabase.from("interactions").delete().eq("id", id);

  if (error) {
    return { error: error.message };
  }

  return { success: true as const };
}