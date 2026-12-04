export const PUBLIC_BOOKING_PHONE_ERROR = "Informe um telefone válido com DDD.";
export const PUBLIC_BOOKING_ERROR = "Não foi possível concluir o agendamento. Tente novamente.";

export function normalizePublicBookingPhone(input: string): string | null {
  const phone = input.trim();
  if (phone.length > 30 || !/^\+?[\d ().-]+$/.test(phone)) return null;

  const digits = phone.replace(/\D/g, "");
  return digits.length >= 10 && digits.length <= 15 ? digits : null;
}
