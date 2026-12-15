// Tests de @money-pulse/checkout sur le code compilé (dist/), faux `fetch` et faux `window`.
// Aucun appel réseau réel.
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const pkg = require('../package.json');
const sdk = require('../dist/index.js');
const { MoneyPulse, MoneyPulseCheckout, MoneyPulseError } = sdk;

const SK = 'mp_test_sk_' + 'a'.repeat(64);
const PK = 'mp_test_pk_' + 'b'.repeat(64);
const CS = 'cs_' + 'a1b2c3d4e5f6a1b2c3d4e5f6';

let calls, replies, opened, listeners, popups;
const realFetch = globalThis.fetch;

function reply(status, body, type = 'application/json') {
  return () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': type } });
}
function fakeWindow() {
  opened = []; listeners = []; popups = [];
  globalThis.window = {
    open: (url) => { opened.push(url); const p = { closed: true }; popups.push(p); return p; },
    addEventListener: (t, h) => listeners.push(h),
    removeEventListener: (t, h) => { listeners = listeners.filter((x) => x !== h); },
  };
}

beforeEach(() => {
  calls = []; replies = [];
  delete globalThis.window;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined });
    const next = replies.shift();
    if (!next) throw new Error('no reply queued');
    return next();
  };
});
// La popup est surveillée toutes les 500 ms : on laisse passer un tour avant de retirer le faux window.
const tick = () => new Promise((r) => setTimeout(r, 600));
afterEach(async () => { globalThis.fetch = realFetch; if (globalThis.window) await tick(); delete globalThis.window; });

test('popup : avec sessionId, l\'adresse ne contient que la session (pas de montant)', () => {
  fakeWindow();
  MoneyPulseCheckout.open({ sessionId: CS });
  assert.equal(opened.length, 1);
  const u = new URL(opened[0]);
  assert.equal(u.origin, 'https://checkout.money-pulse.org');
  assert.equal(u.searchParams.get('session'), CS);
  assert.equal(u.searchParams.get('amount'), null);
  assert.equal(u.searchParams.get('pk'), null);
});

test('popup : une clé SECRÈTE passée en publicKey est refusée (jamais dans l\'adresse)', () => {
  fakeWindow();
  assert.throws(() => MoneyPulseCheckout.open({ publicKey: SK, amount: 1000, currency: 'XOF' }), /secret/i);
  assert.equal(opened.length, 0);
});

test('intégré : une clé SECRÈTE est refusée aussi', () => {
  fakeWindow();
  const container = { innerHTML: 'x', appendChild() {} };
  globalThis.document = { getElementById: () => container, createElement: () => ({ style: {}, setAttribute() {} }) };
  try {
    assert.throws(() => MoneyPulseCheckout.inline('mp', { publishableKey: SK, amount: 1000, currency: 'XOF' }), /secret/i);
  } finally { delete globalThis.document; }
});

test('popup : l\'ancien mode avec clé publique et montant fonctionne toujours', () => {
  fakeWindow();
  MoneyPulseCheckout.open({ publicKey: PK, amount: 1000, currency: 'XOF', reference: 'CMD-1' });
  const u = new URL(opened[0]);
  assert.equal(u.searchParams.get('pk'), PK);
  assert.equal(u.searchParams.get('amount'), '1000');
  assert.equal(u.searchParams.get('ref'), 'CMD-1');
});

test('popup : un message venant d\'une autre origine est ignoré', () => {
  fakeWindow();
  let ok = 0;
  MoneyPulseCheckout.open({ publicKey: PK, amount: 1000, currency: 'XOF', onSuccess: () => ok++ });
  for (const h of listeners) h({ origin: 'https://evil.example', data: { type: 'mp:success' } });
  assert.equal(ok, 0);
  // Règle durcie (10/12) : le message doit aussi venir de la fenêtre ouverte par le SDK (event.source).
  for (const h of [...listeners]) h({ origin: 'https://checkout.money-pulse.org', source: popups[0], data: { type: 'mp:success', data: {} } });
  assert.equal(ok, 1);
});

test('popup : un message de la bonne origine mais d\'une autre fenêtre est ignoré', () => {
  fakeWindow();
  let ok = 0;
  MoneyPulseCheckout.open({ sessionId: CS, onSuccess: () => ok++ });
  for (const h of [...listeners]) h({ origin: 'https://checkout.money-pulse.org', source: {}, data: { type: 'mp:success', data: {} } });
  assert.equal(ok, 0);
  for (const h of [...listeners]) h({ origin: 'https://checkout.money-pulse.org', source: popups[0], data: { type: 'mp:success', data: {} } });
  assert.equal(ok, 1);
});

test('serveur : clé publique refusée tout de suite', () => {
  assert.throws(() => new MoneyPulse({ apiKey: PK }), (e) => e instanceof MoneyPulseError && e.code === 'secret_key_required');
});

test('serveur : clé secrète refusée dans un navigateur (sauf option explicite)', () => {
  fakeWindow();
  assert.throws(() => new MoneyPulse({ apiKey: SK }), (e) => e.code === 'browser_not_allowed');
  assert.doesNotThrow(() => new MoneyPulse({ apiKey: SK, dangerouslyAllowBrowser: true }));
});

