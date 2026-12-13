"use client";

import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Trash2, XCircle, CalendarClock, Loader2 } from "lucide-react";
import { changeAppointmentStatus, rescheduleAppointment } from "../actions";
import type { AppointmentStatus } from "../schemas";

interface AppointmentActionControlsProps {
  eventId: string;
  status: AppointmentStatus;
  startAt: string;
  endAt: string;
  variant: "compact" | "full";
}

export function AppointmentActionControls({
  eventId,
  status,
  startAt,
  endAt,
  variant,
}: AppointmentActionControlsProps) {
  const router = useRouter();
  const formId = useId();
  const cancelButton = useRef<HTMLButtonElement>(null);
  const rescheduleButton = useRef<HTMLButtonElement>(null);
  const [showReschedule, setShowReschedule] = useState(false);
  const [showCancelConfirm, setShowCancelConfirm] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [newStartAt, setNewStartAt] = useState("");
  const [newEndAt, setNewEndAt] = useState("");
  const [rescheduleReason, setRescheduleReason] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canCancel = ["scheduled", "confirmed", "arrived", "in_progress"].includes(status);
  const canReschedule = ["scheduled", "confirmed", "arrived"].includes(status);
  if (!canCancel && !canReschedule) return null;

  function openReschedule() {
    const start = new Date(startAt);
    const end = new Date(endAt);
    const fmt = (d: Date) => {
      const pad = (n: number) => String(n).padStart(2, "0");
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    };
    setNewStartAt(fmt(start));
    setNewEndAt(fmt(end));
    setRescheduleReason("");
    setError(null);
    setShowReschedule(true);
  }

  function openCancel() {
    setCancelReason("");
    setError(null);
    setShowCancelConfirm(true);
  }

  async function handleCancel() {
    if (!cancelReason.trim()) {
      setError("Informe o motivo do cancelamento.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await changeAppointmentStatus({
        event_id: eventId,
        new_status: "cancelled",
        reason: cancelReason.trim(),
      });
      setShowCancelConfirm(false);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao cancelar.");
    } finally {
      setLoading(false);
    }
  }

  async function handleReschedule() {
    if (!newStartAt || !newEndAt) {
      setError("Informe a nova data e horário.");
      return;
    }
    const start = new Date(newStartAt);
    const end = new Date(newEndAt);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      setError("Informe uma data e horário válidos.");
      return;
    }
    if (start >= end) {
      setError("O início deve ser anterior ao término.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const result = await rescheduleAppointment({
        event_id: eventId,
        new_start_at: start.toISOString(),
        new_end_at: end.toISOString(),
        reason: rescheduleReason.trim() || undefined,
      });
      if ("error" in result) {
        setError(result.error);
        return;
      }
      setShowReschedule(false);
      router.refresh();
    } catch {
      setError("Não foi possível remarcar o agendamento. Tente novamente.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      {/* Inline action buttons */}
      <div className={variant === "compact" ? "flex items-center gap-1" : "flex flex-wrap gap-2"}>
        {canReschedule && (
          <button
            ref={rescheduleButton}
            type="button"
            onClick={openReschedule}
            aria-label="Remarcar agendamento"
            title="Remarcar"
            className={
              variant === "compact"
                ? "rounded-lg p-1.5 text-barber-muted transition-colors hover:bg-blue-500/10 hover:text-blue-400"
                : "inline-flex items-center gap-1.5 rounded-lg border border-blue-500/30 bg-blue-500/10 px-3 py-2 text-xs font-medium text-blue-400 hover:bg-blue-500/20"
            }
          >
            <CalendarClock className="h-3.5 w-3.5" />
            {variant === "full" && "Remarcar"}
          </button>
        )}
        {canCancel && (
          <button
            ref={cancelButton}
            type="button"
            onClick={openCancel}
            aria-label="Cancelar agendamento"
            title="Cancelar"
            className={
              variant === "compact"
                ? "rounded-lg p-1.5 text-barber-muted transition-colors hover:bg-red-500/10 hover:text-red-400"
                : "inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-400 hover:bg-red-500/20"
            }
          >
            {variant === "compact" ? (
              <Trash2 className="h-3.5 w-3.5" />
            ) : (
              <>
                <XCircle className="h-3.5 w-3.5" />
                Cancelar agendamento
              </>
            )}
          </button>
        )}
      </div>

      {/* Cancel Modal */}
      <Dialog
        open={showCancelConfirm}
        onOpenChange={(open) => {
          if (!loading) setShowCancelConfirm(open);
        }}
      >
        <DialogContent
          finalFocus={cancelButton}
          showCloseButton={false}
          className="max-h-[calc(100dvh-2rem)] gap-0 overflow-y-auto border border-barber-border bg-barber-graphite p-6 text-barber-white shadow-2xl sm:max-w-md"
        >
          <DialogTitle className="font-display text-lg font-semibold text-barber-white">
            Cancelar agendamento
          </DialogTitle>
          <DialogDescription className="mt-1 text-sm text-barber-muted">
            O agendamento será marcado como cancelado e o horário ficará disponível.
          </DialogDescription>
          <div className="mt-4">
            <label
              htmlFor={`${formId}-cancel-reason`}
              className="mb-1.5 block text-xs font-medium text-barber-muted"
            >
              Motivo do cancelamento *
            </label>
            <textarea
              id={`${formId}-cancel-reason`}
              maxLength={500}
              disabled={loading}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Ex: Cliente desistiu, pediu para cancelar..."
              rows={3}
              className="w-full rounded-lg border border-barber-border bg-barber-dark p-3 text-sm text-barber-white placeholder:text-barber-muted/50 focus:border-barber-gold focus:outline-none focus:ring-1 focus:ring-barber-gold"
            />
          </div>
          {error && (
            <div
              role="alert"
              className="mt-3 rounded-lg border border-red-500/30 bg-red-500/10 p-2 text-xs text-red-400"
            >
              {error}
            </div>
          )}
          <div className="mt-6 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCancelConfirm(false)}
              disabled={loading}
              className="rounded-lg px-4 py-2 text-sm font-medium text-barber-muted transition-colors hover:text-barber-white"
            >
              Voltar
            </button>
            <button
              type="button"
              onClick={handleCancel}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-50"
            >
              {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Confirmar cancelamento
            </button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Reschedule Modal */}
      <Dialog
        open={showReschedule}
        onOpenChange={(open) => {
          if (!loading) setShowReschedule(open);
        }}
      >
        <DialogContent
          finalFocus={rescheduleButton}
          showCloseButton={false}
          className="max-h-[calc(100dvh-2rem)] gap-0 overflow-y-auto border border-barber-border bg-barber-graphite p-6 text-barber-white shadow-2xl sm:max-w-md"
        >
          <DialogTitle className="font-display text-lg font-semibold text-barber-white">
            Remarcar agendamento
          </DialogTitle>
          <DialogDescription className="mt-1 text-sm text-barber-muted">
            O horário deste agendamento será atualizado e a alteração ficará registrada no
            histórico.
          </DialogDescription>
          <div className="mt-4 space-y-3">
            <div>
              <label
                htmlFor={`${formId}-new-start`}
                className="mb-1.5 block text-xs font-medium text-barber-muted"
              >
                Nova data e horário de início *
              </label>
              <input
                id={`${formId}-new-start`}
                type="datetime-local"
                value={newStartAt}
                onChange={(e) => setNewStartAt(e.target.value)}
                className="w-full rounded-lg border border-barber-border bg-barber-dark p-3 text-sm text-barber-white focus:border-barber-gold focus:outline-none focus:ring-1 focus:ring-barber-gold"
              />
            </div>
            <div>
              <label
                htmlFor={`${formId}-new-end`}
                className="mb-1.5 block text-xs font-medium text-barber-muted"
              >
                Nova data e horário de término *
              </label>
              <input
                id={`${formId}-new-end`}
                type="datetime-local"
                value={newEndAt}
                onChange={(e) => setNewEndAt(e.target.value)}
                className="w-full rounded-lg border border-barber-border bg-barber-dark p-3 text-sm text-barber-white focus:border-barber-gold focus:outline-none focus:ring-1 focus:ring-barber-gold"
              />
            </div>
            <div>
              <label
                htmlFor={`${formId}-reschedule-reason`}
                className="mb-1.5 block text-xs font-medium text-barber-muted"
              >
                Motivo da remarcação (opcional)
              </label>
              <textarea
                id={`${formId}-reschedule-reason`}
                maxLength={500}
                value={rescheduleReason}
                onChange={(e) => setRescheduleReason(e.target.value)}
                placeholder="Ex: Cliente pediu para trocar de horário..."
                rows={2}
                className="w-full rounded-lg border border-barber-border bg-barber-dark p-3 text-sm text-barber-white placeholder:text-barber-muted/50 focus:border-barber-gold focus:outline-none focus:ring-1 focus:ring-barber-gold"
              />
            </div>
          </div>
          {error && (
            <div
              role="alert"
              className="mt-3 rounded-lg border border-red-500/30 bg-red-500/10 p-2 text-xs text-red-400"
            >
              {error}
            </div>
          )}
          <div className="mt-6 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowReschedule(false)}
              disabled={loading}
              className="rounded-lg px-4 py-2 text-sm font-medium text-barber-muted transition-colors hover:text-barber-white"
            >
              Voltar
            </button>
            <button
              type="button"
              onClick={handleReschedule}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg bg-barber-gold px-4 py-2 text-sm font-semibold text-barber-dark transition-colors hover:bg-barber-copper disabled:opacity-50"
            >
              {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Confirmar remarcação
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
