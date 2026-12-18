"use client";

import { useState } from "react";
import { Package, Scissors } from "lucide-react";
import { formatBRL } from "@/lib/currency";
import { MAX_SALE_AMOUNT, MAX_SALE_ITEMS, MAX_SALE_QUANTITY, saleLineGrossCents, saleMoneySchema } from "@/lib/sales-validation";

type ItemType = "service" | "product";
type CatalogItem = { id: string; name: string; price: number; duration?: number };
export type Catalog = { services: CatalogItem[]; products: CatalogItem[] };
export type CatalogSelection = { id: string; type: ItemType; quantity: number; unit_price?: number };
type SelectionInput = { quantity: string; price?: string };

const tabs = [
  { value: "service", label: "Serviços", icon: Scissors },
  { value: "product", label: "Produtos", icon: Package },
] as const;

export function ComandaCatalogPicker({ catalog, busy, canChangeProductPrice, onAdd }: {
  catalog: Catalog;
  busy: boolean;
  canChangeProductPrice: boolean;
  onAdd: (items: CatalogSelection[]) => Promise<boolean>;
}) {
  const [type, setType] = useState<ItemType>("service");
  const [search, setSearch] = useState("");
  const [inputs, setInputs] = useState<Partial<Record<string, SelectionInput>>>({});
  const entries = [
    ...catalog.services.map(item => ({ ...item, type: "service" as const })),
    ...catalog.products.map(item => ({ ...item, type: "product" as const })),
  ];
  const selected = entries.flatMap(item => {
    const input = inputs[`${item.type}:${item.id}`];
    return input ? [{ ...item, input }] : [];
  });
  const selections = selected.map(({ id, type, input }) => ({
    id, type, quantity: Number(input.quantity),
    unit_price: canChangeProductPrice && type === "product" && input.price ? Number(input.price) : undefined,
  }));
  const total = selected.reduce((sum, item, index) => {
    const selection = selections[index];
    return sum + saleLineGrossCents(selection.quantity || 0, selection.unit_price ?? item.price);
  }, 0) / 100;
  const invalid = selections.some(({ quantity, unit_price }) =>
    !Number.isInteger(quantity) || quantity < 1 || quantity > MAX_SALE_QUANTITY ||
    (unit_price !== undefined && !saleMoneySchema.safeParse(unit_price).success));
  const keyword = search.trim().toLocaleLowerCase("pt-BR");
  const filtered = entries.filter(item => item.type === type && item.name.toLocaleLowerCase("pt-BR").includes(keyword));

  return (
    <form className="space-y-3" onSubmit={async event => {
      event.preventDefault();
      if (busy || invalid || !selections.length) return;
      if (await onAdd(selections)) setInputs({});
    }}>
      <fieldset disabled={busy} className="min-w-0 space-y-3 disabled:opacity-60">
        <div role="group" aria-label="Catálogo da comanda" className="flex gap-2">
          {tabs.map(({ value, label, icon: Icon }) => (
            <button key={value} type="button" aria-pressed={type === value}
              onClick={() => { setType(value); setSearch(""); }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium ${type === value ? "bg-barber-gold/10 text-barber-gold" : "text-barber-muted hover:text-barber-white"}`}>
              <Icon className="size-4" aria-hidden />
              {label}
            </button>
          ))}
        </div>
        <input type="search" aria-label={type === "service" ? "Buscar serviços" : "Buscar produtos"}
          placeholder={type === "service" ? "Buscar serviços…" : "Buscar produtos…"}
          value={search} onChange={event => setSearch(event.target.value)}
          className="w-full rounded-lg border border-barber-border bg-barber-dark px-3 py-2 text-sm text-barber-white" />
        {filtered.length ? (
          <ul className="max-h-72 divide-y divide-barber-border overflow-y-auto rounded-lg border border-barber-border bg-barber-dark">
            {filtered.map(item => {
              const key = `${item.type}:${item.id}`;
              const input = inputs[key];
              return (
                <li key={key} className="px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-sm text-barber-white">
                    <input type="checkbox" aria-label={item.name} checked={!!input} disabled={!input && selected.length >= MAX_SALE_ITEMS}
                      className="size-4 shrink-0 accent-bo-blue"
                      onChange={event => {
                        const next = { ...inputs };
                        if (event.target.checked) next[key] = { quantity: "1" };
                        else delete next[key];
                        setInputs(next);
                      }} />
                    <span className="min-w-0 break-words">
                      <span className="block font-medium">{item.name}</span>
                      <span className="text-xs text-barber-muted">{formatBRL(item.price)}{item.duration && ` · ${item.duration} min`}</span>
                    </span>
                  </label>
                  {input && (
                    <input aria-label={`Quantidade de ${item.name}`} type="number" min={1} max={MAX_SALE_QUANTITY} required
                      className="w-16 rounded-md border border-barber-border bg-barber-graphite px-2 py-1 text-sm text-barber-white"
                      value={input.quantity}
                      onChange={event => setInputs({ ...inputs, [key]: { ...input, quantity: event.target.value } })} />
                  )}
                  </div>
                  {input && item.type === "product" && canChangeProductPrice && (
                    <label className="ml-6 mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-barber-muted">
                      Preço unitário nesta comanda (R$)
                      <input aria-label={`Preço unitário de ${item.name}`} type="number" inputMode="decimal"
                        min={0} max={MAX_SALE_AMOUNT} step="0.01"
                        className="w-24 rounded-md border border-barber-border bg-barber-graphite px-2 py-1 text-sm text-barber-white"
                        value={input.price ?? String(item.price)} placeholder={String(item.price)}
                        onChange={event => setInputs({ ...inputs, [key]: { ...input, price: event.target.value } })} />
                    </label>
                  )}
                </li>
              );
            })}
          </ul>
        ) : <p className="my-3 text-sm text-barber-muted">Nenhum {type === "service" ? "serviço" : "produto"} encontrado.</p>}
      </fieldset>
      {selected.length > 0 && (
        <p aria-live="polite" className="flex flex-wrap justify-between gap-2 text-sm text-barber-white">
          <span>{selected.length} {selected.length === 1 ? "item selecionado" : "itens selecionados"}</span>
          <span>Subtotal da seleção <strong>{formatBRL(total)}</strong></span>
        </p>
      )}
      {invalid && <p role="alert" className="text-sm text-barber-error">Confira as quantidades e os preços dos itens nas duas abas.</p>}
      <button type="submit" disabled={busy || invalid || !selections.length}
        className="w-full rounded-lg bg-barber-gold px-4 py-2 text-sm font-semibold text-barber-dark hover:bg-barber-copper disabled:opacity-50">
        {busy ? "Adicionando…" : "Adicionar selecionados à comanda"}
      </button>
    </form>
  );
}
