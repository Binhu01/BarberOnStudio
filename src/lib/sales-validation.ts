import { z } from "zod";

// Shared application/database limits for a barbershop sale (migration 202612020004).
export const MAX_SALE_QUANTITY = 1_000;
export const MAX_SALE_ITEMS = 100;
export const MAX_SALE_AMOUNT = 1_000_000;

export const saleQuantitySchema = z.number().positive().max(MAX_SALE_QUANTITY).multipleOf(0.0001);
export const saleMoneySchema = z.number().min(0).max(MAX_SALE_AMOUNT).multipleOf(0.01);

/** Integer arithmetic matches PostgreSQL round(quantity * unit_price, 2). */
export function saleLineGrossCents(quantity: number, unitPrice: number) {
  return Math.round(Math.round(quantity * 10_000) * Math.round(unitPrice * 100) / 10_000);
}

export function validateSaleItems(
  items: Array<{ quantity: number; unit_price: number; discount: number }>,
  ctx: z.RefinementCtx,
) {
  let gross = 0;
  for (const [index, item] of items.entries()) {
    const itemGross = saleLineGrossCents(item.quantity, item.unit_price);
    gross += itemGross;
    if (Math.round(item.discount * 100) > itemGross) {
      ctx.addIssue({ code: "custom", path: [index, "discount"], message: "Desconto não pode exceder o valor do item" });
    }
  }
  if (gross > MAX_SALE_AMOUNT * 100) {
    ctx.addIssue({ code: "custom", message: "O valor da venda excede o limite permitido" });
  }
}
