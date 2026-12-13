export const CLUB_REQUEST_SOURCE = "Solicitação de assinatura pelo site";

export function isClubPlanService(name: string): boolean {
  return /^club on (prata|ouro)(\s+(r\$\s*)?\d+,\d{2})?$/i.test(name.trim());
}

export type LandingClubPlan = {
  id: string;
  name: string;
  price: number;
  packages: { id: string; label: string }[];
};
