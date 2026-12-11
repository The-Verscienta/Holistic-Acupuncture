import { defineMiddleware } from 'astro:middleware';
import { CSP_MODE, CSP_REPORT_PATH } from './lib/csp.mjs';

/**
 * For on-demand (SSR) pages, Astro's security.csp sends an enforcing
 * `content-security-policy` header with the script hashes. Add the report
 * endpoint and, while CSP_MODE is 'report-only', send the policy as
 * Content-Security-Policy-Report-Only instead (docs/CSP.md).
 *
 * public/_headers does not reach Worker responses, so this header is the only
 * CSP on SSR pages. Prerendered pages are handled by scripts/csp-static-headers.js.
 */
export const onRequest = defineMiddleware(async (context, next) => {
  const response = await next();
  if (context.isPrerendered) return response;

  const policy = response.headers.get('content-security-policy');
  if (!policy) return response;

  const name = CSP_MODE === 'enforce' ? 'Content-Security-Policy' : 'Content-Security-Policy-Report-Only';
  const value = `${policy.trim().replace(/;$/, '')}; report-uri ${CSP_REPORT_PATH}`;
  try {
    response.headers.delete('content-security-policy');
    response.headers.set(name, value);
    return response;
  } catch {
    // Immutable headers (a fetched or redirect Response): copy it first.
    const copy = new Response(response.body, response);
    copy.headers.delete('content-security-policy');
    copy.headers.set(name, value);
    return copy;
  }
});
