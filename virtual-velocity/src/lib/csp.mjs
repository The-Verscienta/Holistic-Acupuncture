// Script CSP settings (issue #56), shared by astro.config.mjs (security.csp),
// src/middleware.ts (SSR responses) and scripts/csp-static-headers.js
// (prerendered pages). Plain .mjs so the config and the Node postbuild script
// can import it. Rollout steps are in docs/CSP.md.

/**
 * 'report-only': script-src goes out as Content-Security-Policy-Report-Only, and
 * the enforcing CSP in public/_headers keeps 'unsafe-inline'.
 * 'enforce': the hash-based script-src replaces the one in the enforcing CSP.
 * @type {'report-only' | 'enforce'}
 */
export const CSP_MODE = 'report-only';

/** Violation reports go to src/pages/api/csp-report.ts (Workers Logs). */
export const CSP_REPORT_PATH = '/api/csp-report';

/**
 * script-src sources besides hashes. Same hosts as the old script-src in
 * public/_headers, without 'unsafe-inline'. 'self' covers the Cloudflare paths
 * on this domain: /cdn-cgi/zaraz/*, /cdn-cgi/challenge-platform/* and the
 * Google tag gateway path (/k22k/). 'wasm-unsafe-eval' is for Pagefind.
 */
export const SCRIPT_SOURCES = [
  "'self'",
  "'wasm-unsafe-eval'",
  'https://www.googletagmanager.com',
  'https://www.google-analytics.com',
  'https://static.cloudflareinsights.com',
  'https://www.googleadservices.com',
  'https://googleads.g.doubleclick.net',
];

/**
 * Inline scripts Cloudflare adds to HTML at the edge, which Astro never sees.
 * Both come from the Google tag gateway (the GA4 ID is in the first one), so
 * they change if the measurement ID or Cloudflare's snippet changes. Re-hash
 * from the live HTML (`curl -H 'Accept: text/html'`) when reports show them.
 *
 * Not listed, on purpose: the Zaraz bootstrap. It carries a new nonce on every
 * response, so it cannot be hashed; Zaraz adds that nonce to the CSP *header*
 * itself. That is why the policy must be a header, not Astro's <meta> tag.
 */
/** @type {`sha256-${string}`[]} */
export const EDGE_SCRIPT_HASHES = [
  // (function(w,i,g){...})(window,'G-18D0JDVT23','google_tags_first_party');
  'sha256-xtmNgm2r28a+ZT3dZ+oWCJ2c4Hy6QeaDfLgAVzW7Mrc=',
  // window.dataLayer = ...; gtag('js', new Date()); gtag('set', 'developer_id.dY2E1Nz', true);
  'sha256-n8EGvd+f0qUCWGy8Y7UVeKDrBiP6td4UjWKroJeastE=',
];
