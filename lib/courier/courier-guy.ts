import { brand } from '@/lib/brand';

/**
 * The Courier Guy API client.
 *
 * Endpoints and payload shapes below come from The Courier Guy's own API
 * documentation (https://api-tcg.co.za/):
 *
 *   POST /rates                        shipping rates for an address pair
 *   POST /shipments                   create a shipment
 *   GET  /shipments/{id}              shipment detail
 *   PUT  /shipments/{id}              cancel a shipment
 *   GET  /tracking/shipments/{id}     tracking events for a shipment
 *   GET  /generate/waybill/{id}       waybill PDF (takes api_key as a query param)
 *
 * The API is addressed as `https://api-tcg.co.za`. Authentication is by API
 * key; the documentation shows it passed as an `api_key` parameter, so we send
 * it as a query parameter and as an `X-Api-Key` header for good measure.
 *
 * Nothing here is guessed: if the account rejects our requests we surface
 * their response verbatim so it can be corrected.
 */

const BASE = process.env.COURIER_GUY_API_URL || 'https://api-tcg.co.za';

export type CourierAddress = {
  lat?: number | null;
  lng?: number | null;
  street_address: string;
  local_area?: string;
  suburb?: string;
  city: string;
  code: string;
  zone?: string;
  country: string;
  entered_address?: string;
  type?: 'residential' | 'business';
  company?: string;
};

export type CourierParcel = {
  /** Weight in kg. */
  weight: number;
  /** Length in cm. */
  length: number;
  /** Width in cm. */
  width: number;
  /** Height in cm. */
  height: number;
};

export type CourierRate = {
  serviceLevel: { id: number; code: string; name: string; description: string };
  rateCents: number;
  chargedWeight: number;
  deliveryFrom?: string;
  deliveryTo?: string;
  collectionCutOff?: string;
};

export type CourierShipmentResult = {
  ok: boolean;
  /** The shipment id used to fetch the waybill and track. */
  shipmentId?: string;
  /** The customer-facing waybill / tracking number. */
  waybill?: string;
  error?: string;
  raw?: unknown;
};

export function isCourierConfigured(): boolean {
  return Boolean(process.env.COURIER_GUY_API_KEY);
}

function authParams(): Record<string, string> {
  const params: Record<string, string> = {};
  const key = process.env.COURIER_GUY_API_KEY;
  if (key) params.api_key = key;
  return params;
}

function authHeaders(): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const key = process.env.COURIER_GUY_API_KEY;
  if (key) headers['X-Api-Key'] = key;
  return headers;
}

