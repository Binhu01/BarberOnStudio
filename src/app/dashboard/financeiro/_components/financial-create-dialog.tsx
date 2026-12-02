"use client";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { createAccount, createPayable, createReceivable, getReceivableCustomers } from "../actions";
import { createAccountSchema, createPayableSchema, createReceivableSchema } from "../schemas";

type Kind = "account" | "receivable" | "payable";
const labels: Record<Kind, string> = {
  account: "Nova Conta",
  receivable: "Novo Recebível",
  payable: "Nova Despesa",
};
const descriptions: Record<Kind, string> = {
  account: "Cadastre uma conta para organizar os lançamentos financeiros.",
  receivable: "Registre um valor a receber. Ele ficará em aberto até o recebimento.",
  payable: "Registre uma despesa. Ela ficará em aberto até o pagamento.",
};
const inputClass =
  "mt-1 w-full min-w-0 rounded-lg border border-barber-border bg-barber-dark px-3 py-2 text-sm text-barber-white focus:border-barber-gold focus:outline-none";

export function FinancialCreateDialog({
  kind,
  customers = [],
}: {
  kind: Kind;
  customers?: { id: string; name: string }[];
}) {
  const router = useRouter(),
    id = useId(),
    trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false),
    [pending, setPending] = useState(false),
    [error, setError] = useState<string | null>(null);
  const [requestId, setRequestId] = useState("");
  const [today, setToday] = useState("");
  const [customerSearch, setCustomerSearch] = useState("");
  const [customerOptions, setCustomerOptions] = useState(customers);
  const [customerId, setCustomerId] = useState("");
  const [searching, setSearching] = useState(false);
  useEffect(() => {
    if (!open || kind !== "receivable" || !customerSearch.trim()) return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const options = await getReceivableCustomers(customerSearch);
        if (active) setCustomerOptions(options);
      } catch {
        if (active) setError("Não foi possível buscar os clientes. Tente novamente.");
      } finally {
        if (active) setSearching(false);
      }
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [customerSearch, kind, open]);
  function show() {
    const date = new Date();
    setToday(
      `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`,
    );
    setRequestId(crypto.randomUUID());
    setError(null);
    setCustomerSearch("");
    setCustomerId("");
    setCustomerOptions(customers);
    setSearching(false);
    setOpen(true);
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || (kind === "receivable" && searching)) return;
    const form = new FormData(event.currentTarget);
    const text = (key: string) => String(form.get(key) ?? "").trim();
    const raw =
      kind === "account"
        ? {
            request_id: requestId,
            name: text("name"),
            account_type: text("account_type"),
            institution_name: text("institution_name") || null,
            description: text("description") || null,
            opening_balance: Number(text("opening_balance")),
          }
        : {
            description: text("description"),
            original_amount: Number(text("original_amount")),
            issue_date: text("issue_date"),
            due_date: text("due_date"),
            ...(kind === "receivable"
              ? { customer_id: text("customer_id") }
              : { counterparty_name: text("counterparty_name") }),
          };
    const schema =
      kind === "account"
        ? createAccountSchema
        : kind === "receivable"
          ? createReceivableSchema
          : createPayableSchema;
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      setError(parsed.error.issues[0].message);
      return;
    }
    setPending(true);
    setError(null);
    try {
      const action = {
        account: createAccount,
        receivable: createReceivable,
        payable: createPayable,
      }[kind];
      const result = await action(parsed.data);
      if ("error" in result) {
        setError(result.error ?? "Não foi possível salvar.");
        return;
      }
      setOpen(false);
      router.refresh();
    } catch {
      setError("Não foi possível salvar. Confira os dados e tente novamente.");
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <button
        ref={trigger}
        type="button"
        onClick={show}
        className="inline-flex items-center gap-2 rounded-lg bg-barber-gold px-4 py-2 text-sm font-medium text-barber-dark hover:opacity-90"
      >
        <Plus className="h-4 w-4" />
        {labels[kind]}
      </button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!pending) setOpen(next);
        }}
      >
        <DialogContent
          finalFocus={trigger}
          showCloseButton={false}
          className="max-h-[calc(100dvh-2rem)] overflow-y-auto border border-barber-border bg-barber-graphite p-6 text-barber-white sm:max-w-lg"
        >
          <DialogTitle className="font-display text-lg font-semibold">{labels[kind]}</DialogTitle>
          <DialogDescription className="text-barber-muted">{descriptions[kind]}</DialogDescription>
          <form onSubmit={submit} aria-busy={pending}>
            <fieldset disabled={pending} className="min-w-0 space-y-4">
              {kind === "account" ? (
                <>
                  <div>
                    <label htmlFor={`${id}-name`}>Nome da conta *</label>
                    <input
                      id={`${id}-name`}
                      name="name"
                      required
                      maxLength={100}
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label htmlFor={`${id}-type`}>Tipo de conta *</label>
                    <select
                      id={`${id}-type`}
                      name="account_type"
                      className={inputClass}
                      defaultValue="bank_account"
                    >
                      <option value="bank_account">Conta Bancária</option>
                      <option value="cash">Caixa</option>
                      <option value="digital_wallet">Carteira Digital</option>
                      <option value="payment_account">Conta de Pagamento</option>
                      <option value="other">Outra</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor={`${id}-institution`}>Instituição</label>
                    <input
                      id={`${id}-institution`}
                      name="institution_name"
                      maxLength={100}
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label htmlFor={`${id}-opening`}>Saldo inicial (R$)</label>
                    <input
                      id={`${id}-opening`}
                      name="opening_balance"
                      type="number"
                      min="0"
                      step="0.01"
                      defaultValue="0"
                      inputMode="decimal"
                      className={inputClass}
                    />
                  </div>
                </>
              ) : (
                <>
                  {kind === "receivable" ? (
                    <div>
                      <label htmlFor={`${id}-customer-search`}>Buscar cliente</label>
                      <input
                        id={`${id}-customer-search`}
                        type="search"
                        placeholder="Digite o nome do cliente"
                        value={customerSearch}
                        className={inputClass}
                        onChange={(event) => {
                          const value = event.target.value;
                          setCustomerSearch(value);
                          setCustomerId("");
                          setError(null);
                          setCustomerOptions(value.trim() ? [] : customers);
                          setSearching(Boolean(value.trim()));
                        }}
                      />
                      <label htmlFor={`${id}-customer`}>Cliente *</label>
                      <select
                        id={`${id}-customer`}
                        name="customer_id"
                        required
                        value={customerId}
                        onChange={(event) => setCustomerId(event.target.value)}
                        disabled={searching}
                        className={inputClass}
                      >
                        <option value="" disabled>
                          Selecione um cliente
                        </option>
                        {customerOptions.map((customer) => (
                          <option key={customer.id} value={customer.id}>
                            {customer.name}
                          </option>
                        ))}
                      </select>
                      {searching && (
                        <p role="status" className="mt-1 text-xs text-barber-muted">
                          Buscando clientes…
                        </p>
                      )}
                      {!searching && customerOptions.length === 0 && (
                        <p className="mt-1 text-xs text-barber-muted">
                          {customerSearch.trim()
                            ? "Nenhum cliente encontrado. Tente outro nome."
                            : "Cadastre um cliente ativo antes de criar o recebível."}
                        </p>
                      )}
                    </div>
                  ) : (
                    <div>
                      <label htmlFor={`${id}-supplier`}>Fornecedor ou destinatário *</label>
                      <input
                        id={`${id}-supplier`}
                        name="counterparty_name"
                        required
                        maxLength={200}
                        className={inputClass}
                      />
                    </div>
                  )}
                  <div>
                    <label htmlFor={`${id}-amount`}>Valor (R$) *</label>
                    <input
                      id={`${id}-amount`}
                      name="original_amount"
                      type="number"
                      min="0.01"
                      step="0.01"
                      required
                      inputMode="decimal"
                      className={inputClass}
                    />
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor={`${id}-issue`}>Emissão *</label>
                      <input
                        id={`${id}-issue`}
                        name="issue_date"
                        type="date"
                        required
                        defaultValue={today}
                        className={inputClass}
                      />
                    </div>
                    <div>
                      <label htmlFor={`${id}-due`}>Vencimento *</label>
                      <input
                        id={`${id}-due`}
                        name="due_date"
                        type="date"
                        required
                        defaultValue={today}
                        className={inputClass}
                      />
                    </div>
                  </div>
                </>
              )}
              <div>
                <label htmlFor={`${id}-description`}>
                  Descrição{kind !== "account" ? " *" : ""}
                </label>
                <textarea
                  id={`${id}-description`}
                  name="description"
                  required={kind !== "account"}
                  rows={2}
                  maxLength={500}
                  className={inputClass}
                />
              </div>
              {error && (
                <p role="alert" className="text-sm text-red-400">
                  {error}
                </p>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="rounded-lg px-4 py-2 text-barber-muted hover:text-barber-white"
                >
                  Voltar
                </button>
                <button
                  type="submit"
                  disabled={pending || (kind === "receivable" && (searching || !customerId))}
                  className="inline-flex items-center gap-2 rounded-lg bg-barber-gold px-4 py-2 font-semibold text-barber-dark disabled:opacity-50"
                >
                  {pending && <Loader2 className="h-4 w-4 animate-spin" />}
                  {pending ? "Salvando..." : "Salvar"}
                </button>
              </div>
            </fieldset>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
