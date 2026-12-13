export const CLUB_REQUEST_SOURCE = "Solicitação de assinatura pelo site";

export type LandingClubPlan = {
  id: string;
  name: string;
  price: number;
  packages: { id: string; label: string }[];
};
