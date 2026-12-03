/**
 * Geocoding for courier rate quotes.
 *
 * The Courier Guy prices a delivery from the address pair, and its API wants
 * coordinates on both addresses. We do not store coordinates on products or
 * addresses, so the customer's address is geocoded at quote time and the
 * result is cached on the order when it is created.
 *
 * OpenStreetMap's Nominatim is used because it needs no API key. If it is
 * unavailable the quote falls back to our flat rate, so a geocoder outage
 * never blocks a sale.
 */

export type GeoPoint = { lat: number; lng: number };

const ENDPOINT = 'https://nominatim.openstreetmap.org/search';
const USER_AGENT = 'Evasale-Store/1.0 (support@evasale.co.za)';

export async function geocodeAddress(address: {
  line1?: string | null;
  line2?: string | null;
  city?: string | null;
  province?: string | null;
  postalCode?: string | null;
}): Promise<GeoPoint | null> {
  const parts = [address.line1, address.line2, address.city, address.province, address.postalCode, 'South Africa']
    .map((part) => String(part ?? '').trim())
    .filter(Boolean);
  if (parts.length < 3) return null;

  const query = new URLSearchParams({
    format: 'jsonv2',
    limit: '1',
    countrycodes: 'za',
    q: parts.join(', '),
  });

  try {
    const res = await fetch(`${ENDPOINT}?${query.toString()}`, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Array<{ lat?: string; lon?: string }>;
    const first = data?.[0];
    if (!first?.lat || !first?.lon) return null;
    const lat = Number(first.lat);
    const lng = Number(first.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return { lat, lng };
  } catch {
    return null;
  }
}
