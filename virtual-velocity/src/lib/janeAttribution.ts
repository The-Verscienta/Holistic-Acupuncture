/**
 * Landing attribution for Jane bookings.
 *
 * utm_* / fbclid / gclid stay in sessionStorage so they survive the hop
 * through /book/. They are written onto an ahha.janeapp.com link only after
 * the visitor accepts analytics cookies (`analytics_consent=accepted`), the
 * same gate as Google Analytics. A decline deletes them.
 *
 * This file only copies those parameters onto Jane links. It does not call a
 * pixel or send an event.
 */

export const JANE_HOST = 'ahha.janeapp.com';

export const ATTRIBUTION_STORAGE_KEY = 'ha_jane_attribution';

/** Skip values long enough to blow the booking URL past browser limits. */
const MAX_VALUE_LENGTH = 1024;

const ATTRIBUTION_KEY = /^(?:utm_[a-z0-9_-]+|fbclid|gclid)$/;

export const ANALYTICS_CONSENT_COOKIE = 'analytics_consent';

export type AnalyticsConsent = 'accepted' | 'declined' | null;

export interface JaneBookingDocument {
  addEventListener(type: string, listener: (event: Event) => void, capture?: boolean): void;
}

export interface JaneAttributionEnv {
  document: JaneBookingDocument;
  location: { search: string };
  sessionStorage: {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
  };
  /** Read at click time, so a choice made on this page counts immediately. */
  consent(): AnalyticsConsent;
}

/** Same cookie the analytics banner sets. Anything else counts as no choice yet. */
export function analyticsConsentFromCookie(cookie: string): AnalyticsConsent {
  const match = cookie.match(new RegExp('(?:^|; )' + ANALYTICS_CONSENT_COOKIE + '=([^;]*)'));
  if (!match) return null;
  if (match[1] === 'accepted') return 'accepted';
  if (match[1] === 'declined') return 'declined';
  return null;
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

/** Primary click (including keyboard), middle-click, or a mouse button going down. */
function shouldDecorate(event: Event): boolean {
  const button = buttonOf(event);
  if (event.type === 'mousedown') return button === 0 || button === 1 || button === 2;
  if (event.type === 'click') return button === undefined || button === 0;
  if (event.type === 'auxclick') return button === 1;
  return false;
}

/**
 * One document-level listener. Decorates Jane links in the capture phase so
 * the browser navigates to the updated href, including target=_blank and
 * middle-click. Decoration waits for analytics consent.
 */
export function installJaneAttribution(env: JaneAttributionEnv, host = JANE_HOST): void {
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
      // Storage disabled (private mode). The click still opens Jane.
    }
  };

  const clear = () => {
    try {
      env.sessionStorage.removeItem(ATTRIBUTION_STORAGE_KEY);
    } catch {
      // Storage disabled. Nothing is sent to Jane either way.
    }
  };

  const consent = (): AnalyticsConsent => {
    try {
      return env.consent();
    } catch {
      return null;
    }
  };

  // Remember the landing params before a choice, so Accept on a later page
  // can still attach them. A decline deletes them and they are never copied
  // onto the Jane URL until consent is accepted.
  if (consent() === 'declined') clear();
  else {
    const incoming = attributionFromSearch(env.location.search);
    if (Object.keys(incoming).length) write(mergeAttribution(read(), incoming));
  }

  const decorate = (target: unknown) => {
    const link = findAnchor(target);
    if (!link || typeof link.href !== 'string') return;
    const attribution = consent() === 'accepted' ? read() : {};
    const next = decorateJaneHref(link.href, attribution, host);
    if (next && next !== link.href) link.href = next;
  };

  const onEvent = (event: Event) => {
    try {
      if (consent() === 'declined') clear();
      if (!shouldDecorate(event)) return;
      decorate(event.target);
    } catch {
      // Never block navigation.
    }
  };

  env.document.addEventListener('mousedown', onEvent, true);
  env.document.addEventListener('click', onEvent, true);
  env.document.addEventListener('auxclick', onEvent, true);
  // Bubble, so this runs after the consent banner has written its cookie.
  env.document.addEventListener('click', () => {
    try {
      if (consent() === 'declined') clear();
    } catch {
      // Ignore.
    }
  });
}
