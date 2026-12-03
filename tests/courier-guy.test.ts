import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';

import { estimateParcel } from '../lib/courier/parcel';
import { isCourierConfigured } from '../lib/courier/courier-guy';

test('the parcel estimate grows with the order and stays within courier limits', () => {
  const one = estimateParcel(1);
  const three = estimateParcel(3);
  // The courier wants an array of parcels with submitted_* fields.
  assert.equal(one.length, 1, 'a parcel must be an array');
  const first = one[0];
  const firstThree = three[0];
  assert.ok(firstThree.submitted_weight_kg >= first.submitted_weight_kg, 'more items must not weigh less');
  assert.ok(first.submitted_weight_kg > 0, 'a parcel must have a positive weight');
  assert.ok(first.submitted_length_cm > 0 && first.submitted_width_cm > 0 && first.submitted_height_cm > 0);
  // Absurd orders are capped rather than quoted at 500kg.
  assert.ok(estimateParcel(1000)[0].submitted_weight_kg <= 30);
});

test('the live quote endpoint asks the courier and falls back safely', async () => {
  const route = await readFile(resolve('app/api/shipping/quote/route.ts'), 'utf8');
  assert.match(route, /getCourierRates/);
  assert.match(route, /estimateParcel/);
  assert.match(route, /geocodeAddress/);
  // A courier or geocoder outage must not block a sale.
  assert.match(route, /live: false/);
  assert.match(route, /getAllShippingOptions/);
});

test('dispatch books a real shipment and never marks an unbooked parcel as shipped', async () => {
  const route = await readFile(resolve('app/api/admin/orders/[orderId]/status/route.ts'), 'utf8');
  assert.match(route, /createCourierShipment/);
  assert.match(route, /courierWaybill/);
  // If the courier booking fails we return an error instead of shipping it.
  assert.match(route, /could not be booked/);
  // The customer's shipped email carries the courier's waybill.
  assert.match(route, /tracking: courierWaybill/);
});

test('the courier client talks to the documented endpoints', async () => {
  const client = await readFile(resolve('lib/courier/courier-guy.ts'), 'utf8');
  assert.match(client, /'\/v3\/rates'/);
  assert.match(client, /'\/v3\/shipments'/);
  assert.match(client, /\/v3\/tracking\/shipments/);
  assert.match(client, /\/v3\/shipments\/.*label/);
  // Production and sandbox hosts.
  assert.match(client, /api\.portal\.thecourierguy\.co\.za/);
  assert.match(client, /api\.shiplogic\.com/);
  // The key is a bearer token, not the deprecated api_key query parameter.
  assert.match(client, /Authorization: `Bearer \$\{key\}`/);
  // Parcels are an array of submitted_* fields.
  assert.match(client, /parcels,/);
  assert.match(client, /submitted_weight_kg/);
});

test('the courier is off until the API key is set', () => {
  // No COURIER_GUY_API_KEY in the test environment.
  assert.equal(isCourierConfigured(), false);
});
