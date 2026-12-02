/**
 * BARBER-ON FASE 14 — Adaptador Mercado Pago para Billing SaaS
 *
 * Integração server-side com a API do Mercado Pago para gerenciamento de
 * assinaturas recorrentes da plataforma Barber-On. Esta integração é separada
 * da integração de pagamentos de clientes (Fase 12) — usa credenciais
 * próprias da Barber-On como merchant.
 *
 * Fluxo:
 * 1. Criar customer no MP (se não existir)
 * 2. Criar preapproval plan (mapeia subscription_plan_version)
 * 3. Criar preapproval (subscription) vinculada ao customer + plan
 * 4. Webhook recebe eventos de pagamento e atualiza status local
 */

import 'server-only';
import { requireExternalServices } from '@/lib/security/local-test-mode';
import { requireAdminClient } from '@/lib/supabase/admin';

// ============================================================================
// CONFIGURAÇÃO
// ============================================================================

const MP_BASE_URL = process.env.MP_SAAS_API_URL ?? "https://api.mercadopago.com";
const MP_ACCESS_TOKEN = process.env.MP_SAAS_ACCESS_TOKEN ?? "";

function requireToken(): string {
  if (!MP_ACCESS_TOKEN) {
    throw new Error("MP_SAAS_ACCESS_TOKEN não configurado no ambiente.");
  }
  return MP_ACCESS_TOKEN;
}

// ============================================================================
// TIPOS INTERNOS DA API MERCADO PAGO
// ============================================================================

interface MpCustomer {
  id: string;
  email: string;
  first_name?: string;
  last_name?: string;
}

interface MpPreapprovalPlan {
  id: string;
  reason: string;
  auto_recurring: {
    frequency: number;
    frequency_type: "months" | "days";
    transaction_amount: number;
    currency_id: string;
  };
}

interface MpPreapproval {
  id: string;
  payer_email: string;
  preapproval_plan_id?: string;
  reason: string;
  status: "pending" | "authorized" | "paused" | "cancelled";
  auto_recurring?: {
    frequency: number;
    frequency_type: string;
    transaction_amount: number;
    currency_id: string;
    start_date?: string;
    end_date?: string;
  };
  init_point?: string; // URL de checkout
  sandbox_init_point?: string;
}

interface MpPayment {
  id: number;
  status: "approved" | "pending" | "rejected" | "cancelled" | "refunded";
  transaction_amount: number;
  currency_id: string;
  date_approved: string | null;
  external_reference: string | null;
  metadata: Record<string, unknown>;
}

// ============================================================================
// HTTP HELPER
// ============================================================================

async function mpFetch<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  requireExternalServices();
  const token = requireToken();
  const url = `${MP_BASE_URL}${path}`;

  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...options.headers,
    },
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Mercado Pago API error ${res.status}: ${body}`);
  }

  // 204 No Content
  if (res.status === 204) return undefined as T;

  return res.json() as Promise<T>;
}

// ============================================================================
// CUSTOMER
// ============================================================================

/**
 * Busca ou cria um customer no Mercado Pago para a organização.
 * Retorna o external_customer_id.
 */
export async function getOrCreateMpCustomer(
  organizationId: string,
  email: string,
  name?: string,
): Promise<string> {
  const supabase = requireAdminClient();

  // Check existing billing_customer
  const { data: existing } = await supabase
    .from("billing_customers")
    .select("external_customer_id")
    .eq("organization_id", organizationId)
    .eq("provider", "mercadopago")
    .single();

  if (existing?.external_customer_id) {
    return existing.external_customer_id;
  }

  // Create on MP
  const [firstName, ...rest] = (name ?? "").split(" ");
  const lastName = rest.join(" ") || undefined;

  const customer = await mpFetch<MpCustomer>("/v1/customers", {
    method: "POST",
    body: JSON.stringify({
      email,
      first_name: firstName || undefined,
      last_name: lastName,
      description: `Barber-On Organization ${organizationId}`,
    }),
  });

  // Persist locally
  await supabase.from("billing_customers").insert({
    organization_id: organizationId,
    provider: "mercadopago",
    external_customer_id: customer.id,
    billing_email: email,
  });

  return customer.id;
}

// ============================================================================
// PREAPPROVAL PLAN (catálogo de planos no MP)
// ============================================================================

/**
 * Cria ou retorna um preapproval plan no Mercado Pago para uma versão de plano.
 * O external_plan_id é armazenado em subscription_plan_versions.
 */
export async function getOrCreateMpPlan(
  planVersionId: string,
  planName: string,
  monthlyPrice: number,
  currency: string = "BRL",
): Promise<string> {
  const supabase = requireAdminClient();

  // Check existing external_plan_id
  const { data: version } = await supabase
    .from("subscription_plan_versions")
    .select("external_plan_id")
    .eq("id", planVersionId)
    .single();

  if (version?.external_plan_id) {
    return version.external_plan_id;
  }

  // Create preapproval plan on MP
  const mpPlan = await mpFetch<MpPreapprovalPlan>("/preapproval_plans", {
    method: "POST",
    body: JSON.stringify({
      reason: `Barber-On - ${planName}`,
      auto_recurring: {
        frequency: 1,
        frequency_type: "months",
        transaction_amount: monthlyPrice,
        currency_id: currency,
      },
      back_url: `${process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000"}/dashboard/billing`,
    }),
  });

  // Store external_plan_id
  await supabase
    .from("subscription_plan_versions")
    .update({ external_plan_id: mpPlan.id })
    .eq("id", planVersionId);

  return mpPlan.id;
}

