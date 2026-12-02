
import Link from 'next/link';

import { connection } from "next/server";
import {
  MessageCircle,
  Send,
  AlertTriangle,
  CheckCircle2,
  Clock,
  TrendingUp,
} from "lucide-react";
import { getAutomationStats } from "./actions";

export default async function WhatsappCentralPage() {
  // Opt out of static prerendering — required when cacheComponents: true

  await connection();

  const stats = await getAutomationStats().catch(() => ({
    today_notifications: 0,
    today_sent: 0,
    today_delivered: 0,
    today_failed: 0,
    pending_queue: 0,
    active_rules_triggered: 0,
    completed_campaigns: 0,
    total_campaign_sends: 0,
  }));

  const kpis = [
    {
      label: "Notificações hoje",
      value: stats.today_notifications,
      icon: MessageCircle,
      color: "text-barber-gold",
      bg: "bg-barber-gold/10",
    },
    {
      label: "Enviadas hoje",
      value: stats.today_sent,
      icon: Send,
      color: "text-barber-success",
      bg: "bg-barber-success/10",
    },
    {
      label: "Entregues hoje",
      value: stats.today_delivered,
      icon: CheckCircle2,
      color: "text-barber-success",
      bg: "bg-barber-success/10",
    },
    {
      label: "Falhas hoje",
      value: stats.today_failed,
      icon: AlertTriangle,
      color: "text-barber-error",
      bg: "bg-barber-error/10",
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-barber-white">
          Central de Mensagens
        </h1>
        <p className="mt-1 text-sm text-barber-muted">
          Visão geral das notificações e automações WhatsApp
        </p>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {kpis.map((kpi) => (
          <div
            key={kpi.label}
            className="rounded-xl border border-barber-border bg-barber-graphite p-5 shadow-sm"
          >
            <div className="flex items-center gap-3">
              <div className={`flex h-10 w-10 items-center justify-center rounded-lg ${kpi.bg}`}>
                <kpi.icon className={`h-5 w-5 ${kpi.color}`} />
              </div>
              <div>
                <p className="text-2xl font-bold text-barber-white">{kpi.value}</p>
                <p className="text-xs text-barber-muted">{kpi.label}</p>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Secondary Stats */}
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <div className="rounded-xl border border-barber-border bg-barber-graphite p-4 text-center shadow-sm">
          <Clock className="mx-auto mb-2 h-5 w-5 text-barber-warning" />
          <p className="text-xl font-bold text-barber-white">{stats.pending_queue}</p>
          <p className="text-xs text-barber-muted">Na fila de envio</p>
        </div>
        <div className="rounded-xl border border-barber-border bg-barber-graphite p-4 text-center shadow-sm">
          <TrendingUp className="mx-auto mb-2 h-5 w-5 text-barber-gold" />
          <p className="text-xl font-bold text-barber-white">{stats.active_rules_triggered}</p>
          <p className="text-xs text-barber-muted">Regras ativas disparadas</p>
        </div>
        <div className="rounded-xl border border-barber-border bg-barber-graphite p-4 text-center shadow-sm">
          <CheckCircle2 className="mx-auto mb-2 h-5 w-5 text-barber-success" />
          <p className="text-xl font-bold text-barber-white">{stats.completed_campaigns}</p>
          <p className="text-xs text-barber-muted">Campanhas concluídas</p>
        </div>
        <div className="rounded-xl border border-barber-border bg-barber-graphite p-4 text-center shadow-sm">
          <Send className="mx-auto mb-2 h-5 w-5 text-barber-copper" />
          <p className="text-xl font-bold text-barber-white">{stats.total_campaign_sends}</p>
          <p className="text-xs text-barber-muted">Total envios campanhas</p>
        </div>
      </div>

      {/* Quick Actions */}
      <div className="rounded-xl border border-barber-border bg-barber-graphite p-6 shadow-sm">
        <h2 className="mb-4 font-display text-lg font-semibold text-barber-white">
          Ações Rápidas
        </h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <Link
            href="/dashboard/whatsapp/campanhas"
            className="flex items-center gap-3 rounded-lg border border-barber-border p-4 transition-colors hover:border-barber-gold/50 hover:bg-barber-dark/50"
          >
            <Send className="h-5 w-5 text-barber-gold" />
            <div>
              <p className="text-sm font-medium text-barber-white">Nova Campanha</p>
              <p className="text-xs text-barber-muted">
                Enviar mensagem em massa
              </p>
            </div>
          </Link>
          <Link
            href="/dashboard/whatsapp/lembretes"
            className="flex items-center gap-3 rounded-lg border border-barber-border p-4 transition-colors hover:border-barber-gold/50 hover:bg-barber-dark/50"
          >
            <Clock className="h-5 w-5 text-barber-gold" />
            <div>
              <p className="text-sm font-medium text-barber-white">Lembretes</p>
              <p className="text-xs text-barber-muted">
                Configurar lembretes automáticos
              </p>
            </div>
          </Link>
          <Link
            href="/dashboard/whatsapp/historico"
            className="flex items-center gap-3 rounded-lg border border-barber-border p-4 transition-colors hover:border-barber-gold/50 hover:bg-barber-dark/50"
          >
            <MessageCircle className="h-5 w-5 text-barber-muted" />
            <div>
              <p className="text-sm font-medium text-barber-white">Histórico</p>
              <p className="text-xs text-barber-muted">
                Ver todas as mensagens enviadas
              </p>
            </div>
          </Link>
        </div>
      </div>
    </div>
  );
}