// =============================================================================
// Barber-On Studio — Health Check Endpoint
// =============================================================================
// Usado por Uptime Robot, Vercel probes, ou dashboards internos.
// Retorna status dos serviços críticos: DB, Auth, APIs externas.
// =============================================================================

import { connection } from "next/server";
import { requireAdminClient } from "@/lib/supabase/admin";
import { getSupabasePublicKey } from "@/lib/supabase/public-key";

type ServiceStatus = { status: "up" | "down" | "slow"; latency_ms: number };

interface HealthCheckResult {
  status: "healthy" | "degraded" | "unhealthy";
  timestamp: string;
  uptime_seconds: number;
  checks: Record<string, ServiceStatus>;
  version?: string;
}

const startTime = Date.now();

async function checkService(probe: () => Promise<boolean>): Promise<ServiceStatus> {
  const start = Date.now();
  let up = false;
  try {
    up = await probe();
  } catch {
    // The public response reports availability without internal error details.
  }
  const latency = Date.now() - start;
  return { status: !up ? "down" : latency > 1000 ? "slow" : "up", latency_ms: latency };
}

async function probeDatabase() {
  const { error } = await requireAdminClient().from("organizations").select("id").limit(1)
    .abortSignal(AbortSignal.timeout(3000));
  return !error;
}

async function probeAuth() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!url) return false;
  const response = await fetch(new URL("/auth/v1/health", url), {
    headers: { apikey: getSupabasePublicKey() },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(3000),
  });
  return response.ok;
}

export async function GET(request: Request): Promise<Response> {
  await connection();

  // Opcional: proteger com token para evitar exposição pública
  const authHeader = request.headers.get("authorization");
  const expectedToken = process.env.HEALTH_CHECK_TOKEN;

  if (expectedToken && authHeader !== `Bearer ${expectedToken}`) {
    // Se token configurado mas não fornecido, retornar apenas status básico
    return Response.json({ status: "ok" }, { status: 200 });
  }

  // Executar checks em paralelo
  const [dbCheck, authCheck] = await Promise.all([
    checkService(probeDatabase),
    checkService(probeAuth),
  ]);

  // Determinar status geral
  const checks = { database: dbCheck, auth: authCheck };
  const hasDown = Object.values(checks).some(c => c.status === "down");
  const hasSlow = Object.values(checks).some(c => c.status === "slow");

  let overallStatus: HealthCheckResult["status"] = "healthy";
  if (hasDown) overallStatus = "unhealthy";
  else if (hasSlow) overallStatus = "degraded";

  const result: HealthCheckResult = {
    status: overallStatus,
    timestamp: new Date().toISOString(),
    uptime_seconds: Math.floor((Date.now() - startTime) / 1000),
    checks,
    version: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? "dev",
  };

  const httpStatus = overallStatus === "unhealthy" ? 503 : 200;

  return Response.json(result, {
    status: httpStatus,
    headers: {
      "Cache-Control": "no-store, no-cache, must-revalidate",
    },
  });
}
