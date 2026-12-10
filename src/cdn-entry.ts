// FIX (R-06.c) : point d'entree dedie au build CDN (vite build, format IIFE).
// Les snippets affiches au marchand (ClientPaymentSettings.tsx,
// ClientIntegration.tsx) appellent directement `MoneyPulseCheckout.open({...})`
// / `MoneyPulseCheckout.inline(...)`, donc s'attendent a un global
// `window.MoneyPulseCheckout` -- PAS `window.MoneyPulse.MoneyPulseCheckout`.
// Ce fichier assigne explicitement la classe sur `window` en effet de bord,
// independamment du mecanisme de nommage de global de Rollup (qui, pour un
// module avec exports nommes + export par defaut, produit un objet
// conteneur et non la classe elle-meme). N'affecte pas le build npm
// (`tsc` -> dist/index.js, toujours CommonJS, point d'entree `src/index.ts`).
import { MoneyPulseCheckout } from './index';

declare global {
  interface Window {
    MoneyPulseCheckout: typeof MoneyPulseCheckout;
  }
}

if (typeof window !== 'undefined') {
  window.MoneyPulseCheckout = MoneyPulseCheckout;
}
