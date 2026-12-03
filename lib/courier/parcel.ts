import type { CourierParcel } from './courier-guy';

/**
 * Parcel size and weight for a courier quote.
 *
 * Our products do not carry a weight or dimensions yet, so we estimate from
 * the item count and let the estimate be corrected with environment
 * variables. TCG's rating is per kilogram, so the estimate directly affects
 * what the customer is charged — over-estimating costs us margin,
 * under-estimating surprises the customer at delivery.
 *
 * The defaults are deliberately conservative for clothing: a folded garment
 * is roughly 0.5kg and a shoebox adds a little.
 */

/** Estimated weight per item, in kg. */
const ITEM_WEIGHT_KG = Number(process.env.COURIER_GUY_ITEM_WEIGHT_KG ?? 0.5);

/** Estimated volume per item, in cm³ (a folded garment ≈ 30 × 20 × 8). */
const ITEM_VOLUME_CM3 = Number(process.env.COURIER_GUY_ITEM_VOLUME_CM3 ?? 4800);

/** Parcel dimensions we ask the courier to allow for. */
const PARCEL_CM = {
  length: Number(process.env.COURIER_GUY_PARCEL_LENGTH_CM ?? 45),
  width: Number(process.env.COURIER_GUY_PARCEL_WIDTH_CM ?? 35),
  height: Number(process.env.COURIER_GUY_PARCEL_HEIGHT_CM ?? 25),
};

/** Parcels above this weight need a special arrangement, so we cap the quote. */
const MAX_ESTIMATED_KG = 30;

export function estimateParcel(itemCount: number): CourierParcel[] {
  const count = Math.max(1, Math.floor(itemCount || 1));
  const actualKg = count * ITEM_WEIGHT_KG;
  // Volume-based weight (the courier bills the greater of actual vs volumetric).
  const volumetricKg = (ITEM_VOLUME_CM3 * count) / 5000;
  const weight = Math.min(MAX_ESTIMATED_KG, Math.max(actualKg, volumetricKg));

  // The courier expects the parcels as an array of submitted_* fields.
  return [
    {
      submitted_length_cm: PARCEL_CM.length,
      submitted_width_cm: PARCEL_CM.width,
      submitted_height_cm: PARCEL_CM.height,
      submitted_weight_kg: Number(weight.toFixed(2)),
    },
  ];
}
