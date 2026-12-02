export const DEFAULT_TIME_ZONE = "America/Sao_Paulo";
const formatters = new Map<string, Intl.DateTimeFormat>();

export function businessDate(now = new Date(), timeZone = DEFAULT_TIME_ZONE): string {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    formatters.set(timeZone, formatter);
  }
  const parts = formatter.formatToParts(now);
  const part = (type: string) => parts.find((item) => item.type === type)!.value;
  return `${part("year").padStart(4, "0")}-${part("month")}-${part("day")}`;
}

function checkedDate(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Data inválida");
  const value = new Date(`${date}T00:00:00.000Z`);
  if (!Number.isFinite(value.getTime()) || value.toISOString().slice(0, 10) !== date)
    throw new Error("Data inválida");
  return value;
}

export function addCalendarDays(date: string, days: number): string {
  const value = checkedDate(date);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/** First instant of a calendar day, including days whose midnight is skipped by DST. */
export function dayStartISO(date: string, timeZone = DEFAULT_TIME_ZONE): string {
  const anchor = checkedDate(date).getTime();
  let low = anchor - 36 * 3600000,
    high = anchor + 36 * 3600000;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (businessDate(new Date(middle), timeZone) < date) low = middle + 1;
    else high = middle;
  }
  if (businessDate(new Date(low), timeZone) !== date)
    throw new Error("Data inexistente neste fuso");
  return new Date(low).toISOString();
}

export function nextDayStartISO(date: string, timeZone = DEFAULT_TIME_ZONE): string {
  return dayStartISO(addCalendarDays(date, 1), timeZone);
}

export function monthBounds(now = new Date(), timeZone = DEFAULT_TIME_ZONE) {
  const firstDate = businessDate(now, timeZone).slice(0, 7) + "-01";
  const next = checkedDate(firstDate);
  next.setUTCMonth(next.getUTCMonth() + 1);
  return {
    start: dayStartISO(firstDate, timeZone),
    end: dayStartISO(next.toISOString().slice(0, 10), timeZone),
  };
}

/** Date-only filters include the whole chosen day; timestamp inputs retain their instant. */
export function dateFilterStart(value: string, timeZone = DEFAULT_TIME_ZONE) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return dayStartISO(value, timeZone);
  if (!/(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value)))
    throw new Error("Data inválida ou sem fuso");
  return new Date(value).toISOString();
}

export function dateFilterEnd(value: string, timeZone = DEFAULT_TIME_ZONE) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return nextDayStartISO(value, timeZone);
  return new Date(new Date(dateFilterStart(value, timeZone)).getTime() + 1).toISOString();
}
