# @money-pulse/checkout

Official JavaScript/TypeScript SDK for [Money-Pulse](https://money-pulse.org) — Accept payments and process payouts across Africa.

## Installation

```bash
npm install @money-pulse/checkout
```

> **Deux clés, deux usages.** Clé **publique** (`mp_live_pk_…` / `mp_test_pk_…`) : seulement dans la page, pour `MoneyPulseCheckout`. Clé **secrète** (`mp_live_sk_…` / `mp_test_sk_…`) : seulement sur votre serveur, pour `new MoneyPulse()`. Le SDK refuse toute inversion.

## Recommandé : session de paiement (le montant reste sur votre serveur)

```typescript
// Serveur (Node) — clé secrète
import { MoneyPulse } from '@money-pulse/checkout';
const mp = new MoneyPulse({ apiKey: process.env.MP_SECRET_KEY! });

const session = await mp.checkoutSessions.create({
  amount: 10000,
  currency: 'XOF',
  reference: 'CMD-1234',
  returnUrl: 'https://your-site.com/thank-you', // domaine déclaré dans votre application
});
// Renvoyez session.id (cs_…) à votre page, ou redirigez vers session.url
```

```html
<!-- Navigateur -->
<script src="https://sdk.money-pulse.org/v1/checkout.js"></script>
<script>
MoneyPulseCheckout.open({
  sessionId: 'cs_…', // reçu de votre serveur
  onSuccess: (r) => { /* affichez « merci » ; la preuve du paiement = le webhook */ },
  onError: (e) => console.error(e),
});
</script>
```

`onSuccess` côté navigateur ne prouve rien (un visiteur peut l'imiter) : livrez seulement après le webhook signé `payment.succeeded`, ou après `mp.payments.retrieve(id)` côté serveur **avec `status === 'completed'`** (un paiement `pending` a déjà le bon montant), en vérifiant aussi montant et devise.

## Ancien mode (toujours accepté) : clé publique et montant dans la page

```javascript
MoneyPulseCheckout.open({
  publicKey: 'mp_live_pk_…',
  amount: 5000,
  currency: 'XOF',
  onSuccess: (r) => console.log('Paid:', r),
});
```

## Payouts (serveur)

```typescript
const payout = await mp.payouts.create({
  amount: 50000,
  currency: 'XOF',
  country: 'CI',
  recipient: { phone: '+22507000000', firstName: 'Jean', lastName: 'Kouassi' },
});
const status = await mp.payouts.retrieve(payout.id); // id = payoutId renvoyé par l'API
```

## Webhooks (vérification de signature)

Money-Pulse signe chaque webhook : `X-MoneyPulse-Signature` = HMAC-SHA256 hexadécimal du corps **brut** avec votre secret de webhook. Sur Node, le plus simple est `@moneypulse/node` (`mp.webhooks.constructEvent`). À la main :

```typescript
import crypto from 'crypto';
import express from 'express';

const app = express();
app.post('/webhook', express.raw({ type: '*/*' }), (req, res) => {
  const header = String(req.headers['x-moneypulse-signature'] || '');
  const expected = crypto.createHmac('sha256', process.env.MP_WEBHOOK_SECRET!).update(req.body).digest();
  const given = /^[0-9a-f]{64}$/i.test(header) ? Buffer.from(header, 'hex') : Buffer.alloc(0);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return res.status(401).end();

  const event = JSON.parse(req.body.toString('utf8')); // { event, created, data }
  // Ignorez une livraison déjà traitée : req.headers['x-moneypulse-delivery-id']
  switch (event.event) {
    case 'payment.succeeded': /* vérifiez montant + devise, puis livrez */ break;
    case 'payment.failed': break;
    case 'payout.completed': break;
  }
  res.json({ received: true });
});
```

## Tests sans argent réel

Utilisez vos clés de test (`mp_test_sk_…` / `mp_test_pk_…`). Attention : un champ `simulate: true` placé à la racine de la requête est **ignoré** par l'API (le paiement serait réel en production).

## Apparence

Le SDK ne transporte aucune couleur : la page de paiement applique la charte Money-Pulse (bleu et noir) ou la couleur de votre marque, réglée dans le tableau de bord.

## Common errors

| Code | Meaning |
|------|---------|
| `invalid_amount` | Amount outside method min/max |
| `unsupported_country` | No gateway covers this country/currency |
| `insufficient_balance` | Payout > available merchant balance |
| `gateway_unavailable` | All gateways failed; retry later |
| `invalid_signature` | Webhook HMAC mismatch (check secret) |
| `EMAIL_NOT_VERIFIED` | Le compte propriétaire de la clé n'a pas vérifié son e-mail |
| `secret_key_required` | Clé publique utilisée là où il faut la clé secrète |
| `browser_not_allowed` | `new MoneyPulse()` appelé dans un navigateur |

## Supported coverage

76+ countries, 19 gateways, 55+ currencies. See [docs.money-pulse.org](https://docs.money-pulse.org).

## Développement

Le paquet publié tourne sur Node 18 ou plus. Pour le **développer** (compilation du fichier navigateur avec Vite 7), il faut Node `^20.19.0` ou `>=22.12.0`.

```bash
npm install
npm test          # construit puis lance les tests (aucun appel réseau)
npm run build:cdn # fichier navigateur dist/checkout.js (à déposer sur sdk.money-pulse.org)
```

## License

MIT © NOCYL-PULSE
