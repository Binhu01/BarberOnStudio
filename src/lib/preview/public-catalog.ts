import 'server-only';
import catalog from './public-catalog.json';

/** Public website snapshot, available only in an explicitly enabled dev preview. */
export function isLocalPublicPreview(): boolean {
  return process.env.NODE_ENV === 'development' && process.env.BARBER_LOCAL_PREVIEW === '1';
}

export function getPublicCatalogPreview() {
  if (!isLocalPublicPreview()) return null;
  return {
    barbers: catalog.barbers.map(barber => ({ ...barber, phone: null, instagram: null })),
    services: catalog.services,
    products: [],
    settings: null,
  };
}
