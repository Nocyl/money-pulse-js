// FIX (R-06.a) : build separe, navigateur uniquement (IIFE), pour permettre
// le snippet <script src="https://sdk.money-pulse.org/checkout.js"></script>
// affiche aux marchands (cf. ClientPaymentSettings.tsx / ClientIntegration.tsx).
// N'affecte PAS le build npm existant (tsc -> dist/index.js, CommonJS,
// consomme par require()/import depuis Node ou un bundler tiers) : ce
// fichier est un point d'entree de build additionnel, jamais appele par
// `npm run build` (qui reste `tsc`), seulement par le nouveau script
// `build:cdn` ajoute dans package.json.
//
// FIX (R-06.c) : l'entree est `src/cdn-entry.ts` (et non `src/index.ts`).
// `index.ts` a des exports nommes + un export par defaut ; pour ce cas,
// Rollup en mode lib IIFE produit un objet conteneur sur le nom global
// (`window.MoneyPulse = { MoneyPulseCheckout, MoneyPulseError, default }`),
// pas la classe elle-meme. Or les snippets marchands appellent directement
// `MoneyPulseCheckout.open(...)`, donc attendent `window.MoneyPulseCheckout`.
// `cdn-entry.ts` assigne explicitement ce global en effet de bord.
import { defineConfig } from 'vite';
import { resolve } from 'path';

export default defineConfig({
  css: {
    // FIX : ce package n'a aucun CSS. Sans ceci, Vite remonte l'arborescence
    // et trouve /postcss.config.js (racine du monorepo, destine a l'app
    // Tailwind), dont le plugin 'tailwindcss' n'est pas installe ici ->
    // crash non deterministe en fin de build (parfois apres ecriture du
    // fichier de sortie, parfois avant). Un objet postcss inline vide
    // desactive cette recherche de fichier.
    postcss: {},
  },
  build: {
    lib: {
      entry: resolve(__dirname, 'src/cdn-entry.ts'),
      name: 'MoneyPulseCDN',
      formats: ['iife'],
      fileName: () => 'checkout.iife.js',
    },
    outDir: 'dist',
    emptyOutDir: false, // ne pas effacer dist/index.js produit par tsc
    rollupOptions: {
      output: {
        // Le SDK n'a aucune dependance externe (verifie : aucun import
        // tiers dans src/index.ts), donc aucun "global" a mapper ici.
        extend: true,
      },
    },
  },
});
