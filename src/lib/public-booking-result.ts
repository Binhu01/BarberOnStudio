import { z } from 'zod';
import { normalizePublicBookingPhone, PUBLIC_BOOKING_ERROR, PUBLIC_BOOKING_PHONE_ERROR } from './public-booking-phone';

const nameError = 'Informe um nome com 2 a 100 caracteres.';
export const publicBookingName = z.string().trim().min(2, nameError).max(100, nameError);
export const publicBookingPhone = z.string().transform((input, ctx) => {
  const phone = normalizePublicBookingPhone(input);
  if (phone !== null) return phone;

  ctx.addIssue({ code: 'custom', message: PUBLIC_BOOKING_PHONE_ERROR });
  return z.NEVER;
});

export function publicBookingValidationMessage(error: z.ZodError): string {
  const field = error.issues[0]?.path[0];
  if (field === 'customerPhone' || field === 'customer_phone') return PUBLIC_BOOKING_PHONE_ERROR;
  if (field === 'customerName' || field === 'customer_name') return nameError;
  if (field === 'customerEmail' || field === 'customer_email') return 'Informe um e-mail válido.';
  return 'Confira os dados e selecione novamente o serviço e o horário.';
}

export function publicBookingDatabaseMessage(error: { code: string; message: string }): string {
  if (error.code === '23P01') return 'Esse horário não está mais disponível. Escolha outro.';
  if (error.code === 'P0001') {
    switch (error.message) {
      case 'Horário indisponível': return 'Esse horário não está mais disponível. Escolha outro.';
      case 'Data fora do prazo permitido': return 'A data está fora do prazo de agendamento. Escolha outro horário.';
      case 'Serviço inválido': return 'O serviço selecionado não está disponível. Escolha outro.';
      case 'Limite de agendamentos atingido': return 'Limite de agendamentos atingido. Tente novamente mais tarde.';
      case 'Agendamento inválido': return 'Confira os dados da reserva e tente novamente.';
    }
  }
  return PUBLIC_BOOKING_ERROR;
}

export const publicBookingResult = z.object({
  booking_id: z.uuid(), confirmation_token: z.string(),
  service_name: z.string(), price: z.coerce.number(),
  scheduled_at: z.string(), duration_minutes: z.number(),
  status: z.enum(['pending', 'confirmed']).default('confirmed'),
});
