"use client";
import { AppointmentActionControls } from "./appointment-action-controls";
import type { AppointmentStatus } from "../schemas";

export function AppointmentListActions(props: {
  eventId: string;
  status: AppointmentStatus;
  startAt: string;
  endAt: string;
}) {
  return <AppointmentActionControls {...props} variant="compact" />;
}
