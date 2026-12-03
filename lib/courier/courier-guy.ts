import { brand } from '@/lib/brand';

/**
 * The Courier Guy API client.
 *
 * The Courier Guy's API is Ship Logic. The contract below comes from their
 * own API documentation (https://www.shiplogic.com/tcg/api-docs):
 *
 *   Production host  https://api.portal.thecourierguy.co.za
 *   Sandbox host     https://api.shiplogic.com
 *   Auth             Authorization: Bearer <API key>
 *   Errors as JSON   prefix the path with /v3  (e.g. /v3/shipments)
 *
 *   POST /v3/rates                  quote a delivery
 *   POST /v3/shipments              book a shipment
 *   GET  /v3/shipments/{id}/label  waybill PDF link (expires after 24h)
 *   GET  /v3/tracking/shipments     tracking events for a tracking_reference
 *   POST /v3/shipments/cancel       cancel a shipment
 *
 * Two things catch everyone out:
 *   - the parcels are an ARRAY of `submitted_*` fields, not a single parcel
 *   - you send zone "Gauteng" and country "ZA", but responses come back with
 *     "GP" and "South Africa"
 */

const PRODUCTION_HOST = 'https://api.portal.thecourierguy.co.za';
const SANDBOX_HOST = 'https://api.shiplogic.com';

export type CourierAddress = {
  type: 'residential' | 'business' | 'counter' | 'locker';
  company?: string;
  street_address: string;
  local_area?: string;
  city: string;
  /** Province name, e.g. "Gauteng". Responses come back as "GP". */
  zone: string;
  /** "ZA" on the way in, "South Africa" on the way back. */
  country: string;
  /** Postal code. Required — a shipment cannot be created without it. */
  code: string;
  lat?: number | null;
  lng?: number | null;
};

export type CourierParcel = {
  submitted_length_cm: number;
  submitted_width_cm: number;
  submitted_height_cm: number;
  submitted_weight_kg: number;
};

export type CourierRate = {
  serviceLevelId: number;
  serviceLevelCode: string;
  serviceLevelName: string;
  serviceLevelDescription: string;
  rateCents: number;
  chargedWeightKg: number;
  collectionCutOff?: string;
  deliveryFrom?: string;
  deliveryTo?: string;
};

export type CourierShipmentResult = {
  ok: boolean;
  /** The shipment `id` — used for the waybill label. */
  shipmentId?: string;
  /** The customer-facing tracking reference. */
  trackingReference?: string;
  error?: string;
  raw?: unknown;
};

export function isCourierConfigured(): boolean {
  return Boolean(process.env.COURIER_GUY_API_KEY);
}

export function isCourierSandbox(): boolean {
  return process.env.COURIER_GUY_SANDBOX === 'true';
}

/** The API host, overridable for a custom or private deployment. */
export function courierBaseUrl(): string {
  const override = process.env.COURIER_GUY_API_URL;
  if (override) return override.replace(/\/+$/, '');
  return isCourierSandbox() ? SANDBOX_HOST : PRODUCTION_HOST;
}

/**
 * Accounts that are set up per merchant can also need the account id.
 * It is optional: only sent when configured.
 */
function accountFields(): Record<string, string> {
  const accountId = process.env.COURIER_GUY_ACCOUNT_ID;
  return accountId ? { account_id: accountId } : {};
}

