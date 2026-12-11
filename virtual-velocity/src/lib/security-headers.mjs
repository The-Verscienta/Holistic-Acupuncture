// Site-wide security headers: the one source for both kinds of response.
//  - Static assets and prerendered pages: scripts/security-headers.js (postbuild)
//    writes these into the `/*` rule of dist/client/_headers.
//  - Worker (SSR) responses, which _headers never reaches: src/middleware.ts
//    sets them on every response.
// Plain .mjs so the Node postbuild script can import it too.
import { SCRIPT_SOURCES } from './csp.mjs';

/**
 * The enforcing Content-Security-Policy, one directive per entry.
 * script-src keeps 'unsafe-inline' while CSP_MODE is 'report-only' (csp.mjs);
 * the hash-based script-src replaces it when enforcing (docs/CSP.md).
 * frame-ancestors: the Kiln editor (api.verscienta.com) shows pages in a preview iframe.
 */
export const CSP_DIRECTIVES = [
  "default-src 'self'",
  `script-src ${[SCRIPT_SOURCES[0], "'unsafe-inline'", ...SCRIPT_SOURCES.slice(1)].join(' ')}`,
  'worker-src blob:',
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "img-src 'self' https://*.cloudflare.com https://imagedelivery.net data: https://www.googletagmanager.com https://*.google-analytics.com https://www.google.com https://googleads.g.doubleclick.net https://ad.doubleclick.net",
  "connect-src 'self' https://www.google-analytics.com https://*.google-analytics.com https://analytics.google.com https://*.analytics.google.com https://www.googletagmanager.com https://www.google.com https://*.doubleclick.net https://api.resend.com https://cloudflareinsights.com",
  'frame-src https://www.google.com',
  "base-uri 'self'",
  "form-action 'self'",
  'frame-ancestors https://api.verscienta.com',
];

/** Headers for every response (the `/*` rule). Order is the order in _headers. */
export const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-XSS-Protection': '1; mode=block',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': CSP_DIRECTIVES.join('; '),
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains; preload',
};

/** @param {string} directive */
const directiveName = (directive) => directive.trim().split(/\s+/)[0].toLowerCase();

/**
 * Adds CSP_DIRECTIVES to `policy` (Astro's security.csp header, which has
 * script-src and style-src), keeping the policy's own directive wherever both
 * have one. Result: the site CSP with Astro's hash-based script-src.
 * @param {string} policy
 */
export function mergeIntoPolicy(policy) {
  const own = policy.split(';').map((d) => d.trim()).filter(Boolean);
  const names = new Set(own.map(directiveName));
  const added = CSP_DIRECTIVES.filter((d) => !names.has(directiveName(d)));
  return [...own, ...added].join('; ');
}
