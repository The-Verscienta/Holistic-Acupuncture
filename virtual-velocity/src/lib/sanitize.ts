/**
 * Sanitization helpers for safe HTML output (e.g. portable text from CMS).
 * Prevents XSS from user/CMS-controlled content.
 */

import { LEGACY_LINKS } from '../data/legacyLinks';

/**
 * Escape HTML special characters to prevent XSS when inserting text into HTML.
 */
export function escapeHtml(unsafe: string): string {
  return unsafe
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * Return href only if it is a safe http or https URL; otherwise return null (no link).
 * Prevents javascript:, data:, vbscript:, etc.
 */
export function safeHref(href: string | undefined | null): string | null {
  if (!href || typeof href !== 'string') return null;
  const trimmed = href.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol === 'http:' || url.protocol === 'https:') return trimmed;
  } catch {
    // Invalid URL
  }
  return null;
}

const SITE_HOST = /^https?:\/\/(www\.)?holisticacupuncture\.net(?=[/?#]|$)/i;

/**
 * A link in CMS content, made safe. Accepts http(s) URLs, site-relative paths
 * (`/conditions/sciatica`, not protocol-relative `//host`), `#anchors`, and
 * `mailto:`/`tel:`. Anything else (javascript:, data:, bare words) is null.
 *
 * `internal` links point at this site; they open in the same tab. Their page
 * paths get the trailing slash the site uses (`/acupuncture` →
 * `/acupuncture/`), saving a redirect; absolute links to this site become
 * site-relative.
 */
export function safeLink(href: string | undefined | null): { href: string; internal: boolean } | null {
  if (!href || typeof href !== 'string') return null;
  let value = href.trim().replace(SITE_HOST, '') || '/';
  if (value.startsWith('#')) return { href: value, internal: true };
  if (/^(mailto|tel):[^\s]+$/i.test(value)) return { href: value, internal: false };
  if (value.startsWith('/') && !value.startsWith('//') && !value.startsWith('/\\')) {
    // Add the trailing slash to page paths (no file extension).
    value = value.replace(/^([^?#]*?[^/?#.]+)(?=[?#]|$)/, (path) =>
      /\.[a-z0-9]+$/i.test(path) ? path : `${path}/`
    );
    // Old WordPress paths go straight to their current page.
    value = value.replace(/^[^?#]*/, (path) => LEGACY_LINKS[path] ?? path);
    return { href: value, internal: true };
  }
  const absolute = safeHref(value);
  return absolute ? { href: absolute, internal: false } : null;
}

/**
 * Validate the Origin header on a request to protect against CSRF.
 * Returns true if the request origin matches the allowed site origin.
 * Falls back to Referer header if Origin is missing.
 */
export function validateOrigin(request: Request, allowedOrigin: string): boolean {
  return validateOriginList(request, [allowedOrigin]);
}

/**
 * Validate Origin/Referer against a list of allowed origins (e.g. production + preview URL).
 */
export function validateOriginList(request: Request, allowedOrigins: string[]): boolean {
  const allowed = new Set(allowedOrigins.filter(Boolean).map((o) => o.replace(/\/$/, '')));
  const origin = request.headers.get('origin');
  if (origin) {
    const o = origin.replace(/\/$/, '');
    if (allowed.has(o)) return true;
  }
  const referer = request.headers.get('referer');
  if (referer) {
    try {
      const r = new URL(referer).origin;
      if (allowed.has(r)) return true;
    } catch {
      // ignore invalid referer
    }
  }
  return false;
}

/**
 * Reject requests whose Content-Length header exceeds maxBytes.
 * Returns a 413 Response when over-limit, or null when OK to proceed.
 *
 * Body parsing in Workers buffers the full body into memory, so the guard
 * must run BEFORE `request.json()`. Header is client-supplied; combine with
 * platform-level limits (Cloudflare WAF / Workers max body size) for full coverage.
 */
export function checkBodySize(request: Request, maxBytes = 50_000): Response | null {
  const lenHeader = request.headers.get('content-length');
  if (!lenHeader) return null; // No header → let the runtime handle/reject
  const len = parseInt(lenHeader, 10);
  if (Number.isFinite(len) && len > maxBytes) {
    return new Response(
      JSON.stringify({ success: false, error: 'Request body too large' }),
      { status: 413, headers: { 'Content-Type': 'application/json' } }
    );
  }
  return null;
}

/**
 * Return a URL string only if it looks like a safe http(s) or relative path for img src.
 * For Sanity image URLs we allow https and relative; block javascript:, data:, etc.
 */
export function safeImageSrc(src: string | undefined | null): string {
  if (!src || typeof src !== 'string') return '';
  const trimmed = src.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) return trimmed;
  if (trimmed.startsWith('/')) return trimmed;
  // Sanity CDN and similar
  if (trimmed.startsWith('image@')) return trimmed;
  return '';
}
