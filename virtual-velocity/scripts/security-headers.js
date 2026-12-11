/**
 * Writes the site-wide security headers (src/lib/security-headers.mjs) into
 * the `/*` rule of dist/client/_headers. Run after `astro build`, before
 * scripts/csp-static-headers.js, which edits the CSP line written here.
 *
 * public/_headers has a placeholder line in its `/*` rule instead of the
 * headers themselves, so the list lives in one place: src/middleware.ts sends
 * the same headers on Worker (SSR) responses, which _headers never reaches.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SECURITY_HEADERS } from '../src/lib/security-headers.mjs';

const HEADERS_FILE = join(new URL('../dist/client/', import.meta.url).pathname, '_headers');
const PLACEHOLDER = /^([ \t]+)# @security-headers\b.*$/m;

const headers = readFileSync(HEADERS_FILE, 'utf8');
const match = headers.match(PLACEHOLDER);
if (!match) throw new Error('security-headers: no "# @security-headers" line in dist/client/_headers');

const indent = match[1];
const block = Object.entries(SECURITY_HEADERS)
  .map(([name, value]) => `${indent}${name}: ${value}`)
  .join('\n');
writeFileSync(HEADERS_FILE, headers.replace(PLACEHOLDER, () => block));

console.log(`security-headers: ${Object.keys(SECURITY_HEADERS).length} headers written to the /* rule`);
