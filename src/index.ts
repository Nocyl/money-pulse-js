/**
 * Money-Pulse JavaScript SDK
 * Official SDK for integrating Money-Pulse payments and payouts.
 * @module @money-pulse/checkout
 */

export const SDK_VERSION = '2.2.1';

export interface MoneyPulseConfig {
  /** Votre clé SECRÈTE (mp_live_sk_… ou mp_test_sk_…), côté serveur uniquement. */
  apiKey: string;
  baseUrl?: string;
  timeout?: number;
  /**
   * Refusé par défaut : `new MoneyPulse()` dans un navigateur exposerait votre clé
   * secrète à n'importe quel visiteur. Ne mettez `true` que pour un environnement
   * serveur qui définit `window` (certains outils de rendu), jamais pour une vraie page.
   */
  dangerouslyAllowBrowser?: boolean;
}

export interface CreatePaymentParams {
  amount: number;
  currency: string;
  /** ISO 3166-1 alpha-2. Optionnel si customer.phone est un E.164 valide : le pays est alors deduit automatiquement (voir la doc /payments/initiate). */
  country?: string;
  description?: string;
  customer: { email: string; phone?: string; name?: string };
  methods?: string[];
  callbackUrl: string;
  returnUrl?: string;
  metadata?: Record<string, any>;
  /**
   * AUDIT 14/08/2026 : optionnel — si absent, un identifiant est généré
   * automatiquement pour chaque appel à create() (voir HttpClient.request()).
   * Fournissez le vôtre si vous voulez contrôler vous-même la fenêtre de
   * déduplication d'un retry réseau (ex. réutiliser le même id pour
   * plusieurs tentatives d'UN MÊME paiement logique).
   */
  idempotencyKey?: string;
}

export interface PaymentResponse {
  id: string;
  status: string;
  amount: number;
  currency: string;
  checkoutUrl: string;
  createdAt: string;
  expiresAt: string;
}

export interface CreatePayoutParams {
  amount: number;
  currency: string;
  /** ISO 3166-1 alpha-2. Optionnel si recipient.phone est un E.164 valide : le pays est alors deduit automatiquement. */
  country?: string;
  recipient: {
    type?: string;
    phone: string;
    /** Nom complet ; découpé en firstName / lastName si ceux-ci ne sont pas fournis. */
    name?: string;
    firstName?: string;
    lastName?: string;
    email?: string;
  };
  description?: string;
  metadata?: Record<string, any>;
  /**
   * AUDIT 14/08/2026 (IMPORTANT pour un payout — de l'argent quitte
   * réellement le compte) : optionnel, généré automatiquement si absent.
   * Voir CreatePaymentParams.idempotencyKey pour l'explication complète.
   */
  idempotencyKey?: string;
}

export interface PayoutResponse {
  /** Identifiant du virement (recopié depuis `payoutId` à la création). */
  id: string;
  /** Nom du champ renvoyé par l'API à la création. */
  payoutId?: string;
  status: string;
  amount: number;
  currency: string;
  createdAt: string;
}

export interface ApiResponse<T> {
  success: boolean;
  data: T;
  message?: string;
  error?: string;
}

const SECRET_KEY_RE = /^mp_(live|test)_sk_/;
const PUBLIC_KEY_RE = /^mp_(live|test)_pk_/;

function assertSafeBaseUrl(raw: string): string {
  let u: URL;
  try { u = new URL(raw); } catch { throw new MoneyPulseError('baseUrl is not a valid URL', 'invalid_base_url', 0); }
  const local = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) {
    throw new MoneyPulseError('baseUrl must use https (http is only allowed for localhost)', 'invalid_base_url', 0);
  }
  return raw.replace(/\/+$/, '');
}

function errorMessage(json: any): string | undefined {
  if (!json || typeof json !== 'object') return undefined;
  if (typeof json.error === 'string') return json.error;
  if (json.error && typeof json.error.message === 'string') return json.error.message;
  if (typeof json.message === 'string') return json.message;
  return undefined;
}