test('serveur : adresse de base HTTPS obligatoire (sauf localhost)', () => {
  assert.throws(() => new MoneyPulse({ apiKey: SK, baseUrl: 'http://api.example.com' }), MoneyPulseError);
  assert.doesNotThrow(() => new MoneyPulse({ apiKey: SK, baseUrl: 'http://localhost:3000' }));
});

test('serveur : redirections jamais suivies, version du SDK alignée', async () => {
  replies.push(reply(200, { success: true, data: { status: 'pending' } }));
  await new MoneyPulse({ apiKey: SK }).payments.retrieve('tx_1');
  assert.equal(calls[0].init.redirect, 'error');
  assert.equal(calls[0].headers['X-SDK'], `@money-pulse/checkout/${pkg.version}`);
});

test('serveur : clé d\'idempotence envoyée pour un paiement', async () => {
  replies.push(reply(201, { success: true, data: { transactionId: 'tx_1' } }));
  await new MoneyPulse({ apiKey: SK }).payments.create({ amount: 1000, currency: 'XOF', customer: { email: 'a@b.co' }, callbackUrl: 'https://x.y/wh' });
  assert.ok(calls[0].headers['Idempotency-Key']);
});

test('serveur : code d\'erreur de l\'API (errorCode) conservé', async () => {
  replies.push(reply(403, { success: false, error: 'Account email is not verified.', errorCode: 'EMAIL_NOT_VERIFIED' }));
  await assert.rejects(new MoneyPulse({ apiKey: SK }).payments.retrieve('tx_1'), (e) => e.statusCode === 403 && e.code === 'EMAIL_NOT_VERIFIED');
});

test('serveur : réponse non JSON = erreur propre avec le statut', async () => {
  replies.push(reply(502, '<html>Bad gateway</html>', 'text/html'));
  await assert.rejects(new MoneyPulse({ apiKey: SK }).payments.retrieve('tx_1'), (e) => e instanceof MoneyPulseError && e.statusCode === 502);
});

test('serveur : sessions de paiement (POST /api/v1/checkout-sessions)', async () => {
  replies.push(reply(201, { success: true, data: { id: CS, url: 'https://checkout.money-pulse.org/?session=' + CS, expiresAt: 'x', environment: 'sandbox' } }));
  const s = await new MoneyPulse({ apiKey: SK }).checkoutSessions.create({ amount: 1000, currency: 'XOF' });
  assert.ok(calls[0].url.endsWith('/api/v1/checkout-sessions'));
  assert.equal(s.id, CS);
});

test('serveur : statut d\'un virement (GET /api/v1/payouts/:id/status)', async () => {
  replies.push(reply(200, { success: true, data: { status: 'completed' } }));
  const r = await new MoneyPulse({ apiKey: SK }).payouts.retrieve('po_1');
  assert.ok(calls[0].url.endsWith('/api/v1/payouts/po_1/status'));
  assert.equal(r.status, 'completed');
});

test('serveur : virement, le nom du bénéficiaire est envoyé en firstName/lastName (champs lus par l\'API)', async () => {
  replies.push(reply(201, { success: true, data: {} }));
  await new MoneyPulse({ apiKey: SK }).payouts.create({ amount: 1000, currency: 'XOF', recipient: { type: 'mobile_money', phone: '+2250700000000', name: 'Jean Kouassi Yao' } });
  assert.equal(calls[0].body.recipient.firstName, 'Jean');
  assert.equal(calls[0].body.recipient.lastName, 'Kouassi Yao');
  assert.ok(calls[0].headers['Idempotency-Key']);
});

test('serveur : coupure pendant la lecture du corps = erreur réseau (jamais un succès vide)', async () => {
  replies.push(() => {
    const body = new ReadableStream({ start(c) { c.error(new Error('socket hang up')); } });
    return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
  });
  await assert.rejects(new MoneyPulse({ apiKey: SK }).payments.retrieve('tx_1'), (e) => e instanceof MoneyPulseError && e.code === 'network_error');
});

test('serveur : réponse 200 vide = invalid_response (pas null)', async () => {
  replies.push(reply(200, ''));
  await assert.rejects(new MoneyPulse({ apiKey: SK }).payouts.retrieve('po_1'), (e) => e instanceof MoneyPulseError && e.code === 'invalid_response');
});

test('serveur : virement créé, payoutId de l\'API recopié dans id', async () => {
  replies.push(reply(201, { success: true, data: { payoutId: 'po_9', status: 'pending', amount: 1000, currency: 'XOF' } }));
  const p = await new MoneyPulse({ apiKey: SK }).payouts.create({ amount: 1000, currency: 'XOF', recipient: { phone: '+2250700000000' } });
  assert.equal(p.payoutId, 'po_9');
  assert.equal(p.id, 'po_9');
});

test('serveur : identifiant « . » ou « .. » refusé sans appel', async () => {
  const mp = new MoneyPulse({ apiKey: SK });
  for (const bad of ['.', '..', '']) {
    await assert.rejects(mp.payouts.retrieve(bad), (e) => e instanceof MoneyPulseError && e.code === 'validation_error', JSON.stringify(bad));
  }
  assert.equal(calls.length, 0);
});
