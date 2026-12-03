/**
 * Evasale shipping.
 *
 * The Courier Guy is the only customer-facing courier. Real rates come from
 * The Courier Guy's own API (lib/courier/courier-guy.ts) through
 * /api/shipping/quote; the flat rate below is the fallback used when the
 * courier is not configured or unreachable, so a sale is never blocked.
 */

export type ShippingMethod = 'tcg_door';

export type ShippingQuote = {
  method: ShippingMethod;
  label: string;
  description: string;
  costCents: number;
  estimatedDays: string;
};

const RATES: Record<ShippingMethod, Omit<ShippingQuote, 'method'>> = {
  tcg_door: {
    label: 'Door Delivery (The Courier Guy)',
    description: 'Standard delivery to your address',
    costCents: 8900,
    estimatedDays: '2-5 working days'
  }
};

export function isMetroPostalCode(postalCode: string): boolean {
  // Major SA metros: JHB (2000), CPT (8000), DBN (4000), PTA (0001-0187)
  const pc = parseInt(postalCode, 10);
  if (isNaN(pc)) return false;
  return (
    (pc >= 2000 && pc <= 2199) ||  // JHB area
    (pc >= 8000 && pc <= 8099) ||  // CPT area
    (pc >= 4000 && pc <= 4099) ||  // DBN area
    (pc >= 1 && pc <= 187)          // PTA area
  );
}

export function getAllShippingOptions(_postalCode?: string): ShippingQuote[] {
  return (Object.keys(RATES) as ShippingMethod[]).map((method) => ({
    method,
    ...RATES[method]
  }));
}

export function calculateShippingCents(method: ShippingMethod, _subtotalCents: number): number {
  return RATES[method].costCents;
}

export type ShippingAddress = {
  line1: string;
  line2?: string | null;
  city: string;
  province: string;
  postal_code: string;
};

