import type { APIRoute } from 'astro';

export const prerender = false;

// CSP violation reports (issue #56, docs/CSP.md). Browsers POST them here
// because of `report-uri /api/csp-report` in the Report-Only (later enforcing)
// script-src. Each report becomes one log line in Workers Logs
// (observability is on in wrangler.jsonc); search for "csp-violation".

const MAX_BYTES = 16_000;
const MAX_FIELD = 300;

type Report = Record<string, unknown>;

function field(report: Report, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = report[key];
    if (typeof value === 'string' && value) return value.slice(0, MAX_FIELD);
    if (typeof value === 'number') return String(value);
  }
  return undefined;
}

/** Path only: query strings can carry UTM, click IDs and other visitor data. */
function pathOf(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).pathname;
  } catch {
    return url.split('?')[0];
  }
}

/** Origin + path of a blocked URL; keywords ("inline", "eval") pass through. */
function blockedOf(url: string | undefined): string | undefined {
  if (!url || !/^https?:/.test(url)) return url;
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}`;
  } catch {
    return url.split('?')[0];
  }
}

export const POST: APIRoute = async ({ request }) => {
  const length = Number(request.headers.get('content-length') ?? 0);
  if (length > MAX_BYTES) return new Response(null, { status: 413 });

  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > MAX_BYTES) return new Response(null, { status: 413 });
    body = JSON.parse(text);
  } catch {
    return new Response(null, { status: 400 });
  }

  // report-uri sends { "csp-report": {...} }; the Reporting API sends
  // [{ type: "csp-violation", body: {...} }, ...].
  const reports: Report[] = Array.isArray(body)
    ? body
        .filter((r) => r && typeof r === 'object' && (r as Report).type === 'csp-violation')
        .map((r) => (r as { body?: Report }).body ?? {})
    : body && typeof body === 'object' && 'csp-report' in body
      ? [((body as Record<string, unknown>)['csp-report'] ?? {}) as Report]
      : [];

  for (const report of reports.slice(0, 10)) {
    console.warn(
      JSON.stringify({
        event: 'csp-violation',
        disposition: field(report, 'disposition'),
        directive: field(report, 'effective-directive', 'effectiveDirective', 'violated-directive'),
        blocked: blockedOf(field(report, 'blocked-uri', 'blockedURL')),
        page: pathOf(field(report, 'document-uri', 'documentURL')),
        source: blockedOf(field(report, 'source-file', 'sourceFile')),
        line: field(report, 'line-number', 'lineNumber'),
        sample: field(report, 'script-sample', 'sample'),
      })
    );
  }

  return new Response(null, { status: 204 });
};