// ============================================================================
// SUBSCRIPTION (PREAPPROVAL)
// ============================================================================

/**
 * Cria uma assinatura recorrente no Mercado Pago.
 * Retorna a URL de checkout (init_point) para o usuário aprovar.
 */
export async function createMpSubscription(params: {
  organizationId: string;
  customerEmail: string;
  customerName?: string;
  planVersionId: string;
  planName: string;
  monthlyPrice: number;
  currency?: string;
  trialDays?: number;
}): Promise<{ subscriptionId: string; checkoutUrl: string }> {
  const customerId = await getOrCreateMpCustomer(
    params.organizationId,
    params.customerEmail,
    params.customerName,
  );

  const mpPlanId = await getOrCreateMpPlan(
    params.planVersionId,
    params.planName,
    params.monthlyPrice,
    params.currency,
  );

  // Calculate trial end date if applicable
  let startDate: string | undefined;
  if (params.trialDays && params.trialDays > 0) {
    const trialEnd = new Date();
    trialEnd.setDate(trialEnd.getDate() + params.trialDays);
    startDate = trialEnd.toISOString();
  }

  const preapproval = await mpFetch<MpPreapproval>("/preapproval", {
    method: "POST",
    body: JSON.stringify({
      payer_email: params.customerEmail,
      customer_id: customerId,
      preapproval_plan_id: mpPlanId,
      reason: `Barber-On - ${params.planName}`,
      external_reference: params.organizationId,
      auto_recurring: {
        frequency: 1,
        frequency_type: "months",
        transaction_amount: params.monthlyPrice,
        currency_id: params.currency ?? "BRL",
        ...(startDate ? { start_date: startDate } : {}),
      },
      back_url: `${process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000"}/dashboard/billing`,
    }),
  });

  const checkoutUrl = preapproval.init_point ?? preapproval.sandbox_init_point ?? "";

  return {
    subscriptionId: preapproval.id,
    checkoutUrl,
  };
}

/**
 * Cancela uma assinatura no Mercado Pago.
 */
export async function cancelMpSubscription(externalSubscriptionId: string): Promise<void> {
  await mpFetch(`/preapproval/${externalSubscriptionId}`, {
    method: "PUT",
    body: JSON.stringify({ status: "cancelled" }),
  });
}

/**
 * Pausa uma assinatura no Mercado Pago.
 */
export async function pauseMpSubscription(externalSubscriptionId: string): Promise<void> {
  await mpFetch(`/preapproval/${externalSubscriptionId}`, {
    method: "PUT",
    body: JSON.stringify({ status: "paused" }),
  });
}

/**
 * Reativa uma assinatura pausada no Mercado Pago.
 */
export async function resumeMpSubscription(externalSubscriptionId: string): Promise<void> {
  await mpFetch(`/preapproval/${externalSubscriptionId}`, {
    method: "PUT",
    body: JSON.stringify({ status: "authorized" }),
  });
}

// ============================================================================
// PAYMENT QUERY
// ============================================================================

/**
 * Busca detalhes de um pagamento no Mercado Pago.
 */
export async function getMpPayment(paymentId: string): Promise<MpPayment> {
  return mpFetch<MpPayment>(`/v1/payments/${paymentId}`);
}

// ============================================================================
// WEBHOOK VERIFICATION & PROCESSING
// ============================================================================

/**
 * Verifica a assinatura do webhook do Mercado Pago.
 */
/**
 * Processa evento de webhook do Mercado Pago.
 * Idempotente via event_id UNIQUE constraint.
 */
export async function processMpWebhookEvent(event: {id: string; type: string; data?:{id?:string}}): Promise<void> {
  const db=requireAdminClient();
  if(!event.data?.id) throw new Error('Missing resource ID');
  if(event.type==='payment') {
    const payment=await getMpPayment(event.data.id);
    if(!payment.external_reference) throw new Error('Missing organization reference');
    const {error}=await db.rpc('apply_saas_payment_event',{p_event_id:String(event.id),p_org_id:payment.external_reference,p_payment_id:String(payment.id),p_amount:payment.transaction_amount,p_currency:payment.currency_id,p_status:payment.status,p_paid_at:payment.date_approved});
    if(error) throw error;
  } else if(event.type==='subscription_preapproval') {
    const approval=await mpFetch<MpPreapproval>('/preapproval/'+encodeURIComponent(event.data.id));
    const {error}=await db.rpc('apply_saas_preapproval_event',{p_event_id:String(event.id),p_external_id:event.data.id,p_status:approval.status});
    if(error) throw error;
  }
}

// ============================================================================
// STATUS SYNC
// ============================================================================

/**
 * Sincroniza o status de uma assinatura com o Mercado Pago.
 * Usado para reconciliação quando webhooks são perdidos.
 */
export async function syncSubscriptionStatus(subscriptionId: string): Promise<void> {
  const supabase = requireAdminClient();
  const { data: sub, error: lookupError } = await supabase.from('subscriptions').select('external_subscription_id').eq('id', subscriptionId).single();
  if (lookupError) throw lookupError;
  if (!sub?.external_subscription_id) return;
  const preapproval = await mpFetch<MpPreapproval>('/preapproval/' + encodeURIComponent(sub.external_subscription_id));
  const { error } = await supabase.rpc('apply_saas_preapproval_event', {
    p_event_id: 'reconcile:' + crypto.randomUUID(), p_external_id: sub.external_subscription_id,
    p_status: preapproval.status, p_source: 'admin',
  });
  if (error) throw error;
}
