"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { CalendarCheck } from "lucide-react";
import { saveCustomerMonthlyServiceUsage } from "../actions";
import type { summarizeCustomerServices } from "@/lib/customer-service-history";

type MonthlyUsage = ReturnType<typeof summarizeCustomerServices>["monthlyUsage"];

const controlClass = "mt-1 w-full rounded-lg border border-barber-border bg-barber-dark px-3 py-2 text-sm text-barber-white focus:border-barber-gold focus:outline-none focus:ring-1 focus:ring-barber-gold";

export function MonthlyServiceUsageForm({ customerId, usage }: { customerId: string; usage: MonthlyUsage }) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; error?: boolean } | null>(null);
  const month = new Intl.DateTimeFormat("pt-BR", {
    month: "long", year: "numeric", timeZone: "UTC",
  }).format(new Date(`${usage.month}T12:00:00Z`));

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setFeedback(null);
    try {
      const result = await saveCustomerMonthlyServiceUsage({
        ...usage,
        customerId,
        haircuts: Number(form.get("haircuts")),
        beards: Number(form.get("beards")),
      });
      if (result.error) {
        setFeedback({ message: result.error, error: true });
        return;
      }
      setFeedback({ message: "Uso do mês atualizado." });
      router.refresh();
    } catch {
      setFeedback({ message: "Não foi possível salvar o ajuste. Tente novamente.", error: true });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-3 rounded-xl border border-barber-border bg-barber-graphite p-6 shadow-sm">
      <div>
        <h2 className="flex items-center gap-2 text-base font-semibold text-barber-white">
          <CalendarCheck className="size-5 text-barber-gold" aria-hidden /> Uso do mês
        </h2>
        <p className="mt-1 text-sm text-barber-muted">{month} · Informe o total que o cliente já usou.</p>
      </div>
      <form key={`${usage.month}:${usage.revision}:${usage.haircuts}:${usage.beards}`} onSubmit={handleSubmit} className="space-y-4">
        <fieldset disabled={saving} className="grid gap-4 sm:grid-cols-2">
          <label className="text-sm font-medium text-barber-light">
            Cortes usados
            <input name="haircuts" type="number" min="0" max="10000" step="1" required
              defaultValue={usage.haircuts} className={controlClass} />
          </label>
          <label className="text-sm font-medium text-barber-light">
            Barbas usadas
            <input name="beards" type="number" min="0" max="10000" step="1" required
              defaultValue={usage.beards} className={controlClass} />
          </label>
        </fieldset>
        <p className="text-xs text-barber-muted">O ajuste corrige o contador do cliente. Novos atendimentos continuam somando.</p>
        <button type="submit" disabled={saving}
          className="rounded-lg bg-barber-gold px-4 py-2 text-sm font-semibold hover:bg-barber-gold/90 disabled:opacity-50">
          {saving ? "Salvando…" : "Salvar uso do mês"}
        </button>
      </form>
      {feedback && (
        <p role={feedback.error ? "alert" : "status"} className={feedback.error ? "text-sm text-red-300" : "text-sm text-barber-success"}>
          {feedback.message}
        </p>
      )}
    </section>
  );
}
