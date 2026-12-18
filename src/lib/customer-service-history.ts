import { isClubPlanService } from "./club-on";
import { businessDate, DEFAULT_TIME_ZONE } from "./business-date";

export type ServiceAppointment = {
  id: string;
  start_at: string;
  linked_order_id: string | null;
  serviceName: string | null;
};

export type ServiceComanda = {
  id: string;
  appointment_id: string | null;
  linked_appointment_id: string | null;
  completed_at: string | null;
  issued_at: string;
  items: { description: string; quantity: number; product_id: string | null }[];
};

export type MonthlyServiceAdjustment = {
  month_start: string;
  haircut_delta: number;
  beard_delta: number;
  revision: string;
};

type ServiceCount = { name: string; quantity: number };
type Visit = {
  at: number;
  appointment: ServiceAppointment | undefined;
  services: Map<string, ServiceCount>;
};

function serviceKey(name: string) {
  return name.trim().toLocaleLowerCase("pt-BR").normalize("NFD")
    .replace(/\p{Diacritic}/gu, "").replace(/\s+/g, " ");
}

function isHaircut(name: string) {
  const key = serviceKey(name);
  return /\bcortes?\b/.test(key) || /^cabelo(?:\s*(?:[+&]|e\b)|$)/.test(key);
}

function isBeardService(name: string) {
  return /\bbarbas?\b/.test(serviceKey(name));
}

function adjustedCount(automatic: number, delta = 0) {
  return Math.max(0, Number((automatic + delta).toFixed(4)));
}

function addService(services: Map<string, ServiceCount>, name: string, quantity: number) {
  const key = serviceKey(name);
  const previous = services.get(key);
  if (previous) previous.quantity += quantity;
  else services.set(key, { name, quantity });
}

export function summarizeCustomerServices(
  appointments: ServiceAppointment[],
  orders: ServiceComanda[],
  month: { start: string; end: string },
  timeZone = DEFAULT_TIME_ZONE,
  adjustments: MonthlyServiceAdjustment[] = [],
) {
  const visits = new Map<string, Visit>();
  const linkedOrders = new Map<string, string>();

  for (const appointment of appointments) {
    if (appointment.serviceName && isClubPlanService(appointment.serviceName)) continue;
    if (appointment.linked_order_id) linkedOrders.set(appointment.linked_order_id, appointment.id);
    visits.set(appointment.id, { appointment, at: Date.parse(appointment.start_at), services: new Map() });
  }

  for (const order of orders) {
    const serviceItems = order.items.filter((item) =>
      !item.product_id && item.description.trim() && item.quantity > 0 && !isClubPlanService(item.description));
    if (!serviceItems.length) continue;

    const appointmentId = [order.linked_appointment_id, order.appointment_id]
      .find((id) => id && visits.has(id));
    const visitId = appointmentId ?? linkedOrders.get(order.id)
      ?? order.linked_appointment_id ?? order.appointment_id ?? order.id;
    const orderTime = Date.parse(order.completed_at ?? order.issued_at);
    let visit = visits.get(visitId);
    if (!visit) {
      visit = { appointment: undefined, at: orderTime, services: new Map() };
      visits.set(visitId, visit);
    } else if (!visit.appointment) {
      visit.at = Math.min(visit.at, orderTime);
    }
    for (const item of serviceItems) addService(visit.services, item.description.trim(), item.quantity);
  }

  const services = new Map<string, { name: string; total: number; thisMonth: number }>();
  const start = Date.parse(month.start);
  const end = Date.parse(month.end);
  const currentMonth = businessDate(new Date(start), timeZone).slice(0, 7) + "-01";
  const automaticByMonth = new Map<string, { haircuts: number; beards: number }>();
  let visitsThisMonth = 0;
  let lastVisit: number | null = null;

  for (const visit of visits.values()) {
    let recordedHaircuts = 0;
    let recordedBeards = 0;
    for (const { name, quantity } of visit.services.values()) {
      if (isHaircut(name)) recordedHaircuts += quantity;
      if (isBeardService(name)) recordedBeards += quantity;
    }
    const scheduledService = visit.appointment?.serviceName;
    const key = businessDate(new Date(visit.at), timeZone).slice(0, 7) + "-01";
    const automatic = automaticByMonth.get(key) ?? { haircuts: 0, beards: 0 };
    automatic.haircuts += recordedHaircuts || (scheduledService && isHaircut(scheduledService) ? 1 : 0);
    automatic.beards += recordedBeards || (scheduledService && isBeardService(scheduledService) ? 1 : 0);
    automaticByMonth.set(key, automatic);
    if (visit.appointment) {
      const name = visit.appointment.serviceName ?? (visit.services.size ? null : "Serviço sem identificação");
      if (name && !visit.services.has(serviceKey(name))) addService(visit.services, name, 1);
    }
    const inMonth = visit.at >= start && visit.at < end;
    if (inMonth) visitsThisMonth++;
    lastVisit = lastVisit === null ? visit.at : Math.max(lastVisit, visit.at);

    for (const service of visit.services.values()) {
      const key = serviceKey(service.name);
      const row = services.get(key) ?? { name: service.name, total: 0, thisMonth: 0 };
      row.total += service.quantity;
      if (inMonth) row.thisMonth += service.quantity;
      services.set(key, row);
    }
  }

  const adjustmentsByMonth = new Map(adjustments.map((adjustment) => [adjustment.month_start, adjustment]));
  let haircuts = 0;
  for (const key of new Set([...automaticByMonth.keys(), ...adjustmentsByMonth.keys()])) {
    haircuts += adjustedCount(automaticByMonth.get(key)?.haircuts ?? 0, adjustmentsByMonth.get(key)?.haircut_delta);
  }
  const automatic = automaticByMonth.get(currentMonth) ?? { haircuts: 0, beards: 0 };
  const correction = adjustmentsByMonth.get(currentMonth);
  const monthlyUsage = {
    month: currentMonth,
    haircuts: adjustedCount(automatic.haircuts, correction?.haircut_delta),
    beards: adjustedCount(automatic.beards, correction?.beard_delta),
    automaticHaircuts: adjustedCount(automatic.haircuts),
    automaticBeards: adjustedCount(automatic.beards),
    revision: correction?.revision ?? null,
  };

  return {
    visits: visits.size,
    visitsThisMonth,
    haircuts,
    haircutsThisMonth: monthlyUsage.haircuts,
    monthlyUsage,
    lastVisit: lastVisit === null ? null : new Date(lastVisit).toISOString(),
    services: [...services.values()].sort((a, b) => b.thisMonth - a.thisMonth || b.total - a.total || a.name.localeCompare(b.name, "pt-BR")),
  };
}
