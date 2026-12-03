/**
 * The Courier Guy API connectivity check.
 *
 * Run it on the machine that has your API key:
 *
 *   node scripts/check-courier-api.mjs YOUR_API_KEY
 *   (or) COURIER_GUY_API_KEY=YOUR_API_KEY node scripts/check-courier-api.mjs
 *
 * It tries each documented host and a couple of ways of sending the key, and
 * prints the status and the first part of the body for each attempt.
 *
 * What to look for:
 *   - a JSON body (any status) means the route exists — you then have the
 *     right host and can read the error message
 *   - "Not Found" HTML for every attempt means the key is not accepted on
 *     that host (The Courier Guy answers 404 rather than 401 for a key it
 *     does not recognise), so try the sandbox host or regenerate the key
 */
const KEY = process.argv[2] || process.env.COURIER_GUY_API_KEY || '';
const HOSTS = [
  process.env.COURIER_GUY_API_URL,
  // Production (The Courier Guy / Ship Logic).
  'https://api.portal.thecourierguy.co.za',
  // Sandbox.
  'https://api.shiplogic.com',
].filter(Boolean);

const BODY = {
  collection_address: {
    lat: -25.8603,
    lng: 28.1992,
    street_address: 'Heuwel Avenue, Centurion Mall',
    local_area: 'Centurion Mall',
    suburb: 'Centurion',
    city: 'Centurion',
    code: '0157',
    zone: 'GP',
    country: 'South Africa',
    entered_address: 'Heuwel Ave, Centurion Mall, Centurion, 0157',
    type: 'business',
    company: 'Evasale',
  },
  delivery_address: {
    lat: -25.7479,
    lng: 28.2293,
    street_address: '48 Erlanger Street',
    local_area: 'Brooklyn',
    suburb: 'Brooklyn',
    city: 'Pretoria',
    code: '0181',
    zone: 'GP',
    country: 'South Africa',
    entered_address: '48 Erlanger St, Brooklyn, Pretoria, 0181',
    type: 'residential',
  },
  parcel: { weight: 1, length: 45, width: 35, height: 25 },
};

function summarise(text) {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!flat) return '(empty body)';
  if (/^\s*<!DOCTYPE/i.test(flat)) return 'HTML page (not a JSON API response)';
  return flat.slice(0, 320);
}

async function attempt(label, url, init) {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(15000) });
    const text = await res.text();
    console.log(
      `\n${res.status} ${res.statusText}  ${label}\n    ${summarise(text)}`,
    );
    return { status: res.status, body: text };
  } catch (error) {
    console.log(`\nERROR  ${label}\n    ${error instanceof Error ? error.message : 'unknown'}`);
    return { status: 0, body: '' };
  }
}

async function main() {
  if (!KEY) {
    console.error('No API key. Usage: node scripts/check-courier-api.mjs YOUR_API_KEY');
    process.exit(1);
  }
  console.log(`Testing The Courier Guy API with key ${KEY.slice(0, 6)}…\n${'='.repeat(60)}`);

  for (const host of HOSTS) {
    const base = host.replace(/\/+$/, '');
    console.log(`\n--- ${base} ---`);

    // 1. key as a bearer token (the documented way)
    await attempt(`POST ${base}/v3/rates  (Authorization: Bearer)`, `${base}/v3/rates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` },
      body: JSON.stringify(BODY),
    });

    // 2. key as a query parameter (older style, still worth trying)
    await attempt(`POST ${base}/v3/rates?api_key=…`, `${base}/v3/rates?api_key=${encodeURIComponent(KEY)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(BODY),
    });

    // 3. key as a dedicated header
    await attempt(`POST ${base}/rates  (X-Api-Key)`, `${base}/rates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Api-Key': KEY },
      body: JSON.stringify(BODY),
    });
  }

  console.log(`\n${'='.repeat(60)}\nDone. A JSON body (even an error) means the route is live.`);
}

main();
