/**
 * Moves Astro's per-page CSP <meta> (security.csp) into dist/client/_headers.
 * Run after `astro build`: postbuild in package.json. Issue #56, docs/CSP.md.
 *
 * Why not keep the <meta>:
 *  - Zaraz adds a fresh nonce to its inline bootstrap on every response and
 *    puts that nonce into the CSP *header*. It cannot edit a <meta> policy, and
 *    a meta policy without the nonce would block Zaraz (Meta Pixel, Ads).
 *  - A <meta> CSP always enforces. Report-Only exists only as a header.
 *
 * What it does:
 *  1. Reads the script-src of every prerendered page's meta, removes the meta.
 *  2. Merges them into one site-wide script-src (sources + every hash).
 *  3. CSP_MODE 'report-only': adds
 *     Content-Security-Policy-Report-Only: <script-src>; report-uri ...
 *     under the enforcing CSP in the existing `/*` rule, which is otherwise
 *     left as it is.
 *     CSP_MODE 'enforce': replaces script-src in that enforcing CSP (and
 *     splits img-src/connect-src into a second policy if the line gets too long).
 *  4. Fails the build if a meta is left or a _headers line passes Cloudflare's
 *     2,000-character limit (a longer line is dropped, not truncated).
 *
 * SSR pages never reach _headers; src/middleware.ts handles their header.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CSP_MODE, CSP_REPORT_PATH, SCRIPT_SOURCES } from '../src/lib/csp.mjs';

const DIST = new URL('../dist/client/', import.meta.url).pathname;
const HEADERS_FILE = join(DIST, '_headers');
const MAX_LINE = 2000;
const META_RE = /<meta\s+http-equiv="content-security-policy"\s+content="([^"]*)"\s*\/?>/gi;

function htmlFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...htmlFiles(path));
    else if (entry.name.endsWith('.html')) out.push(path);
  }
  return out;
}

const sources = new Set(SCRIPT_SOURCES);
const hashes = new Set();
let pagesWithMeta = 0;

for (const file of htmlFiles(DIST)) {
  const html = readFileSync(file, 'utf8');
  if (!/http-equiv="content-security-policy"/i.test(html)) continue;
  pagesWithMeta++;
  const stripped = html.replace(META_RE, (_, content) => {
    const scriptSrc = content
      .replace(/&#39;/g, "'")
      .split(';')
      .map((d) => d.trim())
      .find((d) => d.startsWith('script-src '));
    for (const token of scriptSrc?.split(/\s+/).slice(1) ?? []) {
      if (/^'sha(256|384|512)-/.test(token)) hashes.add(token);
      else if (token) sources.add(token);
    }
    return '';
  });
  if (/http-equiv="content-security-policy"/i.test(stripped)) {
    throw new Error(`csp-static-headers: could not remove the CSP <meta> from ${file}`);
  }
  writeFileSync(file, stripped);
}

if (pagesWithMeta === 0) {
  throw new Error('csp-static-headers: no CSP <meta> found. Is security.csp still on in astro.config.mjs?');
}

const scriptSrc = `script-src ${[...sources, ...[...hashes].sort()].join(' ')}`;
let headers = readFileSync(HEADERS_FILE, 'utf8');

if (CSP_MODE === 'enforce') {
  const match = headers.match(/^(\s*)Content-Security-Policy: (.*)$/m);
  if (!match || !/(^|;\s*)script-src /.test(match[2])) {
    throw new Error('csp-static-headers: no script-src in the Content-Security-Policy line of _headers');
  }
  const [line, indent, policy] = match;
  let directives = policy.split(';').map((d) => d.trim()).filter(Boolean);
  directives = directives.map((d) => (d.startsWith('script-src ') ? scriptSrc : d));
  directives.push(`report-uri ${CSP_REPORT_PATH}`);
  const lines = [`${indent}Content-Security-Policy: ${directives.join('; ')}`];

  // Too long for one _headers line: move img-src and connect-src into a
  // second policy (the browser enforces both, i.e. their intersection) and
  // leave broad https: versions in the first, so default-src 'self' doesn't
  // take over. script-src stays in one policy, where Zaraz adds its nonce.
  if (lines[0].length > MAX_LINE) {
    const moved = directives.filter((d) => /^(img|connect)-src /.test(d));
    const broad = { img: "img-src 'self' https: data:", connect: "connect-src 'self' https:" };
    directives = directives.map((d) => (/^(img|connect)-src /.test(d) ? broad[d.split('-')[0]] : d));
    lines[0] = `${indent}Content-Security-Policy: ${directives.join('; ')}`;
    lines.push(`${indent}Content-Security-Policy: ${moved.join('; ')}`);
  }
  headers = headers.replace(line, () => lines.join('\n'));
} else {
  // Same `/*` rule as the enforcing CSP: a second `/*` block would replace
  // the first one's headers (HSTS, CSP, ...) instead of adding to them.
  const before = headers;
  headers = headers.replace(
    /^(\s*)(Content-Security-Policy:.*)$/m,
    `$1$2\n$1Content-Security-Policy-Report-Only: ${scriptSrc}; report-uri ${CSP_REPORT_PATH}`
  );
  if (headers === before) throw new Error('csp-static-headers: no Content-Security-Policy line in _headers');
}

const long = headers.split('\n').filter((line) => line.length > MAX_LINE);
if (long.length) {
  throw new Error(
    `csp-static-headers: ${long.length} _headers line(s) over ${MAX_LINE} characters (${long.map((l) => l.length).join(', ')}). ` +
      'Cloudflare ignores such lines. Cut inline scripts or split the policy.'
  );
}
writeFileSync(HEADERS_FILE, headers);

console.log(
  `csp-static-headers: ${CSP_MODE}, ${pagesWithMeta} pages, ${hashes.size} hashes, script-src ${scriptSrc.length} chars`
);
