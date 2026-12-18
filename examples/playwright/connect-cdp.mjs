import { chromium } from 'playwright';

const API_BASE = process.env.TABGECKO_API_URL || 'http://127.0.0.1:47300';
const API_TOKEN = process.env.TABGECKO_API_TOKEN || process.env.ADBR_API_TOKEN || '';
const PROFILE_ID = process.env.TABGECKO_PROFILE_ID || '';

if (!API_TOKEN || !PROFILE_ID) {
  console.error('Set TABGECKO_API_TOKEN and TABGECKO_PROFILE_ID before running this example.');
  process.exit(1);
}

async function api(method, path, body) {
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${API_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(`${method} ${path} failed (${res.status}): ${JSON.stringify(data)}`);
  }
  return data;
}

const started = await api('POST', `/api/v1/profiles/${encodeURIComponent(PROFILE_ID)}/start`, {});
const cdpEndpoint =
  started?.data?.cdpUrl ||
  started?.data?.wsEndpoint ||
  started?.cdpUrl ||
  started?.wsEndpoint;

if (!cdpEndpoint) {
  throw new Error('No CDP endpoint returned by TabGecko start response.');
}

const browser = await chromium.connectOverCDP(cdpEndpoint);
try {
  const context = browser.contexts()[0] || (await browser.newContext());
  const page = context.pages()[0] || (await context.newPage());
  await page.goto('https://tabgecko.com/tools/fingerprint-checker/', { waitUntil: 'networkidle' });
  console.log('Page title:', await page.title());
} finally {
  await browser.close();
  await api('POST', `/api/v1/profiles/${encodeURIComponent(PROFILE_ID)}/stop`, {});
}
