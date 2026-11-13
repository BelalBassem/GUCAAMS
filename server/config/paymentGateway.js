// Paymob (Egypt) test-mode adapter for extra-hours gateway payments (Mariam, #91, #93).
// Uses Paymob's Intention API and Unified Checkout. Card details are typed on Paymob's
// own page; this server never sees or stores card numbers, CVVs or gateway passwords.
//
// Keys come from server/.env: PAYMOB_SECRET_KEY, PAYMOB_PUBLIC_KEY, PAYMOB_API_KEY,
// PAYMOB_HMAC_SECRET, PAYMOB_INTEGRATION_ID. Endpoints confirmed against the sandbox
// on 13 Nov 2026.

const PAYMOB_API = 'https://accept.paymob.com';
const CHECKOUT_URL = 'https://eg.checkout.paymob.com/';
const TIMEOUT_MS = 15000;

// Paymob requires billing data; the User model has no phone or address, so test
// payments send placeholders with the student's name and GUC email (Mariam, 13 Nov 2026).
export const PLACEHOLDER_PHONE = '+201000000000';
const PLACEHOLDER = 'NA';

const gatewayError = (status, code, message) => Object.assign(new Error(message), { status, code });
const unavailable = () => gatewayError(502, 'GATEWAY_UNAVAILABLE', 'The payment gateway could not be reached. Please try again later.');

function settings(...names) {
  const values = Object.fromEntries(names.map((name) => [name, process.env[name]?.trim()]));
  if (names.some((name) => !values[name])) {
    throw gatewayError(503, 'GATEWAY_NOT_CONFIGURED', 'Gateway payments are not configured on this server.');
  }
  return values;
}

async function callPaymob(path, init) {
  let response;
  try {
    response = await fetch(`${PAYMOB_API}${path}`, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw unavailable();
  }
  const body = await response.json().catch(() => null);
  return { ok: response.ok, status: response.status, body };
}

const toCents = (amount) => Math.round(amount * 100);

function billingFor(customer) {
  const [firstName, ...rest] = String(customer.fullName ?? '').trim().split(/\s+/).filter(Boolean);
  return {
    first_name: firstName ?? PLACEHOLDER, last_name: rest.join(' ') || PLACEHOLDER,
    email: customer.email, phone_number: PLACEHOLDER_PHONE,
    apartment: PLACEHOLDER, floor: PLACEHOLDER, street: PLACEHOLDER, building: PLACEHOLDER,
    city: PLACEHOLDER, state: PLACEHOLDER, country: 'EGY',
  };
}

// Creates a Paymob payment intention for the whole amount (EGP) and returns where to
// send the student. `reference` comes back on the transaction as merchant_order_id.
export async function createCheckout({ amount, reference, description, customer, returnUrl, expiresInSeconds }) {
  const env = settings('PAYMOB_SECRET_KEY', 'PAYMOB_PUBLIC_KEY', 'PAYMOB_INTEGRATION_ID');
  const amountCents = toCents(amount);
  const { ok, body } = await callPaymob('/v1/intention/', {
    method: 'POST',
    headers: { Authorization: `Token ${env.PAYMOB_SECRET_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      amount: amountCents, currency: 'EGP', payment_methods: [Number(env.PAYMOB_INTEGRATION_ID)],
      items: [{ name: description, amount: amountCents, description, quantity: 1 }],
      billing_data: billingFor(customer), special_reference: reference,
      redirection_url: returnUrl, expiration: expiresInSeconds,
    }),
  });
  if (!ok || !body?.id || !body?.client_secret || body?.intention_order_id == null) throw unavailable();
  const query = new URLSearchParams({ publicKey: env.PAYMOB_PUBLIC_KEY, clientSecret: body.client_secret });
  return { intentionId: String(body.id), orderId: String(body.intention_order_id), checkoutUrl: `${CHECKOUT_URL}?${query}` };
}
