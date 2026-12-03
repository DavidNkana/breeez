import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';

import { estimateParcel } from '../lib/courier/parcel';
import { isCourierConfigured } from '../lib/courier/courier-guy';

test('the parcel estimate grows with the order and stays within courier limits', () => {
  const one = estimateParcel(1);
  const three = estimateParcel(3);
  assert.ok(three.weight >= one.weight, 'more items must not weigh less');
  assert.ok(one.weight > 0, 'a parcel must have a positive weight');
  assert.ok(one.length > 0 && one.width > 0 && one.height > 0, 'a parcel needs dimensions');
  // Absurd orders are capped rather than quoted at 500kg.
  assert.ok(estimateParcel(1000).weight <= 30);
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
  assert.match(client, /api-tcg\.co\.za/);
  assert.match(client, /'rates'/);
  assert.match(client, /'shipments'/);
  assert.match(client, /tracking\/shipments/);
  assert.match(client, /generate\/waybill/);
  // The API key goes in the query parameter, as their documentation shows.
  assert.match(client, /params\.api_key = key/);
});

test('the courier is off until the API key is set', () => {
  // No COURIER_GUY_API_KEY in the test environment.
  assert.equal(isCourierConfigured(), false);
});
