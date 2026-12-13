"use client";

import { useState, useTransition, type FormEvent } from "react";
import { ArrowRight, CheckCircle2 } from "lucide-react";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import type { LandingClubPlan } from "@/lib/club-on";
import { formatBRL } from "@/lib/currency";
import { submitClubRequest } from "../club-on-actions";

const actionClass = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-bo-blue px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-bo-blue-bright focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-bo-blue-bright disabled:opacity-70";
const fieldClass = "mt-1 min-h-11 w-full rounded-xl border border-bo-border bg-bo-black px-3 py-2 text-base text-bo-white focus-visible:outline-2 focus-visible:outline-bo-blue-bright";

function ClubPlanCard({ plan }: { plan: LandingClubPlan }) {
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [pending, startTransition] = useTransition();
  const price = formatBRL(plan.price);
  const gold = plan.name === "Club On Ouro";

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError("");
    startTransition(async () => {
      try {
        const result = await submitClubRequest(Object.fromEntries(form));
        if (result.ok) setSubmitted(true);
        else setError(result.error);
      } catch {
        setError("Não foi possível enviar. Confira sua conexão e tente novamente.");
      }
    });
  }

  return (
    <article className={`flex flex-col gap-6 rounded-2xl border bg-bo-card p-6 sm:p-8 ${gold ? "border-amber-300/35" : "border-slate-300/30"}`}>
      <div className="space-y-3">
        <h3 className={`font-display text-2xl font-bold ${gold ? "text-amber-200" : "text-slate-200"}`}>{plan.name}</h3>
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-display text-4xl font-bold tabular-nums">{price}</span>
          <span className="text-sm text-bo-gray">por mês</span>
        </p>
        <div className="space-y-1 text-sm leading-relaxed text-bo-gray">
          <p>Escolha uma opção por mês</p>
          <ul className="list-disc space-y-1 pl-5">
            {plan.packages.map(option => <li key={option.id}>{option.label}</li>)}
          </ul>
        </div>
      </div>
      <Dialog onOpenChange={open => { if (open) { setSubmitted(false); setError(""); } }}>
        <DialogTrigger disabled={pending} className={`${actionClass} mt-auto w-full`}>
          Solicitar contratação <ArrowRight aria-hidden className="size-4" />
        </DialogTrigger>
        <DialogContent className="max-h-[calc(100dvh-2rem)] gap-5 overflow-y-auto border border-bo-border bg-bo-card p-6 text-bo-white sm:max-w-md" showCloseButton={false}>
          {submitted ? (
            <>
              <CheckCircle2 className="size-8 text-emerald-400" aria-hidden />
              <DialogTitle className="text-xl font-bold">Solicitação recebida</DialogTitle>
              <DialogDescription className="text-bo-gray">A barbearia vai entrar em contato pelo telefone informado para combinar a contratação do {plan.name}.</DialogDescription>
              <DialogClose className={actionClass}>Concluir</DialogClose>
            </>
          ) : (
            <>
              <div className="space-y-2">
                <DialogTitle className="text-xl font-bold">Solicitar {plan.name}</DialogTitle>
                <DialogDescription className="text-bo-gray">{price} por mês. A barbearia usará seu telefone para confirmar os detalhes da contratação.</DialogDescription>
              </div>
              <form onSubmit={send} onChange={() => setError("")} className="grid gap-4">
                <input type="hidden" name="planId" value={plan.id} />
                <fieldset className="grid gap-2">
                  <legend className="mb-2 text-sm font-medium">Escolha seu pacote mensal</legend>
                  {plan.packages.map(option => (
                    <label key={option.id} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-bo-border px-3 py-2 text-sm has-checked:border-bo-blue-bright has-checked:bg-bo-blue/10">
                      <input className="size-4 shrink-0 accent-bo-blue" type="radio" name="packageId" value={option.id} required />
                      {option.label}
                    </label>
                  ))}
                </fieldset>
                <label className="text-sm font-medium">Nome
                  <input className={fieldClass} name="name" autoComplete="name" required minLength={2} maxLength={100} />
                </label>
                <label className="text-sm font-medium">Telefone / WhatsApp
                  <input className={fieldClass} name="phone" type="tel" autoComplete="tel" placeholder="(82) 99999-0000" required maxLength={30} />
                </label>
                {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
                <button type="submit" disabled={pending} className={actionClass}>{pending ? "Enviando…" : "Enviar solicitação"}</button>
                <DialogClose className="min-h-10 rounded-lg text-sm font-medium text-bo-gray hover:text-bo-white">Voltar</DialogClose>
              </form>
            </>
          )}
        </DialogContent>
      </Dialog>
    </article>
  );
}

export function LandingClubPlans({ plans }: { plans: LandingClubPlan[] }) {
  return (
    <section id="club-on" aria-labelledby="club-on-heading" className="scroll-mt-20 border-b border-bo-border/50 py-16 sm:py-20">
      <div className="mx-auto max-w-7xl space-y-7 px-6">
        <div className="space-y-2">
          <h2 id="club-on-heading" className="font-display text-4xl font-bold">Club On</h2>
          <p className="text-sm leading-relaxed text-bo-gray">Escolha um plano mensal e solicite a contratação com a barbearia.</p>
        </div>
        <div className="grid max-w-4xl gap-4 sm:grid-cols-2">
          {plans.map(plan => <ClubPlanCard key={plan.id} plan={plan} />)}
        </div>
      </div>
    </section>
  );
}
