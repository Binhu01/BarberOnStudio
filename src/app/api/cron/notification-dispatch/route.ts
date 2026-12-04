import { getSupabaseSecretKey } from "@/lib/supabase/secret-key";

import { getErrorMessage } from '@/lib/error-message';
import { NextResponse } from "next/server";
import { connection } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { processNotificationLog } from "@/lib/notifications/whatsapp-sender";
import { createModuleLogger } from "@/lib/observability/logger";
import { isLocalFunctionalTest } from "@/lib/security/local-test-mode";

const logger = createModuleLogger("cron:notification-dispatch");
export const maxDuration = 60;

// This route uses dynamic server data

// =============================================================================
// CRON JOB: Processar fila de notification_logs e enviar mensagens
// Endpoint: /api/cron/notification-dispatch
// Método: GET ou POST
// Auth: Bearer token via CRON_SECRET env var
// Operação contínua: Supabase Cron. A chamada diária do Vercel é redundante.
// =============================================================================

async function verifyCronAuth(request: Request): Promise<boolean> {
  const authHeader = request.headers.get("authorization");
  const cronSecret = process.env.CRON_SECRET;

  if (!cronSecret) {
    return false;
  }

  return authHeader === `Bearer ${cronSecret}`;
}

export async function GET(request: Request) {
  await connection();
  return handleDispatch(request);
}

export async function POST(request: Request) {
  await connection();
  return handleDispatch(request);
}

async function handleDispatch(request: Request) {
  const isAuthorized = await verifyCronAuth(request);
  if (!isAuthorized) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (isLocalFunctionalTest()) {
    return NextResponse.json({ error: "Envios externos desativados no ambiente de testes" }, { status: 409 });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseServiceKey = getSupabaseSecretKey();

  if (!supabaseUrl || !supabaseServiceKey) {
    return NextResponse.json(
      { error: "Missing Supabase credentials" },
      { status: 500 }
    );
  }

  const supabase = createClient(supabaseUrl, supabaseServiceKey);

  try {
    logger.info("Notification dispatch started");

    const {data:queued,error:enqueueError}=await supabase.rpc("enqueue_whatsapp_transactional_notices");
    if (enqueueError) throw enqueueError;

    // Buscar notificações pendentes na fila (queued ou failed com retries restantes)
    const {data:pendingLogs,error:queryError}=await supabase.rpc('get_dispatch_candidates',{p_limit:12});

    if (queryError) throw queryError;

    let sent = 0;
    let failed = 0;
    let skipped = 0;
    let previousWhatsappSend = 0;
    const deadline = Date.now() + 38_000;

    for (const logEntry of pendingLogs ?? []) {
      if (Date.now() >= deadline) {
        skipped = (pendingLogs?.length ?? 0) - sent - failed;
        break;
      }
      if (logEntry.channel === "whatsapp") {
        const pause = previousWhatsappSend + 2000 - Date.now();
        if (pause > 0) await new Promise((resolve) => setTimeout(resolve, pause));
        previousWhatsappSend = Date.now();
      }

      const result = await processNotificationLog(supabase, logEntry);

      if (result.success) {
        sent++;
      } else {
        failed++;
      }
    }

    logger.info("Notification dispatch completed", {
      total_pending: pendingLogs?.length ?? 0,
      queued_whatsapp: queued ?? 0,
      sent,
      failed,
      skipped,
    });

    return NextResponse.json({
      success: true,
      processed_at: new Date().toISOString(),
      total_pending: pendingLogs?.length ?? 0,
      queued_whatsapp: queued ?? 0,
      sent,
      failed,
      skipped,
    });
  } catch (error) {
    logger.fatal("Notification dispatch failed", error instanceof Error ? error : new Error(String(error)));
    return NextResponse.json(
      {
        error: "Internal server error",
        message: error instanceof Error ? getErrorMessage(error) : String(error),
      },
      { status: 500 }
    );
  }
}
