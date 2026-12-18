import { z } from "zod";
import { MAX_SALE_AMOUNT, MAX_SALE_ITEMS, MAX_SALE_QUANTITY, saleLineGrossCents, saleMoneySchema } from "@/lib/sales-validation";

// -----------------------------------------------------------------------------
// COMANDAS
// -----------------------------------------------------------------------------

export const createComandaSchema = z.object({
  customer_id: z.string().uuid().nullable().optional(),
  assigned_barber_id: z.string().uuid().nullable().optional(),
  appointment_id: z.string().uuid().nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
});

export const addComandaItemSchema = z.object({
  order_id: z.string().uuid(),
  product_id: z.string().uuid().nullable().optional(),
  description: z.string().min(1, "Descrição é obrigatória").max(200),
  quantity: z.number().int().positive("Quantidade deve ser maior que zero").max(MAX_SALE_QUANTITY),
  unit_price: saleMoneySchema,
  discount: saleMoneySchema.optional().default(0),
  notes: z.string().max(300).nullable().optional(),
}).refine(item => item.discount <= saleLineGrossCents(item.quantity, item.unit_price) / 100, { path: ["discount"], message: "Desconto não pode exceder o valor do item" })
  .refine(item => saleLineGrossCents(item.quantity, item.unit_price) / 100 <= MAX_SALE_AMOUNT, { path: ["unit_price"], message: "O valor do item excede o limite permitido" });

export const addComandaCatalogItemsSchema = z.object({
  orderId: z.uuid(),
  items: z.array(z.object({
    id: z.uuid(),
    type: z.enum(["service", "product"]),
    quantity: z.number().int().min(1).max(MAX_SALE_QUANTITY),
    unit_price: saleMoneySchema.optional(),
  }).refine(item => item.type === "product" || item.unit_price === undefined, {
    path: ["unit_price"], message: "O ajuste de preço da seleção vale apenas para produtos.",
  })).min(1).max(MAX_SALE_ITEMS),
});

export const updateComandaItemSchema = z.object({
  quantity: z.number().int().positive().max(MAX_SALE_QUANTITY).optional(),
  unit_price: saleMoneySchema.optional(),
  discount: saleMoneySchema.optional(),
  notes: z.string().max(300).nullable().optional(),
});

export const orderPaymentSchema = z.object({
  payment_method: z.enum(["cash", "pix", "debit", "credit", "other"]),
  amount: saleMoneySchema.positive("Valor deve ser maior que zero"),
  change_amount: saleMoneySchema.optional().default(0),
  reference: z.string().max(200).nullable().optional(),
});

export const completeComandaSchema = z.object({
  order_id: z.string().uuid(),
  payment_method: z.enum(["cash", "pix", "debit", "credit", "other"]),
  discount: saleMoneySchema.optional().default(0),
  notes: z.string().max(500).nullable().optional(),
  payments: z.array(orderPaymentSchema).max(MAX_SALE_ITEMS).optional(),
  linked_appointment_id: z.string().uuid().nullable().optional(),
});

// -----------------------------------------------------------------------------
// CAIXA
// -----------------------------------------------------------------------------

export const openCashSessionSchema = z.object({
  cash_register_id: z.string().uuid(),
  opening_amount: z.number().min(0, "Valor de abertura não pode ser negativo"),
  notes: z.string().max(500).nullable().optional(),
});

export const closeCashSessionSchema = z.object({
  cash_session_id: z.string().uuid(),
  closing_amount: z.number().min(0, "Valor de fechamento não pode ser negativo"),
  notes: z.string().max(500).nullable().optional(),
});

export const createCashMovementSchema = z.object({
  cash_session_id: z.string().uuid(),
  movement_type: z.enum(["sale", "refund", "withdrawal", "deposit", "adjustment"]),
  amount: z.number().positive("Valor deve ser maior que zero"),
  description: z.string().min(1, "Descrição é obrigatória").max(300),
  payment_method: z.enum(["cash", "pix", "debit", "credit", "other"]).nullable().optional(),
  reference_type: z.string().max(50).nullable().optional(),
  reference_id: z.string().uuid().nullable().optional(),
});

// -----------------------------------------------------------------------------
// COMISSÕES
// -----------------------------------------------------------------------------

export const markCommissionPaidSchema = z.object({
  commission_ids: z.array(z.string().uuid()).min(1, "Selecione pelo menos uma comissão"),
});

// -----------------------------------------------------------------------------
// EXPORTS DE TIPOS INFERIDOS
// -----------------------------------------------------------------------------

export type CreateComandaInput = z.infer<typeof createComandaSchema>;
export type AddComandaItemInput = z.infer<typeof addComandaItemSchema>;
export type UpdateComandaItemInput = z.infer<typeof updateComandaItemSchema>;
export type CompleteComandaInput = z.infer<typeof completeComandaSchema>;
export type OpenCashSessionInput = z.infer<typeof openCashSessionSchema>;
export type CloseCashSessionInput = z.infer<typeof closeCashSessionSchema>;
export type CreateCashMovementInput = z.infer<typeof createCashMovementSchema>;
export type MarkCommissionPaidInput = z.infer<typeof markCommissionPaidSchema>;
