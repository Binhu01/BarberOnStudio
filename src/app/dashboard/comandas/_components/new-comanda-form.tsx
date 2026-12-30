"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createComanda } from "../actions";
import { searchCustomerOptions } from "../../clientes/actions";
import { Plus, User, Scissors } from "lucide-react";

export function NewComandaForm({
  professionals,
  history,
  canSelectCustomer,
  initialCustomer,
  appointment,
}: {
  professionals: { id: string; name: string }[];
  history: boolean;
  canSelectCustomer: boolean;
  initialCustomer: { id: string; name: string } | null;
  appointment: { id: string; assigned_barber_id: string | null; title: string } | null;
}) {
  const router = useRouter();
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [barberId, setBarberId] = useState(
    professionals.find(({ id }) => id === appointment?.assigned_barber_id)?.id ?? "",
  );
  const [notes, setNotes] = useState("");
  const [customer, setCustomer] = useState(initialCustomer);
  const [customerSearch, setCustomerSearch] = useState(initialCustomer?.name ?? "");
  const [searchResult, setSearchResult] = useState<{
    term: string;
    customers: Awaited<ReturnType<typeof searchCustomerOptions>>;
    failed?: boolean;
  } | null>(null);

  const term = customerSearch.trim();
  const searching = canSelectCustomer && !customer && term.length >= 2;
  const result = searchResult?.term === term ? searchResult : null;

  useEffect(() => {
    if (!searching) return;
    let current = true;
    const timer = setTimeout(async () => {
      try {
        const customers = await searchCustomerOptions(term);
        if (current) setSearchResult({ term, customers });
      } catch {
        if (current) setSearchResult({ term, customers: [], failed: true });
      }
    }, 250);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [searching, term]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (canSelectCustomer && term && !customer) {
      setError("Selecione um cliente da lista ou deixe o campo vazio.");
      return;
    }
    setIsCreating(true);
    setError(null);

    try {
      const response = await createComanda({
        assigned_barber_id: barberId || null,
        customer_id: customer?.id ?? null,
        appointment_id: appointment?.id ?? null,
        notes: notes || null,
      });
      if ("error" in response) {
        setError(response.error);
        return;
      }
      const { id } = response;
      setBarberId("");
      setNotes("");
      if (customer) router.push(`/dashboard/comandas/${id}`);
      else if (history) router.push("/dashboard/comandas");
      else router.refresh();
    } catch {
      setError("Conexão interrompida. Confira a lista de comandas antes de tentar novamente.");
    } finally {
      setIsCreating(false);
    }
  }

  return (
    <div className="rounded-xl border border-barber-border bg-barber-graphite p-5">
      <h2 className="mb-4 flex items-center gap-2 font-display text-lg font-bold text-barber-white">
        <Plus className="h-5 w-5 text-barber-gold" />
        Nova Comanda
      </h2>

      <form onSubmit={handleSubmit} className="space-y-4">
        {appointment && <p className="text-sm text-barber-muted">Agendamento vinculado · {appointment.title}</p>}
        {canSelectCustomer && (
          <div className="space-y-1.5">
            <label htmlFor="comanda-customer" className="flex items-center gap-1.5 text-sm font-medium text-barber-muted">
              <User className="h-3.5 w-3.5" aria-hidden />
              Cliente
            </label>
            <input
              id="comanda-customer"
              type="search"
              autoComplete="off"
              maxLength={160}
              readOnly={Boolean(appointment)}
              placeholder="Buscar pelo nome do cliente"
              value={customerSearch}
              onChange={(event) => {
                setCustomer(null);
                setCustomerSearch(event.target.value);
                setSearchResult(null);
                setError(null);
              }}
              className="w-full rounded-lg border border-barber-border bg-barber-dark px-3 py-2.5 text-sm text-barber-white focus:border-barber-gold focus:outline-none focus:ring-1 focus:ring-barber-gold"
            />
            {customer && <p className="text-xs text-barber-muted">Cliente selecionado</p>}
            {searching && (
              result?.customers.length ? (
                <ul aria-label="Clientes encontrados" className="max-h-48 overflow-y-auto rounded-lg border border-barber-border bg-barber-dark">
                  {result.customers.map((option) => (
                    <li key={option.id}>
                      <button type="button" className="flex w-full flex-wrap items-baseline justify-between gap-x-2 px-3 py-2 text-left text-sm text-barber-white hover:bg-barber-graphite focus:bg-barber-graphite"
                        onClick={() => {
                          setCustomer(option);
                          setCustomerSearch(option.name);
                          setError(null);
                        }}>
                        <span>{option.name}</span>
                        {option.phone && <span className="text-xs text-barber-muted">{option.phone}</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p role="status" className="text-xs text-barber-muted">
                  {!result ? "Buscando clientes…" : result.failed ? "Não foi possível buscar clientes. Tente novamente." : "Nenhum cliente encontrado."}
                </p>
              )
            )}
          </div>
        )}
        {/* Barber Selection */}
        <div className="space-y-1.5">
          <label
            htmlFor="comanda-professional"
            className="flex items-center gap-1.5 text-sm font-medium text-barber-muted"
          >
            <Scissors className="h-3.5 w-3.5" />
            Profissional
          </label>
          <select
            id="comanda-professional"
            value={barberId}
            onChange={(e) => setBarberId(e.target.value)}
            className="w-full rounded-lg border border-barber-border bg-barber-dark px-3 py-2.5 text-sm text-barber-white placeholder:text-barber-muted/50 focus:border-barber-gold focus:outline-none focus:ring-1 focus:ring-barber-gold"
          >
            <option value="">Sem profissional atribuído</option>
            {professionals.map((professional) => (
              <option key={professional.id} value={professional.id}>
                {professional.name}
              </option>
            ))}
          </select>
        </div>

        {/* Notes */}
        <div className="space-y-1.5">
          <label htmlFor="comanda-notes" className="text-sm font-medium text-barber-muted">
            Observações
          </label>
          <textarea
            maxLength={500}
            id="comanda-notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Preferências ou observações..."
            rows={2}
            className="w-full resize-none rounded-lg border border-barber-border bg-barber-dark px-3 py-2.5 text-sm text-barber-white placeholder:text-barber-muted/50 focus:border-barber-gold focus:outline-none focus:ring-1 focus:ring-barber-gold"
          />
        </div>

        {/* Error */}
        {error && <p role="alert" className="text-xs text-barber-error">{error}</p>}

        {/* Submit */}
        <button
          type="submit"
          disabled={isCreating}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-barber-gold px-4 py-2.5 text-sm font-semibold text-barber-dark transition-colors hover:bg-barber-copper disabled:opacity-50"
        >
          <Plus className="h-4 w-4" />
          {isCreating ? "Abrindo..." : "Abrir Comanda"}
        </button>
      </form>

      <p className="mt-3 text-center text-xs text-barber-muted">
        Adicione serviços e produtos após abrir a comanda
      </p>
    </div>
  );
}
