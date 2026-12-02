"use client";
import { AppointmentActionControls } from "./appointment-action-controls";
import type { AppointmentStatus } from "../schemas";

export function AppointmentActions({
  eventId,
  currentStatus,
  currentStartAt,
  currentEndAt,
}: {
  eventId: string;
  currentStatus: AppointmentStatus;
  currentStartAt: string;
  currentEndAt: string;
}) {
  return (
    <AppointmentActionControls
      eventId={eventId}
      status={currentStatus}
      startAt={currentStartAt}
      endAt={currentEndAt}
      variant="full"
    />
  );
}