async function courierFetch<T>(path: string, init: RequestInit = {}): Promise<{ ok: boolean; status: number; data: T | null; error?: string }> {
  const key = process.env.COURIER_GUY_API_KEY;
  const url = `${courierBaseUrl()}${path.startsWith('/') ? path : `/${path}`}`;

  try {
    const res = await fetch(url, {
      ...init,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...(key ? { Authorization: `Bearer ${key}` } : {}),
        ...(init.headers as Record<string, string> | undefined),
      },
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
      return { ok: false, status: res.status, data, error: text.slice(0, 400) };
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

/** Where we ship from: our Regus Centurion Mall branch. */
export function collectionAddress(): CourierAddress {
  return {
    type: 'business',
    company: brand.name,
    street_address: process.env.COURIER_GUY_COLLECTION_STREET ?? 'Heuwel Avenue, Centurion Mall',
    local_area: process.env.COURIER_GUY_COLLECTION_AREA ?? 'Centurion Mall',
    city: process.env.COURIER_GUY_COLLECTION_CITY ?? 'Centurion',
    zone: process.env.COURIER_GUY_COLLECTION_ZONE ?? 'Gauteng',
    country: 'ZA',
    code: process.env.COURIER_GUY_COLLECTION_CODE ?? '0157',
    lat: Number(process.env.COURIER_GUY_COLLECTION_LAT ?? -25.8603),
    lng: Number(process.env.COURIER_GUY_COLLECTION_LNG ?? 28.1992),
  };
}

/** The address a customer entered, in the courier's shape. */
export function deliveryAddressFrom(input: {
  line1?: string | null;
  line2?: string | null;
  city?: string | null;
  province?: string | null;
  postalCode?: string | null;
  lat?: number | null;
  lng?: number | null;
}): CourierAddress {
  return {
    type: 'residential',
    street_address: [input.line1, input.line2].filter(Boolean).join(', '),
    local_area: input.city ?? '',
    city: input.city ?? '',
    zone: input.province ?? 'Gauteng',
    country: 'ZA',
    code: input.postalCode ?? '',
    lat: input.lat ?? null,
    lng: input.lng ?? null,
  };
}

/** Quote a delivery. */
export async function getCourierRates(
  delivery: CourierAddress,
  parcels: CourierParcel[],
): Promise<{ ok: boolean; rates: CourierRate[]; error?: string }> {
  const res = await courierFetch<any>('/v3/rates', {
    method: 'POST',
    body: JSON.stringify({
      ...accountFields(),
      collection_address: collectionAddress(),
      delivery_address: delivery,
      parcels,
    }),
  });

  if (!res.ok) {
    return { ok: false, rates: [], error: res.error ?? `The Courier Guy returned ${res.status}` };
  }

  const raw = Array.isArray(res.data) ? res.data : (res.data as any)?.rates ?? [];
  const rates: CourierRate[] = (raw as any[])
    .map((r: any) => ({
      serviceLevelId: Number(r?.service_level?.id ?? 0),
      serviceLevelCode: r?.service_level?.code ?? '',
      serviceLevelName: r?.service_level?.name ?? 'Door delivery',
      serviceLevelDescription: r?.service_level?.description ?? '',
      rateCents: Math.round(Number(r?.rate ?? 0) * 100),
      chargedWeightKg: Number(r?.charged_weight ?? 0),
      collectionCutOff: r?.service_level?.collection_cut_off_time,
      deliveryFrom: r?.service_level?.delivery_date_from,
      deliveryTo: r?.service_level?.delivery_date_to,
    }))
    .filter((r) => r.rateCents > 0 && r.serviceLevelId > 0);

  return { ok: true, rates };
}

/** Book a shipment. The service level must come from a fresh quote. */
export async function createCourierShipment(params: {
  delivery: CourierAddress;
  parcels: CourierParcel[];
  serviceLevelId: number;
  orderNumber: string;
  recipientName: string;
  recipientPhone: string;
  recipientEmail?: string | null;
  buildingName?: string | null;
  deliveryInstructions?: string | null;
}): Promise<CourierShipmentResult> {
  const res = await courierFetch<any>('/v3/shipments', {
    method: 'POST',
    body: JSON.stringify({
      collection_address: collectionAddress(),
      delivery_address: params.delivery,
      parcels: params.parcels,
      service_level_id: params.serviceLevelId,
      order_reference: params.orderNumber,
      // Each contact needs an email address or a mobile number.
      contacts: [
        {
          name: params.recipientName,
          email: params.recipientEmail ?? undefined,
          mobile: params.recipientPhone || undefined,
        },
      ],
      building: params.buildingName ?? undefined,
      instructions: params.deliveryInstructions ?? undefined,
    }),
  });

  if (!res.ok) {
    return { ok: false, error: res.error ?? `The Courier Guy returned ${res.status}`, raw: res.data };
  }

  const data: any = res.data;
  const shipmentId = data?.id ?? data?.shipment_id ?? null;
  const trackingReference =
    data?.tracking_reference ?? data?.provider_shipment_id ?? data?.waybill ?? data?.tracking_number ?? null;

  return {
    ok: true,
    shipmentId: shipmentId != null ? String(shipmentId) : undefined,
    trackingReference: trackingReference != null ? String(trackingReference) : undefined,
    raw: data,
  };
}

/** Tracking events for a shipment. */
export async function getCourierTracking(trackingReference: string): Promise<{ ok: boolean; status?: string; events?: unknown[]; error?: string }> {
  const res = await courierFetch<any>(
    `/v3/tracking/shipments?tracking_reference=${encodeURIComponent(trackingReference)}`,
    { method: 'GET' },
  );
  if (!res.ok) return { ok: false, error: res.error ?? `The Courier Guy returned ${res.status}` };
  const data: any = res.data;
  const events = Array.isArray(data) ? data : (data?.tracking_events ?? data?.events ?? []);
  const status = data?.status ?? data?.tracking_status ?? events?.[events.length - 1]?.status;
  return { ok: true, status, events };
}

/** The waybill PDF link for a shipment (expires after 24 hours). */
export async function getWaybillUrl(shipmentId: string): Promise<string | null> {
  const res = await courierFetch<any>(`/v3/shipments/${encodeURIComponent(shipmentId)}/label`, { method: 'GET' });
  const url = (res.data as any)?.link ?? (res.data as any)?.url ?? (res.data as any)?.label ?? null;
  return url ? String(url) : null;
}
