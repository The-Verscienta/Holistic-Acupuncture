/**
 * Kiln CMS client — thin fetch wrappers over Kiln's two read surfaces:
 *
 *  - JSON:API (`/api/json/...`) for lists and record metadata (everything
 *    except blocks: title, slug, excerpt, custom_fields, seo_*, published_at,
 *    relationships).
 *  - Fired-artifact API (`/api/content/:type/:slug`) for a published record's
 *    block tree (rich_text bodies are Portable Text; image blocks carry the
 *    final Cloudflare Images URL).
 *
 * Base URL comes from KILN_API_URL (astro:env, public server var): validated
 * and inlined at build time — a build without it fails. It's a URL, not a
 * secret, and SSR routes use the same value.
 */

import { KILN_API_URL } from 'astro:env/server';

export function kilnBaseUrl(override?: string): string {
  const url = override || KILN_API_URL;
  // Tolerate a bare host ("api.example.com") — fetch needs an absolute URL,
  // and a scheme-less env var otherwise fails with an opaque "Invalid URL".
  const withScheme = /^https?:\/\//.test(url) ? url : `https://${url}`;
  return withScheme.replace(/\/$/, '');
}

/**
 * Media uploaded through Kiln's local storage adapter comes back as a
 * root-relative path ("/uploads/<id>.jpg") served by the Kiln host itself.
 * Left as-is, the browser requests it from the site's origin and 404s, so
 * anchor it to the Kiln base. Absolute URLs (Cloudflare Images) pass through.
 */
function absoluteMediaUrl(url: unknown, base: string): unknown {
  return typeof url === 'string' && url.startsWith('/') && !url.startsWith('//')
    ? `${base}${url}`
    : url;
}

export interface JsonApiResource {
  id: string;
  type: string;
  attributes: Record<string, any>;
  relationships?: Record<string, { data?: { id: string; type: string } | Array<{ id: string; type: string }> | null }>;
}

export interface JsonApiResult {
  records: JsonApiResource[];
  /** Included resources indexed by `${type}:${id}` */
  included: Map<string, JsonApiResource>;
}

/**
 * Kiln couldn't answer: a 5xx (after retries), a network failure or a timeout.
 * On SSR requests also a refusal that says nothing about the content (see
 * isLiveRefusal), which is no reason to fail the visitor's page when a saved
 * copy can be served.
 */
export class KilnUnavailableError extends Error {}

/** Any other unexpected status, e.g. 401 for a password-locked record. */
export class KilnStatusError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export interface KilnFetchOptions {
  baseUrl?: string;
  /**
   * A visitor is waiting (SSR): give up quickly when Kiln is down, so the
   * caller can serve saved content. Builds leave this off and retry patiently.
   */
  live?: boolean;
}

interface ListOptions extends KilnFetchOptions {
  include?: string[];
  sort?: string;
  /** Extra query params, e.g. { 'filter[slug]': 'x' } */
  params?: Record<string, string>;
}

/**
 * Fetch every page of a JSON:API collection route (e.g. "posts/published").
 */
export async function kilnList(path: string, options: ListOptions = {}): Promise<JsonApiResult> {
  const base = kilnBaseUrl(options.baseUrl);
  const search = new URLSearchParams();
  if (options.include?.length) search.set('include', options.include.join(','));
  if (options.sort) search.set('sort', options.sort);
  for (const [key, value] of Object.entries(options.params || {})) search.set(key, value);
  search.set('page[limit]', '100');

  let url: string | null = `${base}/api/json/${path}?${search.toString()}`;
  const records: JsonApiResource[] = [];
  const included = new Map<string, JsonApiResource>();

  while (url) {
    const res = await kilnGet(url, options.live);
    if (!res.ok) throw statusError('JSON:API', res, url, options.live);
    const body: any = JSON.parse(res.text);
    records.push(...(body.data || []));
    for (const inc of body.included || []) {
      if (inc.attributes?.url) inc.attributes.url = absoluteMediaUrl(inc.attributes.url, base);
      included.set(`${inc.type}:${inc.id}`, inc);
    }
    const next = body.links?.next;
    url = next ? (next.startsWith('http') ? next : `${base}${next}`) : null;
  }

  return { records, included };
}

/** Resolve a to-one relationship out of the included map. */
export function related(
  record: JsonApiResource,
  name: string,
  included: Map<string, JsonApiResource>
): JsonApiResource | null {
  const data = record.relationships?.[name]?.data;
  if (!data || Array.isArray(data)) return null;
  return included.get(`${data.type}:${data.id}`) || null;
}

/** Resolve a to-many relationship out of the included map. */
export function relatedList(
  record: JsonApiResource,
  name: string,
  included: Map<string, JsonApiResource>
): JsonApiResource[] {
  const data = record.relationships?.[name]?.data;
  if (!Array.isArray(data)) return [];
  return data
    .map((ref) => included.get(`${ref.type}:${ref.id}`))
    .filter((r): r is JsonApiResource => Boolean(r));
}

export interface KilnArtifact {
  id: string;
  type: string;
  slug: string;
  title: string;
  blocks: Array<Record<string, any>>;
}

