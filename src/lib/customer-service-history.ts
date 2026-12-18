import { isClubPlanService } from "./club-on";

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
  let visitsThisMonth = 0;
  let haircuts = 0;
  let haircutsThisMonth = 0;
  let lastVisit: number | null = null;

  for (const visit of visits.values()) {
    const recordedHaircuts = [...visit.services.values()].reduce(
      (total, service) => total + (isHaircut(service.name) ? service.quantity : 0), 0,
    );
    const scheduledHaircut = visit.appointment?.serviceName && isHaircut(visit.appointment.serviceName);
    const visitHaircuts = recordedHaircuts || (scheduledHaircut ? 1 : 0);
    if (visit.appointment) {
      const name = visit.appointment.serviceName ?? (visit.services.size ? null : "Serviço sem identificação");
      if (name && !visit.services.has(serviceKey(name))) addService(visit.services, name, 1);
    }
    const inMonth = visit.at >= start && visit.at < end;
    haircuts += visitHaircuts;
    if (inMonth) {
      visitsThisMonth++;
      haircutsThisMonth += visitHaircuts;
    }
    lastVisit = lastVisit === null ? visit.at : Math.max(lastVisit, visit.at);

    for (const service of visit.services.values()) {
      const key = serviceKey(service.name);
      const row = services.get(key) ?? { name: service.name, total: 0, thisMonth: 0 };
      row.total += service.quantity;
      if (inMonth) row.thisMonth += service.quantity;
      services.set(key, row);
    }
  }

  return {
    visits: visits.size,
    visitsThisMonth,
    haircuts,
    haircutsThisMonth,
    lastVisit: lastVisit === null ? null : new Date(lastVisit).toISOString(),
    services: [...services.values()].sort((a, b) => b.thisMonth - a.thisMonth || b.total - a.total || a.name.localeCompare(b.name, "pt-BR")),
  };
}
