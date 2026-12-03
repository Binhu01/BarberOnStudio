"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

export function AccessControls() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return <div className="space-y-3">
    <div className="flex flex-wrap gap-3">
      <button disabled={pending} onClick={() => startTransition(() => router.refresh())}
        className="rounded-lg bg-barber-gold px-4 py-2 font-medium text-barber-dark disabled:opacity-50">
        {pending ? "Verificando…" : "Verificar acesso novamente"}
      </button>
      <button disabled={pending} onClick={() => startTransition(async () => {
        setError(null);
        try {
          const { error } = await createClient().auth.signOut();
          if (error) throw error;
          router.replace("/login");
        } catch { setError("Não foi possível sair. Tente novamente."); }
      })} className="rounded-lg border border-barber-border px-4 py-2 disabled:opacity-50">Sair da conta</button>
    </div>
    {error && <p role="alert" className="text-sm text-barber-error">{error}</p>}
  </div>;
}