class MoneyPulseError extends Error {
  code: string;
  statusCode: number;
  constructor(message: string, code: string, statusCode: number) {
    super(message);
    this.name = 'MoneyPulseError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

/**
 * AUDIT 14/08/2026 : génère une clé d'idempotence par défaut pour chaque
 * appel create() qui n'en fournit pas une soi-même. Utilise
 * crypto.randomUUID() quand disponible (Node ≥14.17 et tous les
 * navigateurs modernes via l'API Web Crypto), avec un repli simple pour
 * les environnements plus anciens plutôt que de faire échouer le SDK.
 */
function generateIdempotencyKey(): string {
  const g: any = globalThis as any;
  if (g.crypto?.randomUUID) return g.crypto.randomUUID();
  // Repli RFC4122 v4 approximatif -- suffisant pour l'usage de
  // déduplication visé ici, pas pour un besoin cryptographique.
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

class HttpClient {
  private baseUrl: string;
  private secretKey: string;
  private timeout: number;

  constructor(config: MoneyPulseConfig) {
    if (!config || !config.apiKey) throw new MoneyPulseError('apiKey is required', 'authentication_error', 0);
    if (PUBLIC_KEY_RE.test(config.apiKey)) {
      throw new MoneyPulseError(
        'new MoneyPulse() needs your SECRET key (mp_live_sk_… / mp_test_sk_…), server side only. ' +
        'The public key is only for MoneyPulseCheckout.open() / inline().',
        'secret_key_required', 0
      );
    }
    // Une clé secrète dans un navigateur = lisible par tout visiteur (créer des paiements,
    // rembourser, virer). Refus net, plus seulement un avertissement.
    if (typeof window !== 'undefined' && config.dangerouslyAllowBrowser !== true) {
      throw new MoneyPulseError(
        'new MoneyPulse({ apiKey }) must never run in a browser: it would expose your SECRET key. ' +
        'Create a checkout session on your server (mp.checkoutSessions.create) and open it with ' +
        'MoneyPulseCheckout.open({ sessionId }).',
        'browser_not_allowed', 0
      );
    }
    this.baseUrl = assertSafeBaseUrl(config.baseUrl || 'https://api.money-pulse.org');
    this.secretKey = config.apiKey;
    this.timeout = config.timeout || 30000;
  }

  async request<T>(method: string, path: string, body?: any, idempotencyKey?: string): Promise<T> {
    // Un identifiant vide, « . » ou « .. » ferait viser une autre route : l'URL retire ces segments.
    if (path.split('?')[0].split('/').slice(1).some((s) => s === '' || s === '.' || s === '..')) {
      throw new MoneyPulseError('Invalid identifier in request path', 'validation_error', 0);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeout);

    try {
      const headers: Record<string, string> = {
        'X-Api-Key': this.secretKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-SDK': `@money-pulse/checkout/${SDK_VERSION}`,
      };
      // Nom d'en-tête exact attendu par le middleware d'idempotence de l'API.
      if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;

      let res: Response;
      try {
        res = await fetch(`${this.baseUrl}${path}`, {
          method,
          headers,
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: controller.signal,
          // Jamais de redirection : l'en-tête X-Api-Key partirait vers l'hôte de destination.
          redirect: 'error',
        });
      } catch (err: any) {
        throw new MoneyPulseError(
          err?.name === 'AbortError' ? `Request timed out after ${this.timeout} ms` : 'Network error while calling Money-Pulse',
          'network_error', 0
        );
      }

      // Une coupure ou le délai dépassé PENDANT la lecture du corps est une erreur
      // réseau : jamais un succès vide.
      let text: string;
      try {
        text = await res.text();
      } catch (err: any) {
        throw new MoneyPulseError(
          err?.name === 'AbortError' ? `Request timed out after ${this.timeout} ms` : 'Network error while reading the Money-Pulse response',
          'network_error', res.status
        );
      }
      let json: any = null;
      try { json = text ? JSON.parse(text) : null; } catch { json = null; }

      if (!res.ok) {
        throw new MoneyPulseError(
          errorMessage(json) || `HTTP ${res.status}`,
          json?.errorCode || json?.code || (typeof json?.error === 'object' && json.error?.code) || (json === null ? 'invalid_response' : 'unknown'),
          res.status
        );
      }
      // Corps vide ou non JSON sur un succès : la ressource attendue est absente.
      if (json === null) throw new MoneyPulseError('Invalid JSON response from Money-Pulse', 'invalid_response', res.status);

      return (json?.data ?? json) as T;
    } finally {
      clearTimeout(timer);
    }
  }
}

class PaymentResource {
  constructor(private client: HttpClient) {}

  /** Create a new payment */
  async create(params: CreatePaymentParams): Promise<PaymentResponse> {
    const idempotencyKey = params.idempotencyKey || generateIdempotencyKey();
    return this.client.request<PaymentResponse>('POST', '/api/v1/payments/initiate', params, idempotencyKey);
  }

  /**
   * Retrieve a payment's status by ID.
   * FIX (audit intégration 2026-07) : /api/v1/payments/{id} n'existe pas côté
   * backend. Seule /api/v1/payments/{id}/status existe (cf.
   * backend/src/routes/payments.ts) -- utilisée ici pour retrieve() ET
   * verify(), qui pointaient tous deux vers des routes inexistantes.
   */
  async retrieve(id: string): Promise<PaymentResponse> {
    return this.client.request<PaymentResponse>('GET', `/api/v1/payments/${encodeURIComponent(id)}/status`);
  }

  /** Verify a payment status (alias de retrieve() -- un seul endpoint réel derrière les deux) */
  async verify(id: string): Promise<{ id: string; status: string; verified: boolean }> {
    return this.client.request('GET', `/api/v1/payments/${encodeURIComponent(id)}/status`);
  }

  /** List payments with optional filters */
  async list(params?: { page?: number; limit?: number; status?: string }): Promise<{ data: PaymentResponse[]; total: number }> {
    const qs = new URLSearchParams();
    if (params?.page) qs.set('page', String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    if (params?.status) qs.set('status', params.status);
    return this.client.request('GET', `/api/v1/payments?${qs.toString()}`);
  }
}

class PayoutResource {
  constructor(private client: HttpClient) {}

  /**
   * Create a new payout.
   * FIX (audit intégration 2026-07) : /api/v1/payouts/initiate n'existe pas
   * côté backend. La route réelle qui accepte `recipient` tel quel est
   * /api/v1/payments/payouts/initiate (cf. backend/src/routes/payments.ts).
   */
  async create(params: CreatePayoutParams): Promise<PayoutResponse> {
    const { idempotencyKey: key, recipient, ...rest } = params;
    const idempotencyKey = key || generateIdempotencyKey();
    // L'API lit recipient.firstName / lastName ; `name` seul était ignoré sans erreur.
    const r: Record<string, any> = { ...recipient };
    if (r.name && !r.firstName && !r.lastName) {
      const parts = String(r.name).trim().split(/\s+/);
      r.firstName = parts.shift();
      if (parts.length) r.lastName = parts.join(' ');
    }
    delete r.name;
    const payout = await this.client.request<PayoutResponse>('POST', '/api/v1/payments/payouts/initiate', { ...rest, recipient: r }, idempotencyKey);
    // L'API renvoie `payoutId` ; le type annonçait `id`, qui restait vide.
    if (payout && typeof payout === 'object' && !payout.id && payout.payoutId) payout.id = payout.payoutId;
    return payout;
  }

  /** Statut d'un virement par son identifiant (GET /api/v1/payouts/:id/status). */
  async retrieve(id: string): Promise<PayoutResponse> {
    return this.client.request<PayoutResponse>('GET', `/api/v1/payouts/${encodeURIComponent(id)}/status`);
  }

  /** Alias de retrieve(). */
  async verify(id: string): Promise<{ id: string; status: string }> {
    return this.client.request('GET', `/api/v1/payouts/${encodeURIComponent(id)}/status`);
  }
}

/**
 * Main Money-Pulse SDK client.
 *
 * @example
 * ```typescript
 * // Serveur uniquement (clé secrète) :
 * const mp = new MoneyPulse({ apiKey: process.env.MP_SECRET_KEY! });
 * const payment = await mp.payments.create({ ... });
 * ```
 */
export interface CreateCheckoutSessionParams {
  amount: number;
  currency: string;
  country?: string;
  reference?: string;
  description?: string;
  customer?: { email?: string; phone?: string };
  merchantName?: string;
  /** Logo https sur un domaine déclaré de l'application. */
  merchantLogo?: string;
  /** Doit appartenir aux domaines déclarés de l'application. */
  returnUrl?: string;
  /** 5 à 60 minutes (30 par défaut). */
  expiresInMinutes?: number;
}

export interface CheckoutSession { id: string; url: string; expiresAt: string; environment: string }

class CheckoutSessionResource {
  constructor(private client: HttpClient) {}

  /** [SEC:PH2] Crée une session de paiement (serveur uniquement, clé secrète). Rediriger l'acheteur vers `url`. */
  async create(params: CreateCheckoutSessionParams): Promise<CheckoutSession> {
    return this.client.request<CheckoutSession>('POST', '/api/v1/checkout-sessions', params);
  }
}

export class MoneyPulse {
  public payments: PaymentResource;
  public payouts: PayoutResource;
  public checkoutSessions: CheckoutSessionResource;

  constructor(config: MoneyPulseConfig) {
    if (!config.apiKey) throw new Error('apiKey is required');
    const client = new HttpClient(config);
    this.payments = new PaymentResource(client);
    this.payouts = new PayoutResource(client);
    this.checkoutSessions = new CheckoutSessionResource(client);
  }
}

/**
 * Frontend checkout popup (for browser use).
 *
 * @example
 * ```typescript
 * MoneyPulseCheckout.open({
 *   publicKey: 'mp_live_pk_votre_cle_publique',
 *   amount: 10000,
 *   currency: 'XOF',
 *   onSuccess: (res) => console.log('Paid!', res),
 *   onError: (err) => console.error(err),
 * });
 * ```
 */
/**
 * [SEC:PH2] Adresse de la page hébergée. Avec `sessionId` (créé par VOTRE serveur avec la clé
 * secrète : POST /api/v1/checkout-sessions), l'adresse ne contient que l'identifiant `cs_…` :
 * montant, devise, référence et coordonnées de l'acheteur ne transitent plus par le navigateur.
 * Sans `sessionId`, ancien mode (montant dans l'adresse), conservé pour ne rien casser.
 */
export function buildCheckoutUrl(base: string, o: {
  sessionId?: string; publicKey?: string; publishableKey?: string; amount?: number; currency?: string; country?: string;
  reference?: string; description?: string; customer?: { email?: string; phone?: string };
}, extra: Record<string, string> = {}): string {
  if (o.sessionId) {
    if (!/^cs_[a-z0-9]{24}$/.test(o.sessionId)) throw new Error('MoneyPulseCheckout: invalid sessionId');
    return `${base}/?${new URLSearchParams({ session: o.sessionId, ...extra }).toString()}`;
  }
  const publishableKey = o.publicKey || o.publishableKey;
  if (!publishableKey) throw new Error('MoneyPulseCheckout: publicKey or sessionId is required');
  // Une clé secrète mise ici finirait dans l'adresse de la page (historique, journaux, Referer).
  if (SECRET_KEY_RE.test(publishableKey) || /_sk_/.test(publishableKey)) {
    throw new Error('MoneyPulseCheckout: this is a SECRET key. Never put it in a web page: use your public key (mp_live_pk_…) or a sessionId created on your server.');
  }
  if (o.amount == null || !o.currency) throw new Error('MoneyPulseCheckout: amount and currency are required without sessionId');
  const params = new URLSearchParams({
    pk: publishableKey,
    amount: String(o.amount),
    currency: o.currency,
    ...extra,
    ...(o.country && { country: o.country }),
    ...(o.reference && { ref: o.reference }),
    ...(o.description && { desc: o.description }),
    ...(o.customer?.email && { email: o.customer.email }),
    ...(o.customer?.phone && { phone: o.customer.phone }),
  });
  return `${base}/?${params.toString()}`;
}

export class MoneyPulseCheckout {
  static open(options: {
    publicKey?: string;
    publishableKey?: string;
    /** Recommandé : session créée côté serveur (clé secrète). Remplace montant, devise, référence, client. */
    sessionId?: string;
    amount?: number;
    currency?: string;
    country?: string;
    reference?: string;
    description?: string;
    customer?: { email?: string; phone?: string };
    onSuccess?: (response: any) => void;
    onError?: (error: any) => void;
    onReady?: () => void;
    onClose?: () => void;
    baseUrl?: string;
  }) {
    const base = (options.baseUrl || 'https://checkout.money-pulse.org').replace(/\/$/, '');
    const url = buildCheckoutUrl(base, options);
    const popup = window.open(url, 'MoneyPulseCheckout', 'width=450,height=700,scrollbars=yes');

    const handler = (event: MessageEvent) => {
      if (event.origin !== base) return;
      // Seule la fenêtre ouverte par le SDK peut annoncer un paiement (même origine ne suffit pas).
      if (event.source !== popup) return;
      const payload = event.data || {};
      const { type, data } = payload;
      if (type === 'mp:ready') {
        options.onReady?.();
        return;
      }
      if (type === 'mp:success' || type === 'payment.success') {
        options.onSuccess?.(data ?? payload);
        window.removeEventListener('message', handler);
      }
      if (type === 'mp:error' || type === 'payment.error') {
        options.onError?.(data ?? payload);
      }
      if (type === 'mp:close' || type === 'checkout.close') {
        options.onClose?.();
        window.removeEventListener('message', handler);
      }
    };
    window.addEventListener('message', handler);

    const checkClosed = setInterval(() => {
      if (popup?.closed) {
        clearInterval(checkClosed);
        window.removeEventListener('message', handler);
        options.onClose?.();
      }
    }, 500);
  }

  /**
   * Inline checkout — renders the payment form inside an existing DOM element.
   *
   * @example
   * ```typescript
   * MoneyPulseCheckout.inline('mp-checkout', {
   *   publicKey: 'mp_live_pk_votre_cle_publique',
   *   amount: 10000,
   *   currency: 'XOF',
   *   onSuccess: (res) => console.log('Paid!', res),
   * });
   * ```
   */
  static inline(containerId: string, options: {
    publicKey?: string;
    publishableKey?: string;
    /** Recommandé : session créée côté serveur (clé secrète). Remplace montant, devise, référence, client. */
    sessionId?: string;
    amount?: number;
    currency?: string;
    country?: string;
    reference?: string;
    description?: string;
    customer?: { email?: string; phone?: string };
    onSuccess?: (response: any) => void;
    onError?: (error: any) => void;
    onReady?: () => void;
    baseUrl?: string;
  }) {
    const container = document.getElementById(containerId);
    if (!container) {
      console.error(`[MoneyPulse] Container #${containerId} not found`);
      return;
    }

    const base = (options.baseUrl || 'https://checkout.money-pulse.org').replace(/\/$/, '');
    const checkoutUrl = buildCheckoutUrl(base, options, { mode: 'inline' });

    const iframe = document.createElement('iframe');
    iframe.src = checkoutUrl;
    iframe.style.width = '100%';
    iframe.style.minHeight = '500px';
    iframe.style.border = 'none';
    iframe.style.borderRadius = '12px';
    iframe.setAttribute('allow', 'payment');
    iframe.setAttribute('allowtransparency', 'true');

    container.innerHTML = '';
    container.appendChild(iframe);

    const handler = (event: MessageEvent) => {
      if (event.origin !== base) return;
      if (event.source !== iframe.contentWindow) return;
      const payload = event.data || {};
      const { type, data } = payload;
      if (type === 'mp:ready') options.onReady?.();
      if (type === 'mp:success' || type === 'payment.success') {
        options.onSuccess?.(data ?? payload);
        window.removeEventListener('message', handler);
      }
      if (type === 'mp:error' || type === 'payment.error') options.onError?.(data ?? payload);
    };
    window.addEventListener('message', handler);
  }

  /**
   * Ouvre en popup le lien de paiement d'une facture du moteur de
   * facturation récurrente (checkoutUrl retourné par
   * `POST /billing/subscriptions` côté serveur -- voir les SDK
   * Node/Python/PHP/Flutter, `billing.subscriptions.create()`). Même
   * mécanisme popup + postMessage que `open()`, mais sans reconstruire
   * l'URL : `checkoutUrl` est déjà complet, généré par le backend.
   *
   * @example
   * ```typescript
   * // Côté serveur : const { checkoutUrl } = await mp.billing.subscriptions.create(...);
   * // Côté navigateur, une fois checkoutUrl transmis au client :
   * MoneyPulseCheckout.openSubscription(checkoutUrl, {
   *   onSuccess: () => console.log('Abonnement payé !'),
   * });
   * ```
   */
  static openSubscription(checkoutUrl: string, options: {
    onSuccess?: (response: any) => void;
    onError?: (error: any) => void;
    onReady?: () => void;
    onClose?: () => void;
  } = {}) {
    const base = new URL(checkoutUrl).origin;
    const popup = window.open(checkoutUrl, 'MoneyPulseCheckout', 'width=450,height=700,scrollbars=yes');

    const handler = (event: MessageEvent) => {
      if (event.origin !== base) return;
      // Seule la fenêtre ouverte par le SDK peut annoncer un paiement (même origine ne suffit pas).
      if (event.source !== popup) return;
      const payload = event.data || {};
      const { type, data } = payload;
      if (type === 'mp:ready') { options.onReady?.(); return; }
      if (type === 'mp:success' || type === 'payment.success') {
        options.onSuccess?.(data ?? payload);
        window.removeEventListener('message', handler);
      }
      if (type === 'mp:error' || type === 'payment.error') options.onError?.(data ?? payload);
      if (type === 'mp:close' || type === 'checkout.close') {
        options.onClose?.();
        window.removeEventListener('message', handler);
      }
    };
    window.addEventListener('message', handler);

    const checkClosed = setInterval(() => {
      if (popup?.closed) {
        clearInterval(checkClosed);
        window.removeEventListener('message', handler);
        options.onClose?.();
      }
    }, 500);
  }

  /** Équivalent de `inline()` pour un checkoutUrl de facturation récurrente -- voir openSubscription(). */
  static inlineSubscription(containerId: string, checkoutUrl: string, options: {
    onSuccess?: (response: any) => void;
    onError?: (error: any) => void;
    onReady?: () => void;
  } = {}) {
    const container = document.getElementById(containerId);
    if (!container) {
      console.error(`[MoneyPulse] Container #${containerId} not found`);
      return;
    }
    const base = new URL(checkoutUrl).origin;

    const iframe = document.createElement('iframe');
    iframe.src = checkoutUrl;
    iframe.style.width = '100%';
    iframe.style.minHeight = '500px';
    iframe.style.border = 'none';
    iframe.style.borderRadius = '12px';
    iframe.setAttribute('allow', 'payment');
    iframe.setAttribute('allowtransparency', 'true');

    container.innerHTML = '';
    container.appendChild(iframe);

    const handler = (event: MessageEvent) => {
      if (event.origin !== base) return;
      if (event.source !== iframe.contentWindow) return;
      const payload = event.data || {};
      const { type, data } = payload;
      if (type === 'mp:ready') options.onReady?.();
      if (type === 'mp:success' || type === 'payment.success') {
        options.onSuccess?.(data ?? payload);
        window.removeEventListener('message', handler);
      }
      if (type === 'mp:error' || type === 'payment.error') options.onError?.(data ?? payload);
    };
    window.addEventListener('message', handler);
  }
}

export { MoneyPulseError };
export default MoneyPulse;
