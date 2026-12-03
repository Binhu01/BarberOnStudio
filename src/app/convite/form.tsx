"use client";
import { useActionState } from "react";
import { acceptInvitation } from "./actions";

export function InvitationForm() {
  const [result, action, pending] = useActionState(async (_previous: { error: string } | null, data: FormData) => acceptInvitation(data), null);
  return <form action={action} className="space-y-4">
    <label className="block">Código do convite<input name="code" required minLength={32} maxLength={256} autoComplete="off"
      className="mt-2 block w-full rounded-lg border border-barber-border bg-barber-dark p-3"/></label>
    {result && <p role="alert" className="text-sm text-barber-error">{result.error}</p>}
    <button disabled={pending} className="rounded-lg bg-barber-gold px-4 py-2 text-barber-dark">{pending ? "Verificando…" : "Aceitar convite"}</button>
  </form>;
}
