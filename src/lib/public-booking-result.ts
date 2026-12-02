import { z } from 'zod';
export const publicBookingResult = z.object({
  booking_id: z.uuid(), confirmation_token: z.string(),
  service_name: z.string(), price: z.coerce.number(),
  scheduled_at: z.string(), duration_minutes: z.number(),
});
