/**
 * Jane booking clicks: Meta Pixel `InitiateCheckout` plus the landing
 * attribution Jane's own GA4 can read.
 *
 * The pixel (Cloudflare Zaraz) is not loaded here. Callers pass a live `fbq`
 * lookup and skip the event when it isn't a function. Attribution is the
 * visitor's own utm_* / fbclid / gclid, kept in sessionStorage so it survives
 * the in-site hop through /book/ and is appended only onto ahha.janeapp.com.
 */

export const JANE_HOST = 'ahha.janeapp.com';

export const ATTRIBUTION_STORAGE_KEY = 'ha_jane_attribution';

/** Skip values long enough to blow the booking URL past browser limits. */
const MAX_VALUE_LENGTH = 1024;

const ATTRIBUTION_KEY = /^(?:utm_[a-z0-9_-]+|fbclid|gclid)$/;

export const JANE_CHECKOUT_EVENT = {
  command: 'track',
  name: 'InitiateCheckout',
  params: {
    content_name: 'Jane booking click',
    value: 39,
    currency: 'USD',
  },
} as const;

export type MetaPixel = (
  command: typeof JANE_CHECKOUT_EVENT.command,
  eventName: typeof JANE_CHECKOUT_EVENT.name,
  params: {
    content_name: string;
    value: number;
    currency: string;
  }
) => void;

export interface JaneBookingDocument {
  addEventListener(type: string, listener: (event: Event) => void, capture?: boolean): void;
}

export interface JaneBookingEnv {
  document: JaneBookingDocument;
  location: { search: string };
  sessionStorage: {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
  };
  /** Read at click time. Zaraz may inject fbq after this script runs. */
  fbq(): MetaPixel | undefined;
}

export function janeHostFromUrl(bookingUrl: string, fallback = JANE_HOST): string {
  try {
    const host = new URL(bookingUrl).hostname.toLowerCase();
    return host || fallback;
  } catch {
    return fallback;
  }
}

export function isAttributionKey(key: string): boolean {
  return ATTRIBUTION_KEY.test(key);
}

/** utm_* , fbclid and gclid from a landing query string. Keys are lowercased. */
export function attributionFromSearch(search: string): Record<string, string> {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const out: Record<string, string> = {};
  for (const [rawKey, value] of params) {
    const key = rawKey.toLowerCase();
    if (!value || value.length > MAX_VALUE_LENGTH || !isAttributionKey(key)) continue;
    out[key] = value;
  }
  return out;
}

export function parseStoredAttribution(raw: string | null): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [rawKey, value] of Object.entries(parsed)) {
      const key = rawKey.toLowerCase();
      if (typeof value !== 'string' || !value || value.length > MAX_VALUE_LENGTH) continue;
      if (!isAttributionKey(key)) continue;
      out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}

/** Incoming landing params replace the same key; other stored keys stay. */
export function mergeAttribution(
  stored: Record<string, string>,
  incoming: Record<string, string>
): Record<string, string> {
  return { ...stored, ...incoming };
}

function hasParam(params: URLSearchParams, key: string): boolean {
  const wanted = key.toLowerCase();
  for (const existing of params.keys()) {
    if (existing.toLowerCase() === wanted) return true;
  }
  return false;
}

/**
 * Append missing attribution to a Jane URL, before the hash so GA4 reads it.
 * Returns null when `href` is not that host. Existing params are left as they are.
 */
export function decorateJaneHref(
  href: string,
  attribution: Record<string, string>,
  host = JANE_HOST
): string | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.hostname.toLowerCase() !== host.toLowerCase()) return null;

  let changed = false;
  for (const [key, value] of Object.entries(attribution)) {
    if (!value || value.length > MAX_VALUE_LENGTH || !isAttributionKey(key)) continue;
    if (hasParam(url.searchParams, key)) continue;
    url.searchParams.set(key, value);
    changed = true;
  }
  return changed ? url.href : href;
}

interface HrefNode {
  tagName?: string;
  href?: string;
  parentElement?: HrefNode | null;
}

function findAnchor(target: unknown): HrefNode | null {
  let node = target as HrefNode | null;
  while (node && typeof node === 'object') {
    const tag = typeof node.tagName === 'string' ? node.tagName.toUpperCase() : '';
    if (tag === 'A' && typeof node.href === 'string' && node.href) return node;
    node = node.parentElement ?? null;
  }
  return null;
}

function buttonOf(event: Event): number | undefined {
  if (!('button' in event)) return undefined;
  const button = (event as MouseEvent).button;
  return typeof button === 'number' ? button : undefined;
}

/** Primary click (including keyboard) or middle-click. Not the right button. */
function shouldTrack(event: Event): boolean {
  const button = buttonOf(event);
  if (event.type === 'click') return button === undefined || button === 0;
  if (event.type === 'auxclick') return button === 1;
  return false;
}

function shouldDecorate(event: Event): boolean {
  if (event.type === 'mousedown') {
    const button = buttonOf(event);
    return button === 0 || button === 1 || button === 2;
  }
  return shouldTrack(event);
}

/**
 * One document-level listener. Decorates Jane links in the capture phase so
 * the browser (and gtag's linker, which listens later) navigates to the
 * updated href, including target=_blank and middle-click.
 */
export function installJaneBookingTracking(env: JaneBookingEnv, host = JANE_HOST): void {
  const read = (): Record<string, string> => {
    try {
      return parseStoredAttribution(env.sessionStorage.getItem(ATTRIBUTION_STORAGE_KEY));
    } catch {
      return {};
    }
  };

  const write = (value: Record<string, string>) => {
    try {
      env.sessionStorage.setItem(ATTRIBUTION_STORAGE_KEY, JSON.stringify(value));
    } catch {
      // Storage disabled (private mode). The click still tracks, without UTMs.
    }
  };

  const incoming = attributionFromSearch(env.location.search);
  if (Object.keys(incoming).length) write(mergeAttribution(read(), incoming));

  const decorate = (target: unknown): HrefNode | null => {
    const link = findAnchor(target);
    if (!link) return null;
    const next = decorateJaneHref(link.href as string, read(), host);
    if (next && next !== link.href) link.href = next;
    return next === null ? null : link;
  };

  const track = () => {
    let pixel: MetaPixel | undefined;
    try {
      pixel = env.fbq();
    } catch {
      return;
    }
    if (typeof pixel !== 'function') return;
    try {
      pixel(JANE_CHECKOUT_EVENT.command, JANE_CHECKOUT_EVENT.name, JANE_CHECKOUT_EVENT.params);
    } catch {
      // A pixel error must not stop the booking tab from opening.
    }
  };

  const onEvent = (event: Event) => {
    try {
      if (!shouldDecorate(event)) return;
      const link = decorate(event.target);
      if (link && shouldTrack(event)) track();
    } catch {
      // Never block navigation.
    }
  };

  env.document.addEventListener('mousedown', onEvent, true);
  env.document.addEventListener('click', onEvent, true);
  env.document.addEventListener('auxclick', onEvent, true);
}
