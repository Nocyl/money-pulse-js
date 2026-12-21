# Changelog — @money-pulse/checkout

Format : [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/), versions : [SemVer](https://semver.org/lang/fr/).

## 2.2.1 — 2026-12-10

Corrections après relecture de la 2.2.0 (non publiée seule : publiez directement la 2.2.1). Aucune méthode retirée.

### Sécurité
- Fenêtre de paiement (popup) : un message n'est accepté que s'il vient de la fenêtre ouverte par le SDK (`event.source`), en plus de l'origine. Une autre fenêtre du même site ne peut plus annoncer un faux paiement réussi. Déjà le cas pour le mode intégré (iframe).

### Corrigé
- Un identifiant vide, `.` ou `..` est refusé (`validation_error`) sans appel : l'URL retirait ces segments et l'appel visait une autre route.
- Une coupure pendant la lecture de la réponse rejette avec `network_error` (avant : la promesse se résolvait avec `null`). Un succès au corps vide rejette avec `invalid_response`.
- `payouts.create()` renvoie `id` rempli : l'API répond `payoutId`, que le type annonçait sous le nom `id` (resté vide). `payoutId` est aussi exposé.

## 2.2.0 — 2026-12-10

La 2.1.0 n'a jamais été publiée : son contenu (popup/iframe d'abonnement) est inclus ici.

### Sécurité
- **Sessions de paiement** : `MoneyPulseCheckout.open({ sessionId })` et `inline(id, { sessionId })`. La session est créée par votre serveur (`mp.checkoutSessions.create`, clé secrète) ; l'adresse de la page ne contient plus que `cs_…` : montant, devise, référence et coordonnées de l'acheteur ne passent plus par le navigateur. L'ancien mode (clé publique + montant) fonctionne toujours.
- **Clé secrète refusée dans `open()` / `inline()`** : passée par erreur en `publicKey`, elle finissait dans l'adresse de la page (historique, journaux, en-tête Referer).
- **Changement de comportement** : `new MoneyPulse({ apiKey })` **lève une erreur** dans un navigateur (avant : simple avertissement console), car la clé secrète y serait lisible par tout visiteur. Option `dangerouslyAllowBrowser: true` pour un serveur qui définit `window`.
- Clé publique refusée par `new MoneyPulse()` (code `secret_key_required`).
- `baseUrl` en HTTPS obligatoire (http seulement pour localhost) ; redirections jamais suivies.
- Outils de construction mis à jour (vite 7) : 5 failles de développement corrigées, `npm audit` à 0. Aucune dépendance n'est livrée aux marchands.

### Corrigé
- `payouts.create` : `recipient.name` était ignoré par l'API ; il est maintenant envoyé en `firstName` / `lastName` (ou passez-les directement).
- `payouts.retrieve` / `verify` levaient « non supporté » alors que l'API expose `GET /api/v1/payouts/:id/status` : elles l'appellent désormais.
- Code d'erreur de l'API (`errorCode`, ex. `EMAIL_NOT_VERIFIED`) conservé dans `error.code` ; réponse non JSON gérée proprement.
- Identifiants encodés dans les adresses ; version envoyée dans `X-SDK` alignée sur le package.
- `exports` : `types` en premier (résolution TypeScript correcte).

### Ajouté
- `mp.checkoutSessions.create()`, `buildCheckoutUrl()`, constante `SDK_VERSION`.
- Vrais tests (`npm test`, 15 tests, faux serveur et faux navigateur) à la place de `echo 'Tests passed'`.

## 2.0.3

Dernière version publiée avant celle-ci.