// Astro's static build renders every page concurrently, which would fan out
// hundreds of parallel artifact fetches and trip Kiln's rate limiter — gate
// them through a small semaphore instead.
const MAX_CONCURRENT = 4;
let active = 0;
const waiters: Array<() => void> = [];

async function withSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= MAX_CONCURRENT) {
    await new Promise<void>((resolve) => waiters.push(resolve));
  }
  active++;
  try {
    return await fn();
  } finally {
    active--;
    waiters.shift()?.();
  }
}

interface KilnResponse {
  ok: boolean;
  status: number;
  text: string;
  /**
   * Cloudflare answered instead of Kiln: a challenge or block from a zone
   * security feature (Bot Fight Mode challenges the Worker's subrequests,
   * which carry no user agent). Cloudflare marks these with `cf-mitigated`;
   * Kiln's own responses never have it.
   */
  mitigated: boolean;
}

// On SSR, a refusal that says nothing about the content falls back to the
// saved copy: 429 anywhere (still rate limited after liveGet's retries), and
// 403 on a published *list*, which Kiln never withholds, so a 403 there is
// something in front of Kiln (a Cloudflare bot rule) refusing the Worker. A
// 403 on a single artifact keeps its meaning (withheld / password-locked, see
// loadLiveBody in kilnLive.ts). Builds still fail on all of these.
function isLiveRefusal(api: string, status: number): boolean {
  return status === 429 || (status === 403 && api === 'JSON:API');
}

function statusError(api: string, res: KilnResponse, url: string, live = false): Error {
  const { status } = res;
  const message = `Kiln ${api} ${status}${res.mitigated ? ' (Cloudflare challenge, cf-mitigated)' : ''} for ${url}`;
  // A Cloudflare challenge says nothing about the record, so even a 403 on a
  // single artifact must not be read as "withheld" (which 404s the post).
  return status >= 500 || (live && (res.mitigated || isLiveRefusal(api, status)))
    ? new KilnUnavailableError(message)
    : new KilnStatusError(message, status);
}

/** GET including the body, so a connection lost midway counts as a network failure. */
async function get(url: string, init?: RequestInit): Promise<KilnResponse & { retryAfter: number }> {
  try {
    const res = await fetch(url, init);
    return {
      ok: res.ok,
      status: res.status,
      text: await res.text(),
      retryAfter: Number(res.headers.get('retry-after')) || 0,
      mitigated: res.headers.has('cf-mitigated'),
    };
  } catch (err) {
    throw new KilnUnavailableError(`Kiln unreachable for ${url}: ${err}`);
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Build-time GET: patient retry/backoff on 429 and 503, through the semaphore. */
function buildGet(url: string): Promise<KilnResponse> {
  return withSlot(async () => {
    let res = await get(url);
    for (let attempt = 1; attempt < 6 && (res.status === 429 || res.status === 503); attempt++) {
      await sleep(Math.max(res.retryAfter * 1000, 500 * attempt));
      res = await get(url);
    }
    return res;
  });
}

// Well above a slow healthy response (a full list page has taken 5s), so being
// slow isn't mistaken for being down.
const LIVE_TIMEOUT_MS = 10_000;

/**
 * SSR GET. Kiln sends Retry-After when it is up but asks us to wait (a new
 * post's artifact is still firing, or we're rate limited): honour it, so new
 * posts still appear. Without it, a 503 is the proxy saying Kiln is down, so
 * retry once. Skips the semaphore: a request cancelled while holding a slot
 * never releases it, which would eventually block the whole isolate.
 */
async function liveGet(url: string): Promise<KilnResponse> {
  for (let attempt = 1; ; attempt++) {
    const res = await get(url, { signal: AbortSignal.timeout(LIVE_TIMEOUT_MS) });
    if (res.status !== 429 && res.status !== 503) return res;
    if (attempt >= (res.retryAfter ? 4 : 2)) return res;
    await sleep(res.retryAfter ? Math.min(res.retryAfter * 1000, 2000) : 500);
  }
}

const kilnGet = (url: string, live = false) => (live ? liveGet(url) : buildGet(url));

/**
 * Fetch a published record's fired JSON artifact (block tree). Returns null
 * on 404 (not published / unknown slug). 503 (artifact still firing) and 429
 * (rate limited) are retried, see KilnFetchOptions.live.
 */
export async function kilnArtifact(
  type: string,
  slug: string,
  options: KilnFetchOptions = {}
): Promise<KilnArtifact | null> {
  const base = kilnBaseUrl(options.baseUrl);
  const url = `${base}/api/content/${type}/${encodeURIComponent(slug)}`;
  const res = await kilnGet(url, options.live);
  if (res.ok) {
    const artifact = JSON.parse(res.text) as KilnArtifact;
    for (const block of artifact.blocks || []) {
      if (block._type === 'image' && block.url) block.url = absoluteMediaUrl(block.url, base);
    }
    return artifact;
  }
  if (res.status === 404) return null;
  throw statusError('artifact', res, url, options.live);
}
