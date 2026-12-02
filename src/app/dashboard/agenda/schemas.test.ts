import { expect, it } from "vitest";
import { createAppointmentSchema, rescheduleAppointmentSchema } from "./schemas";
const start = "2026-12-06T14:00:00-03:00",
  end = "2026-12-06T14:30:00-03:00";
it("requires an explicit timezone for appointment requests", () => {
  expect(
    createAppointmentSchema.safeParse({ title: "Teste", start_at: "2026-12-06T14:00", end_at: end })
      .success,
  ).toBe(false);
  expect(
    rescheduleAppointmentSchema.safeParse({
      event_id: crypto.randomUUID(),
      new_start_at: "2026-12-06T14:00",
      new_end_at: end,
    }).success,
  ).toBe(false);
});
it("accepts a valid interval and rejects zero or negative duration", () => {
  expect(
    createAppointmentSchema.safeParse({ title: "Teste", start_at: start, end_at: end }).success,
  ).toBe(true);
  for (const finish of [start, "2026-12-06T13:00:00-03:00"])
    expect(
      rescheduleAppointmentSchema.safeParse({
        event_id: crypto.randomUUID(),
        new_start_at: start,
        new_end_at: finish,
      }).success,
    ).toBe(false);
});
it("compares instants correctly when start and end have different timezone offsets", () => {
  expect(
    createAppointmentSchema.safeParse({
      title: "Teste",
      start_at: start,
      end_at: "2026-12-06T16:30:00Z",
    }).success,
  ).toBe(false);
  expect(
    rescheduleAppointmentSchema.safeParse({
      event_id: crypto.randomUUID(),
      new_start_at: start,
      new_end_at: "2026-12-06T17:30:00Z",
    }).success,
  ).toBe(true);
});
