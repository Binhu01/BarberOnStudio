import { expect, it } from "vitest";
import { monthBounds } from "./business-date";
import { summarizeCustomerServices, type ServiceAppointment, type ServiceComanda } from "./customer-service-history";

it("counts completed visits and item quantities without duplicating a linked appointment", () => {
  const now = new Date("2026-12-15T12:00:00Z");
  const month = monthBounds(now, "America/Sao_Paulo");
  const appointment = (fields: Partial<ServiceAppointment> & Pick<ServiceAppointment, "id" | "start_at">): ServiceAppointment => ({
    linked_order_id: null, serviceName: "Hidratação", ...fields,
  });
  const order = (fields: Partial<ServiceComanda> & Pick<ServiceComanda, "id" | "issued_at">): ServiceComanda => ({
    appointment_id: null, linked_appointment_id: null, completed_at: null, items: [], ...fields,
  });
  const item = (description: string, quantity: number, product_id: string | null = null) => ({ description, quantity, product_id });
  const result = summarizeCustomerServices(
    [
      appointment({ id: "past", start_at: "2026-12-01T02:59:59Z" }),
      appointment({ id: "today", start_at: "2026-12-01T03:00:00Z", linked_order_id: "linked" }),
      appointment({ id: "plan", start_at: "2026-12-01T08:00:00Z", serviceName: "Club On Ouro" }),
    ],
    [
      order({ id: "linked", issued_at: "2026-12-01T03:05:00Z", items: [
        item("Hidratacao", 1), item("Corte", 2), item("Pomada", 1, "product"),
      ] }),
      order({ id: "walk-in", issued_at: "2026-12-15T15:00:00Z", items: [item("Corte", 1)] }),
      order({ id: "products-only", issued_at: "2026-12-15T17:00:00Z", items: [item("Pomada", 2, "product")] }),
    ],
    month,
  );
  expect(result).toEqual({
    visits: 3,
    visitsThisMonth: 2,
    haircuts: 3,
    haircutsThisMonth: 3,
    lastVisit: "2026-12-15T15:00:00.000Z",
    services: [
      { name: "Corte", total: 3, thisMonth: 3 },
      { name: "Hidratação", total: 2, thisMonth: 1 },
    ],
  });
});

it("counts haircut combinations but does not add a second cut from the linked appointment", () => {
  const result = summarizeCustomerServices([
    { id: "appointment", start_at: "2026-12-12T15:00:00Z", linked_order_id: null, serviceName: "Corte masculino" },
    { id: "earlier", start_at: "2026-11-12T15:00:00Z", linked_order_id: null, serviceName: "Reflexo + Corte" },
    { id: "treatment", start_at: "2026-12-13T15:00:00Z", linked_order_id: null, serviceName: "Hidratação de cabelo" },
  ], [{
    id: "order",
    appointment_id: "appointment",
    linked_appointment_id: null,
    completed_at: "2026-12-12T15:30:00Z",
    issued_at: "2026-12-12T15:00:00Z",
    items: [
      { description: "Cabelo e barba + pigmentação", quantity: 1, product_id: null },
      { description: "Corte + Barba", quantity: 1, product_id: null },
      { description: "Kit para corte", quantity: 1, product_id: "product" },
    ],
  }], monthBounds(new Date("2026-12-15T12:00:00Z")));
  expect(result.haircuts).toBe(3);
  expect(result.haircutsThisMonth).toBe(2);
});