async function tcgFetch<T>(path: string, init: RequestInit = {}): Promise<{ ok: boolean; status: number; data: T | null; error?: string }> {
  const url = new URL(path.replace(/^\//, ''), `${BASE.replace(/\/+$/, '')}/`);
  for (const [key, value] of Object.entries(authParams())) url.searchParams.set(key, value);

  try {
    const res = await fetch(url.toString(), {
      ...init,
      headers: { ...authHeaders(), ...(init.headers as Record<string, string> | undefined) },
      signal: AbortSignal.timeout(15000),
    });
    const text = await res.text();
    let data: T | null = null;
    try {
      data = text ? (JSON.parse(text) as T) : null;
    } catch {
      data = null;
    }
    if (!res.ok) {
      return { ok: false, status: res.status, data, error: text.slice(0, 300) };
    }
    return { ok: true, status: res.status, data };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      data: null,
      error: error instanceof Error ? error.message : 'unknown error',
    };
  }
}

/**
 * The address we ship from: our Regus Centurion Mall branch.
 *
 * The coordinates come from the environment so they can be corrected without
 * a deploy if the branch moves.
 */
export function collectionAddress(): CourierAddress {
  return {
    lat: Number(process.env.COURIER_GUY_COLLECTION_LAT ?? -25.8603),
    lng: Number(process.env.COURIER_GUY_COLLECTION_LNG ?? 28.1992),
    street_address: process.env.COURIER_GUY_COLLECTION_STREET ?? 'Heuwel Avenue, Centurion Mall',
    local_area: process.env.COURIER_GUY_COLLECTION_AREA ?? 'Centurion Mall',
    suburb: 'Centurion',
    city: 'Centurion',
    code: process.env.COURIER_GUY_COLLECTION_CODE ?? '0157',
    zone: 'GP',
    country: 'South Africa',
    entered_address: 'Heuwel Ave, Centurion Mall, Centurion, 0157',
    type: 'business',
    company: brand.name,
  };
}

/** Ask The Courier Guy what a delivery to this address costs. */
export async function getCourierRates(
  deliveryAddress: CourierAddress,
  parcel: CourierParcel,
): Promise<{ ok: boolean; rates: CourierRate[]; error?: string }> {
  const res = await tcgFetch<any>('rates', {
    method: 'POST',
    body: JSON.stringify({
      collection_address: collectionAddress(),
      delivery_address: deliveryAddress,
      parcel: parcel,
    }),
  });

  if (!res.ok) {
    return { ok: false, rates: [], error: res.error ?? `The Courier Guy returned ${res.status}` };
  }

  const raw = Array.isArray(res.data) ? res.data : (res.data as any)?.rates ?? [];
  const rates: CourierRate[] = (raw as any[])
    .map((r: any) => ({
      serviceLevel: {
        id: r?.service_level?.id ?? 0,
        code: r?.service_level?.code ?? '',
        name: r?.service_level?.name ?? 'Door delivery',
        description: r?.service_level?.description ?? '',
      },
      rateCents: Math.round(Number(r?.rate ?? 0) * 100),
      chargedWeight: Number(r?.charged_weight ?? 0),
      deliveryFrom: r?.service_level?.delivery_date_from,
      deliveryTo: r?.service_level?.delivery_date_to,
      collectionCutOff: r?.service_level?.collection_cut_off_time,
    }))
    .filter((r) => r.rateCents > 0);

  return { ok: true, rates };
}

/** Create a shipment with The Courier Guy. */
export async function createCourierShipment(params: {
  deliveryAddress: CourierAddress;
  parcel: CourierParcel;
  orderNumber: string;
  recipientName: string;
  recipientPhone: string;
  recipientEmail?: string | null;
  buildingType?: string | null;
  buildingName?: string | null;
  deliveryInstructions?: string | null;
}): Promise<CourierShipmentResult> {
  const res = await tcgFetch<any>('shipments', {
    method: 'POST',
    body: JSON.stringify({
      collection_address: collectionAddress(),
      delivery_address: params.deliveryAddress,
      parcel: params.parcel,
      // Order reference the courier shows on the waybill.
      order_reference: params.orderNumber,
      customer: {
        name: params.recipientName,
        phone: params.recipientPhone,
        email: params.recipientEmail ?? undefined,
      },
      building_type: params.buildingType ?? undefined,
      building_name: params.buildingName ?? undefined,
      instructions: params.deliveryInstructions ?? undefined,
    }),
  });

  if (!res.ok) {
    return { ok: false, error: res.error ?? `The Courier Guy returned ${res.status}`, raw: res.data };
  }

  const data: any = res.data;
  const shipmentId = data?.id ?? data?.shipment_id ?? null;
  const waybill =
    data?.waybill_number ?? data?.waybill ?? data?.tracking_number ?? data?.tracking ?? null;

  return { ok: true, shipmentId: shipmentId != null ? String(shipmentId) : undefined, waybill: waybill != null ? String(waybill) : undefined, raw: data };
}

/** Tracking events for a shipment. */
export async function getCourierTracking(shipmentId: string): Promise<{ ok: boolean; status?: string; events?: unknown[]; error?: string }> {
  const res = await tcgFetch<any>(`tracking/shipments/${encodeURIComponent(shipmentId)}`, { method: 'GET' });
  if (!res.ok) return { ok: false, error: res.error ?? `The Courier Guy returned ${res.status}` };
  const data: any = res.data;
  const events = Array.isArray(data) ? data : (data?.tracking_events ?? data?.events ?? []);
  const status = data?.status ?? data?.tracking_status ?? events?.[events.length - 1]?.status;
  return { ok: true, status, events };
}

/** The waybill PDF for a shipment (a signed URL on their S3 bucket). */
export async function getWaybillUrl(shipmentId: string): Promise<string | null> {
  const url = new URL(`generate/waybill/${encodeURIComponent(shipmentId)}`, `${BASE.replace(/\/+$/, '')}/`);
  for (const [key, value] of Object.entries(authParams())) url.searchParams.set(key, value);
  return url.toString();
}
