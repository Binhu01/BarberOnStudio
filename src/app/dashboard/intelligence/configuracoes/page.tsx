// This page uses dynamic server data

import { connection } from "next/server";
import Link from "next/link";
import { ArrowLeft, Settings, Shield, AlertTriangle } from "lucide-react";
import { getAiSettings, getAiUsageStats, updateAiSettings } from "../actions";
import { MutationForm } from "@/components/ui/mutation-form";
import { getActiveOrganization } from "@/lib/organizations";
import { checkPermission } from "@/lib/permissions";

export default async function AiConfiguracoesPage() {
  // Opt out of static prerendering — required when cacheComponents: true

  await connection();

  const [loadedSettings, usage, active] = await Promise.all([
    getAiSettings().catch(() => null),
    getAiUsageStats().catch(() => null),
    getActiveOrganization(),
  ]);

  const isAdmin = ["OWNER", "ADMIN"].includes(active?.org.membership.role ?? "") && await checkPermission("ai.manage");
  const settings = loadedSettings ?? {
    is_enabled: false, daily_limit: 50, max_tokens_per_request: 4096,
    max_tokens_per_message: 4096, allowed_roles: ["OWNER", "ADMIN", "MANAGER", "EMPLOYEE"], custom_instructions: "",
  };

  if (!isAdmin) {
    return (
      <div className="space-y-6">
        <Link
          href="/dashboard/intelligence"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-barber-muted transition-colors hover:text-barber-gold"
        >
          <ArrowLeft className="h-4 w-4" />
          Voltar
        </Link>
        <div className="rounded-xl border border-barber-error/20 bg-barber-error/10 p-8 text-center">
          <Shield className="mx-auto h-12 w-12 text-barber-error" />
          <h2 className="mt-4 font-display text-lg font-semibold text-barber-white">Acesso negado</h2>
          <p className="mt-2 text-sm text-barber-muted">
            Apenas proprietários e administradores podem acessar as configurações do Barber-On Intelligence.
          </p>
        </div>
      </div>
    );
  }

  async function handleUpdate(formData: FormData) {
    "use server";
    const enabled = formData.get("enabled") === "on";
    const dailyLimit = Number(formData.get("daily_limit")) || 50;
    const maxTokens = Number(formData.get("max_tokens_per_message")) || 4096;

    await updateAiSettings({
      is_enabled: enabled,
      daily_limit: dailyLimit,
      max_tokens_per_request: maxTokens,
    });
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center gap-3">
        <Link
          href="/dashboard/intelligence"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-barber-muted transition-colors hover:text-barber-gold"
        >
          <ArrowLeft className="h-4 w-4" />
          Voltar
        </Link>
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-barber-dark">
            <Settings className="h-3.5 w-3.5 text-barber-muted" />
          </div>
          <h1 className="font-display text-lg font-bold text-barber-white">Configurações da IA</h1>
        </div>
      </div>

      {/* Usage Stats */}
      {usage && (
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-barber-border bg-barber-graphite p-5 shadow-sm">
            <p className="text-xs font-medium uppercase tracking-wider text-barber-muted">Uso hoje</p>
            <p className="mt-1 font-display text-2xl font-bold text-barber-white">
              {usage.today_count ?? usage.today_requests}{" "}
              <span className="text-sm font-normal text-barber-muted">consultas</span>
            </p>
          </div>
          <div className="rounded-xl border border-barber-border bg-barber-graphite p-5 shadow-sm">
            <p className="text-xs font-medium uppercase tracking-wider text-barber-muted">Limite diário</p>
            <p className="mt-1 font-display text-2xl font-bold text-barber-white">
              {settings.daily_limit}{" "}
              <span className="text-sm font-normal text-barber-muted">consultas</span>
            </p>
          </div>
          <div className="rounded-xl border border-barber-border bg-barber-graphite p-5 shadow-sm">
            <p className="text-xs font-medium uppercase tracking-wider text-barber-muted">Total histórico</p>
            <p className="mt-1 font-display text-2xl font-bold text-barber-white">
              {usage.total_count ?? usage.month_requests}{" "}
              <span className="text-sm font-normal text-barber-muted">consultas</span>
            </p>
          </div>
        </div>
      )}

      {/* Settings Form */}
      <div className="rounded-xl border border-barber-border bg-barber-graphite p-6 shadow-sm">
        <h2 className="font-display text-lg font-semibold text-barber-white">Configurações gerais</h2>
        <p className="mt-1 text-xs text-barber-muted">
          Controle o comportamento e os limites do assistente de IA para toda a organização.
        </p>

        <MutationForm action={handleUpdate} submitLabel="Salvar configurações">
          {/* Enable/Disable */}
          <div className="flex items-start justify-between rounded-lg border border-barber-border p-4">
            <div>
              <label htmlFor="enabled" className="text-sm font-medium text-barber-white">
                Barber-On Intelligence ativo
              </label>
              <p className="mt-0.5 text-xs text-barber-muted">
                Quando desativado, nenhum membro poderá usar o assistente de IA.
              </p>
            </div>
            <input
              type="checkbox"
              id="enabled"
              name="enabled"
              defaultChecked={settings.is_enabled}
              className="mt-1 h-5 w-5 rounded border-barber-border text-barber-gold focus:ring-barber-gold"
            />
          </div>

          {/* Daily Limit */}
          <div>
            <label htmlFor="daily_limit" className="block text-sm font-medium text-barber-white">
              Limite diário de consultas por usuário
            </label>
            <p className="mt-0.5 text-xs text-barber-muted">
              Número máximo de mensagens que cada usuário pode enviar por dia.
            </p>
            <input
              type="number"
              id="daily_limit"
              name="daily_limit"
              defaultValue={settings.daily_limit}
              min={1}
              max={1000}
              className="mt-2 block w-40 rounded-lg border border-barber-border bg-barber-dark px-3 py-2 text-sm text-barber-white focus:border-barber-gold focus:outline-none focus:ring-1 focus:ring-barber-gold"
            />
          </div>

          {/* Max Tokens */}
          <div>
            <label htmlFor="max_tokens_per_message" className="block text-sm font-medium text-barber-white">
              Tokens máximos por resposta
            </label>
            <p className="mt-0.5 text-xs text-barber-muted">
              Limite de tokens na resposta da IA. Valores maiores permitem respostas mais longas.
            </p>
            <input
              type="number"
              id="max_tokens_per_message"
              name="max_tokens_per_message"
              defaultValue={settings.max_tokens_per_message ?? settings.max_tokens_per_request}
              min={256}
              max={16384}
              step={256}
              className="mt-2 block w-40 rounded-lg border border-barber-border bg-barber-dark px-3 py-2 text-sm text-barber-white focus:border-barber-gold focus:outline-none focus:ring-1 focus:ring-barber-gold"
            />
          </div>

          {/* Allowed Roles */}
          <fieldset disabled aria-describedby="ai-roles-unavailable">
            <legend className="text-sm font-medium text-barber-white">Papéis com acesso à IA</legend>
            <p id="ai-roles-unavailable" className="mt-0.5 text-xs text-barber-muted">
              Este ajuste está indisponível. O acesso segue as permissões da equipe.
            </p>
            <div className="mt-3 flex flex-wrap gap-4">
              {["OWNER", "ADMIN", "MANAGER", "EMPLOYEE"].map((role) => (
                <label key={role} className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    name="allowed_roles"
                    value={role}
                    defaultChecked={(settings.allowed_roles ?? ["OWNER", "ADMIN", "MANAGER", "EMPLOYEE"]).includes(role)}
                    className="h-4 w-4 rounded border-barber-border text-barber-gold focus:ring-barber-gold"
                  />
                  <span className="text-sm text-barber-white">{role}</span>
                </label>
              ))}
            </div>
          </fieldset>

          {/* Custom Instructions */}
          <div>
            <label htmlFor="custom_instructions" className="block text-sm font-medium text-barber-white">
              Instruções personalizadas
            </label>
            <p className="mt-0.5 text-xs text-barber-muted">
              Contexto adicional sobre a empresa para melhorar as respostas da IA.
            </p>
            <textarea
              disabled
              aria-describedby="ai-instructions-unavailable"
              id="custom_instructions"
              name="custom_instructions"
              defaultValue={settings.custom_instructions ?? ""}
              rows={3}
              placeholder="Ex: Somos uma distribuidora de alimentos orgânicos com foco em varejo..."
              className="mt-2 block w-full rounded-lg border border-barber-border bg-barber-dark px-3 py-2 text-sm text-barber-white placeholder:text-barber-muted/50 focus:border-barber-gold focus:outline-none focus:ring-1 focus:ring-barber-gold"
            />
          </div>

          <p id="ai-instructions-unavailable" className="text-xs text-barber-muted">Instruções personalizadas indisponíveis.</p>
        </MutationForm>
      </div>

      {/* Security Notice */}
      <div className="rounded-xl border border-barber-warning/20 bg-barber-warning/10 p-5">
        <div className="flex gap-3">
          <AlertTriangle className="h-5 w-5 shrink-0 text-barber-warning" />
          <div>
            <h3 className="text-sm font-semibold text-barber-white">Segurança e privacidade</h3>
            <ul className="mt-2 list-inside list-disc space-y-1 text-xs text-barber-muted">
              <li>A IA consulta apenas dados que o usuário tem permissão para acessar.</li>
              <li>Ferramentas de escrita (criar tarefas, etc.) retornam propostas — nada é criado automaticamente.</li>
              <li>Todas as conversas são registradas e auditáveis pela organização.</li>
              <li>O limite diário previne uso excessivo e custos inesperados.</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
