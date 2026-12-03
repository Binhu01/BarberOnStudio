"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "./dialog";

type Mutation = (data: FormData) => Promise<void | { token?: string; error?: string }>;
const buttonClass = "rounded-lg bg-barber-gold px-4 py-2 text-sm font-medium text-white disabled:opacity-50";

export function MutationForm({ action, children, submitLabel = "Salvar", onSuccess }: {
  action: Mutation; children?: React.ReactNode; submitLabel?: string; onSuccess?: () => void;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const [token, setToken] = useState("");
  return <form className="space-y-4" action={async (data) => {
    setPending(true); setError(""); setSuccess(false); setToken("");
    try {
      const result = await action(data);
      if (result?.error) { setError(result.error); return; }
      setToken(result?.token ?? ""); setSuccess(true);
      router.refresh(); onSuccess?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível concluir a operação.");
    } finally { setPending(false); }
  }}>
    {error && <p role="alert" className="text-sm text-barber-error">{error}</p>}
    {success && <p role="status" className="text-sm text-barber-success">Operação concluída.</p>}
    {token && <label className="block text-sm">Código do convite (exibido apenas agora)
      <input aria-label="Código do convite" readOnly value={token} className="mt-2 w-full rounded border border-barber-border bg-barber-dark p-2 text-barber-white" />
    </label>}
    {children}
    <button type="submit" disabled={pending} className={buttonClass}>{pending ? "Salvando..." : submitLabel}</button>
  </form>;
}

export function ActionDialog({ label, title = label, action, children, submitLabel = "Salvar" }: {
  label: string; title?: string; action: Mutation; children?: React.ReactNode; submitLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className={buttonClass} onClick={() => setOpen(true)}>{label}</button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[85vh] overflow-y-auto bg-barber-graphite text-barber-white sm:max-w-lg">
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>Revise os dados e confirme a operação.</DialogDescription>
        <MutationForm action={action} submitLabel={submitLabel} onSuccess={() => setOpen(false)}>{children}</MutationForm>
      </DialogContent>
    </Dialog>
  </>;
}
