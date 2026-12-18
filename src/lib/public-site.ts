export const publicSiteOrigin = "https://barber-on-studio.vercel.app";

export function getLandingOrganizationSlug() {
  return process.env.NEXT_PUBLIC_BARBER_SLUG ?? "barber-on-studio";
}
