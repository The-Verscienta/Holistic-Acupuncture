import { defineMiddleware } from 'astro:middleware';
import { CSP_MODE, CSP_REPORT_PATH } from './lib/csp.mjs';
import { SECURITY_HEADERS, mergeIntoPolicy } from './lib/security-headers.mjs';

/**
 * public/_headers never reaches Worker (SSR) responses, so this middleware
 * gives them the same security headers as the `/*` rule, from the same
 * source (src/lib/security-headers.mjs). Prerendered pages get theirs from
 * dist/client/_headers (scripts/security-headers.js, scripts/csp-static-headers.js).
 *
 * CSP: on SSR pages Astro's security.csp sends a `content-security-policy`
 * header with only script-src (hashes) and style-src. Mirroring _headers:
 *  - CSP_MODE 'report-only': Astro's policy goes out as
 *    Content-Security-Policy-Report-Only (+ report-uri), and the site CSP
 *    (script-src with 'unsafe-inline') is the enforcing one.
 *  - CSP_MODE 'enforce': the other site directives (frame-ancestors, img-src,
 *    ...) are merged into Astro's header, so there is one script-src.
 * Responses without an Astro CSP (API routes, redirects) get the site CSP.
 */
export const onRequest = defineMiddleware(async (context, next) => {
  const response = await next();
  if (context.isPrerendered) return response;

  const headers: Record<string, string> = { ...SECURITY_HEADERS };
  const astroPolicy = response.headers.get('content-security-policy')?.trim().replace(/;$/, '');
  if (astroPolicy) {
    const scriptPolicy = `${astroPolicy}; report-uri ${CSP_REPORT_PATH}`;
    if (CSP_MODE === 'enforce') {
      headers['Content-Security-Policy'] = mergeIntoPolicy(scriptPolicy);
    } else {
      headers['Content-Security-Policy-Report-Only'] = scriptPolicy;
    }
  }

  const apply = (target: Response) => {
    for (const [name, value] of Object.entries(headers)) target.headers.set(name, value);
    return target;
  };
  try {
    return apply(response);
  } catch {
    // Immutable headers (a fetched or redirect Response): copy it first.
    return apply(new Response(response.body, response));
  }
});
