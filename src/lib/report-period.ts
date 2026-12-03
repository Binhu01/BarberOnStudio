import "server-only";
import { getOrganizationTimeZone } from "@/lib/organizations";
import { addCalendarDays, businessDate } from "@/lib/business-date";
import type { DateRange } from "@/types/reports";

export async function getRecentReportRange(): Promise<DateRange> {
  const today = businessDate(new Date(), await getOrganizationTimeZone());
  return { from:addCalendarDays(today,-29),to:today,preset:"last_30_days" };
}
