import { NextResponse } from 'next/server';
import { getCourierRates, isCourierConfigured, type CourierAddress } from '@/lib/courier/courier-guy';
import { geocodeAddress } from '@/lib/courier/geocode';
import { estimateParcel } from '@/lib/courier/parcel';
import { getAllShippingOptions, type ShippingMethod } from '@/lib/shipping';

/**
 * POST /api/shipping/quote
 * Body: { line1, line2?, city, province, postal_code, itemCount }
 *
 * A live courier quote for the customer's delivery address. The customer
 * sees the real price at checkout instead of a flat guess.
 *
 * If The Courier Guy is not configured, or the courier or the geocoder is
 * unavailable, we fall back to our flat rate so a sale is never blocked by a
 * third-party outage.
 */
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const line1 = String(body?.line1 ?? '').trim();
  const city = String(body?.city ?? '').trim();
  const province = String(body?.province ?? '').trim();
  const postalCode = String(body?.postal_code ?? body?.postalCode ?? '').trim();
  const itemCount = Number(body?.itemCount ?? 1) || 1;

  if (!line1 || !city || !postalCode) {
    return NextResponse.json({ error: 'Street, city and postal code are required' }, { status: 400 });
  }

  const fallback = getAllShippingOptions(postalCode)[0];

  if (!isCourierConfigured()) {
    return NextResponse.json({
      ...fallback,
      method: 'tcg_door' as ShippingMethod,
      live: false,
      reason: 'Courier Guy credentials are not configured',
    });
  }

  const point = await geocodeAddress({ line1, line2: body?.line2, city, province, postalCode });

  const deliveryAddress: CourierAddress = {
    lat: point?.lat ?? null,
    lng: point?.lng ?? null,
    street_address: line1,
    local_area: city,
    suburb: city,
    city,
    code: postalCode,
    country: 'South Africa',
    entered_address: [line1, body?.line2, city, province, postalCode].filter(Boolean).join(', '),
    type: 'residential',
  };

  const parcel = estimateParcel(itemCount);
  const result = await getCourierRates(deliveryAddress, parcel);

  if (!result.ok || result.rates.length === 0) {
    return NextResponse.json({
      ...fallback,
      method: 'tcg_door' as ShippingMethod,
      live: false,
      reason: result.error ?? 'The courier did not return a rate',
    });
  }

  // The cheapest door-delivery service the courier quoted.
  const cheapest = [...result.rates].sort((a, b) => a.rateCents - b.rateCents)[0];

  return NextResponse.json({
    method: 'tcg_door' as ShippingMethod,
    label: `${cheapest.serviceLevel.name} (The Courier Guy)`,
    description: cheapest.serviceLevel.description || 'Door delivery to your address',
    costCents: cheapest.rateCents,
    estimatedDays: cheapest.serviceLevel.description || '2-5 working days',
    chargedWeightKg: cheapest.chargedWeight,
    serviceCode: cheapest.serviceLevel.code,
    live: true,
  });
}
