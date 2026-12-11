# Script Content Security Policy (issue #56)

Goal: take `'unsafe-inline'` out of `script-src`. Astro's `security.csp` hashes
the scripts, and the policy goes out as an HTTP header in Report-Only mode
until reports are clean.

## How it works

| Piece | Role |
| --- | --- |
| `astro.config.mjs` → `security.csp` | Astro hashes every script it bundles. `inlineScriptHashes()` hashes the files in `src/scripts/inline/`. |
| `src/scripts/inline/*.js` | Every `is:inline` script. Components render them verbatim (`?raw` import + `set:html`), so the file hash is the page hash. |
| `src/lib/csp.mjs` | `CSP_MODE`, allow-listed script hosts, hashes of edge-injected snippets. |
| `src/lib/security-headers.mjs` | The enforcing CSP and the other site-wide security headers (HSTS, Referrer-Policy, ...). One list for static and SSR responses. |
| `scripts/security-headers.js` (postbuild) | Writes those headers into the `/*` rule of `dist/client/_headers` (where `public/_headers` has a `# @security-headers` placeholder). Runs before `csp-static-headers.js`. |
| `scripts/csp-static-headers.js` (postbuild) | Removes Astro's `<meta>` CSP from prerendered pages and adds the merged `script-src` to `dist/client/_headers`. |
| `src/middleware.ts` | Every Worker (SSR) response, which `_headers` never reaches, gets the headers from `security-headers.mjs`. On SSR pages (`/blog`, `/blog/<slug>`, `/unavailable`) Astro also sends a CSP with only `script-src`/`style-src`: in report-only mode the middleware sends it as Report-Only (with `report-uri`) next to the site CSP; in enforce mode it merges the other site directives (`frame-ancestors`, `img-src`, ...) into it, so there is one `script-src`. |
| `src/pages/api/csp-report.ts` | Logs each violation to Workers Logs as `{"event":"csp-violation",...}`. |

### Why a header and not Astro's `<meta>`

- **Zaraz.** Cloudflare adds a Zaraz bootstrap `<script nonce="…">` to every
  HTML response. Both the nonce and the script body change on every request,
  so the script cannot be hashed. Cloudflare adds that nonce to the CSP
  *header*, but it cannot edit a `<meta>` policy. A meta `script-src` would
  therefore block Zaraz, which runs Meta Pixel and Ads.
- **Report-Only.** Browsers ignore `Content-Security-Policy-Report-Only` in a
  `<meta>` element, and Astro has no option for it.
- **Two policies intersect.** A meta `script-src` next to the `_headers` one
  would enforce both, so the meta is removed instead.

The Cloudflare adapter does not support Astro's `staticHeaders` feature, which
would emit headers instead of `<meta>`. The postbuild script does that job
instead. Per-page headers would pass `_headers`' 100-rule limit, so prerendered
pages share one site-wide `script-src` that holds every page's hashes.

## What is allowed

- **Hashed (Astro):** the scripts Astro bundles inline (header nav, search, mobile
  menu, special-offer banner, phone-click tracking, Jane attribution, newsletter
  form, contact form). Bundled scripts loaded from `/_astro/*.js` are covered by `'self'`.
- **Hashed (ours):** `src/scripts/inline/`: holiday detection (must run in
  `<head>` before paint), Jane book-click GA event, mobile book/call bars, holiday
  confetti loader, cookie consent / GA loader, textarea counter.
- **Hashed (edge):** the two Google tag gateway snippets that Cloudflare adds
  (`EDGE_SCRIPT_HASHES`).
- **Allow-listed sources:** `'self'` (also `/cdn-cgi/zaraz/s.js`, the Google tag
  gateway `/k22k/`, `/cdn-cgi/challenge-platform/`, `/vendor/confetti…`),
  `'wasm-unsafe-eval'` (Pagefind), `www.googletagmanager.com`,
  `www.google-analytics.com`, `static.cloudflareinsights.com` (Web Analytics
  beacon), `www.googleadservices.com`, `googleads.g.doubleclick.net`.
- **Nonce (added by Cloudflare):** the Zaraz bootstrap and the scripts Zaraz creates.
- **Not present on the site:** Email Obfuscation (`email-decode.min.js`). The
  footer `mailto:` link is not rewritten, so the feature is off. If it is turned
  on, its script comes from `/cdn-cgi/` (`'self'`).

Styles keep `'unsafe-inline'` with no hashes, as before, because Kiln post HTML
uses `style` attributes. That is a separate change.

## Rollout

1. **Report-Only (this change).** The enforcing CSP in `public/_headers` keeps
   `'unsafe-inline'`, so nothing can break. Deploy, then watch Workers Logs
   (holistic-acupuncture → Logs, search `csp-violation`) for a week or so.
   Browse the site yourself with DevTools open: accept cookies, open a blog
   post, use search, click a Jane link, and check the console for
   `[Report Only]` messages.
2. **Fix what the reports show.**
   - `blocked: "inline"` with a `sample` from a Google tag gateway snippet:
     re-hash it from the live HTML and update `EDGE_SCRIPT_HASHES`.
   - `blocked: "inline"` from Zaraz (`zaraz` in the sample): Cloudflare is not
     adding its nonce to the Report-Only header. Check this first. If it only
     happens in Report-Only, it may still work once the policy enforces. Test on
     a preview deployment with `CSP_MODE = 'enforce'` before you switch
     production.
   - A new third-party host (for example a Zaraz tool loading from its own
     CDN): add it to `SCRIPT_SOURCES` if you trust it.
   - Redirect stubs in `public/<old-slug>/index.html` carry a
     `<script>window.location.replace(...)</script>` fallback. It is not
     hashed, and an enforced CSP will block it. The `<meta http-equiv="refresh">`
     on the same page still redirects, and `_redirects` sends a 301 before most
     of these pages are served. Remove the script line from
     `scripts/generate-*-redirect*.js` and the stubs if reports are noisy.
3. **Enforce.** Set `CSP_MODE = 'enforce'` in `src/lib/csp.mjs`. The postbuild
   script then swaps the hash-based `script-src` into the enforcing CSP line of
   `_headers`, and the middleware sends SSR pages Astro's header merged with the
   other site directives as the enforcing CSP. With the
   hashes that line would be over 2,000 characters, so the script moves
   `img-src` and `connect-src` into a second `Content-Security-Policy` line in
   the same rule. Browsers enforce both policies, so those two keep their exact
   host lists, and `script-src` stays in a single policy. Deploy a
   preview first and check Zaraz (Meta Pixel `Lead` on a booking CTA click), GA4
   after cookie consent, and the Ads conversion.
4. **Rollback:** set `CSP_MODE` back to `'report-only'`, or remove
   `security.csp` from `astro.config.mjs` and the postbuild step.

## Rules for new scripts

- Prefer a normal `<script>` (bundled and hashed by Astro).
- If it must be `is:inline`, put the code in `src/scripts/inline/<name>.js` and
  render it with `<script is:inline set:html={code}></script>`. Pass values
  through `data-*` attributes and `document.currentScript.dataset`, not
  `define:vars`, because a value in the body changes the hash.
- The postbuild fails if the `_headers` CSP line passes 2,000 characters
  (Cloudflare ignores longer lines). Today the line is about 1,400 characters,
  which leaves room for about ten more hashes.
