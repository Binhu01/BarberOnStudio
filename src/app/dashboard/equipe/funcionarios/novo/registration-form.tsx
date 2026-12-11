"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { registerBarber } from "../../actions";

const field = "w-full rounded-lg border border-barber-border bg-barber-dark px-3 py-2 text-sm text-barber-white focus:border-barber-gold focus:outline-none focus:ring-1 focus:ring-barber-gold";

export function BarberRegistrationForm() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const data = new FormData(event.currentTarget);
    const file = data.get("photo");
    if (file instanceof File && file.size > 900 * 1024) {
      setError("Escolha uma foto de até 900 KB.");
      return;
    }
    startTransition(async () => {
      try {
        const result = await registerBarber(data);
        if ("membershipId" in result) router.push(`/dashboard/equipe/funcionarios/${result.membershipId}`);
        else setError(result.error);
      } catch {
        setError("Não foi possível concluir o cadastro. Confira a lista de funcionários antes de tentar novamente.");
      }
    });
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <p className="text-sm text-barber-muted">O nome e a foto escolhida serão exibidos na página inicial enquanto o profissional estiver ativo.</p>
      <fieldset disabled={pending} className="grid gap-4 sm:grid-cols-2">
        <label className="space-y-1 text-sm font-medium text-barber-light sm:col-span-2">
          <span>Nome completo *</span>
          <input name="name" autoComplete="section-barber name" required minLength={2} maxLength={120} className={field} />
        </label>
        <label className="space-y-1 text-sm font-medium text-barber-light sm:col-span-2">
          <span>E-mail de contato *</span>
          <input name="email" type="email" autoComplete="section-barber email" required maxLength={254} className={field} />
        </label>
        <label className="space-y-1 text-sm font-medium text-barber-light">
          <span>Telefone profissional</span>
          <input name="phone" type="tel" autoComplete="section-barber tel" placeholder="(00) 90000-0000" maxLength={24} className={field} />
        </label>
        <label className="space-y-1 text-sm font-medium text-barber-light">
          <span>Data de entrada</span>
          <input name="startDate" type="date" className={field} />
        </label>
        <label className="space-y-1 text-sm font-medium text-barber-light sm:col-span-2">
          <span>Foto de perfil (opcional)</span>
          <input name="photo" type="file" accept="image/jpeg,image/png,image/webp" aria-describedby="barber-photo-help" className={`${field} file:mr-3 file:rounded file:border-0 file:bg-barber-gold/15 file:px-3 file:py-1 file:text-sm file:text-barber-light`} />
          <span id="barber-photo-help" className="block text-xs font-normal text-barber-muted">JPG, PNG ou WebP de até 900 KB.</span>
        </label>
      </fieldset>
      {error && <p role="alert" className="text-sm text-barber-error">{error}</p>}
      <button type="submit" disabled={pending} className="rounded-lg bg-barber-gold px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50">
        {pending ? "Cadastrando…" : "Cadastrar barbeiro"}
      </button>
    </form>
  );
}
