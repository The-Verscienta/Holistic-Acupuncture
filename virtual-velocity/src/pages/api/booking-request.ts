/**
 * New-patient visit requests (see docs/BOOKING-REQUESTS.md).
 *
 *   GET   the times patients can choose
 *   POST  save a request in Kiln, then tell staff there is one
 *
 * Privacy: never log, email or track what a patient entered. Kiln holds the
 * only copy. Don't reuse code from contact.ts: it emails submissions, and logs
 * and sends contact details to Meta.
 */

import type { APIRoute } from 'astro';
import {
  BOOKING_REQUESTS_ENABLED,
  PUBLIC_ADMIN_EMAIL,
  RESEND_API_KEY,
  RESEND_FROM_EMAIL,
  RESEND_FROM_NAME,
} from 'astro:env/server';
import { env, waitUntil } from 'cloudflare:workers';
import {
  AVAILABLE_TIME_TYPE,
  BOOKING_FORM_SLUG,
  bookingTimes,
  checkBookingForm,
  checkBookingRequest,
  preferredTimeInput,
  type BookingRequest,
  type BookingTime,
  type PreferredTime,
} from '../../lib/booking';
import { getAllowedOrigins } from '../../lib/config';
import { sendBookingRequestAlert } from '../../lib/email';
import { kilnBaseUrl, kilnList, type JsonApiResource } from '../../lib/kiln';
import { validateOriginList } from '../../lib/sanitize';

export const prerender = false;

const MAX_BODY_CHARS = 4_000;
const KILN_TIMEOUT_MS = 10_000;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex',
    },
  });
}

/** `error` codes are turned into messages by BookingRequestForm.astro. */
const fail = (status: number, error: string, extra = {}) => json(status, { success: false, error, ...extra });

const formUrl = () => `${kilnBaseUrl()}/api/forms/${BOOKING_FORM_SLUG}`;

// Only for showing the list. Keeps page views from using up Kiln's rate limit;
// a POST always checks the current list.
const LIST_CACHE_MS = 30_000;
let listCache: { at: number; entries: JsonApiResource[]; preferred: PreferredTime | null } | undefined;

/** The preferred-time question, if any. Throws unless the form is active and set up right. */
async function checkForm(): Promise<PreferredTime | null> {
  const res = await fetch(formUrl(), { signal: AbortSignal.timeout(KILN_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`Kiln form "${BOOKING_FORM_SLUG}": status ${res.status}`);
  return checkBookingForm(await res.json());
}

/**
 * The published times, if the form can take requests. Throws if Kiln is down
 * or the form isn't ready. Never falls back to saved times like the blog does:
 * they may already be taken.
 */
async function load() {
  const [{ records }, preferred] = await Promise.all([
    kilnList('entries/published', { live: true, params: { 'filter[type_name]': AVAILABLE_TIME_TYPE } }),
    checkForm(),
  ]);
  listCache = { at: Date.now(), entries: records, preferred };
  return listCache;
}

/** What the page needs to ask for a preferred time. */
function preferredQuestion(preferred: PreferredTime | null, now: number) {
  return preferred && { label: preferred.label, help: preferred.help, ...preferredTimeInput(preferred.limits, now) };
}

/** Staff must hear about each request, so don't take any if we can't email them. */
const canAlertStaff = () => Boolean(RESEND_API_KEY && PUBLIC_ADMIN_EMAIL && env.BOOKING_RATE_LIMIT);

function unavailable(err: unknown): Response {
  // Safe to log: these errors are about Kiln and its form, not the patient.
  console.error('[booking] unavailable:', err instanceof Error ? err.message : 'unknown error');
  return fail(503, 'unavailable');
}

export const GET: APIRoute = async () => {
  if (!BOOKING_REQUESTS_ENABLED) return fail(404, 'disabled');
  if (!canAlertStaff()) return unavailable(new Error('email or rate limit is not configured'));
  try {
    const fresh = listCache && Date.now() - listCache.at < LIST_CACHE_MS;
    const { entries, preferred } = fresh ? listCache! : await load();
    const now = Date.now();
    return json(200, { success: true, times: bookingTimes(entries, now), preferred: preferredQuestion(preferred, now) });
  } catch (err) {
    return unavailable(err);
  }
};

type SaveResult = 'saved' | 'refused' | 'time-refused' | 'busy' | 'unconfirmed';

/** Save once. Never retried: after a timeout, Kiln may already have saved it. */
async function save(request: BookingRequest): Promise<SaveResult> {
  try {
    const res = await fetch(formUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(KILN_TIMEOUT_MS),
    });
    if (res.status === 429) return 'busy';
    // 404: the form was just turned off.
    if (res.status === 404) return 'refused';
    const body: any = await res.json();
    // Kiln's limits on the preferred time changed since we checked.
    if (res.status === 422) return body?.errors?.preferred_time ? 'time-refused' : 'refused';
    // "held" means Kiln filed it as spam because verification was just turned on.
    return res.ok && body?.ok === true && body.challenge !== 'held' ? 'saved' : 'unconfirmed';
  } catch {
    // Not logged: nothing here may carry what the patient entered.
    return 'unconfirmed';
  }
}

export const POST: APIRoute = async ({ request }) => {
  if (!BOOKING_REQUESTS_ENABLED) return fail(404, 'disabled');
  if (!validateOriginList(request, getAllowedOrigins(request))) return fail(403, 'forbidden');
  // Also refuses a plain HTML form post.
  if (!request.headers.get('content-type')?.startsWith('application/json')) return fail(415, 'invalid');
  if (!canAlertStaff()) return unavailable(new Error('email or rate limit is not configured'));

  const ip = request.headers.get('cf-connecting-ip') ?? 'unknown';
  const { success: allowed } = await env.BOOKING_RATE_LIMIT!.limit({ key: ip });
  if (!allowed) return fail(429, 'busy');

  // Content-Length can be missing or wrong, so check the header and the body.
  if (Number(request.headers.get('content-length')) > MAX_BODY_CHARS) return fail(413, 'invalid');
  let input: any;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_CHARS) return fail(413, 'invalid');
    input = JSON.parse(text);
  } catch {
    return fail(400, 'invalid');
  }

  // Honeypot. Not a fake success: if autofill ever fills it, the patient has
  // to know that nothing was sent.
  if (input?.leave_blank) return fail(400, 'refused');

  let times: BookingTime[];
  let preferred: PreferredTime | null;
  const now = Date.now();
  try {
    const loaded = await load();
    times = bookingTimes(loaded.entries, now);
    preferred = loaded.preferred;
  } catch (err) {
    return unavailable(err);
  }

  // So the page can redraw its choices after a problem.
  const current = { times, preferred: preferredQuestion(preferred, now) };
  const checked = checkBookingRequest(input, times, preferred, now);
  if ('errors' in checked) return fail(422, 'check', { errors: checked.errors, ...current });

  const result = await save(checked.request);
  switch (result) {
    case 'saved':
      // The request is safe in Kiln, so the patient needn't wait for this. A
      // failure is logged, and the page tells patients to call if they don't
      // hear back.
      waitUntil(alertStaff());
      return json(200, { success: true });
    case 'time-refused':
      return fail(422, 'check', {
        errors: { preferred_time: 'Please choose a different time.' },
        ...current,
      });
    case 'busy':
      return fail(503, 'busy');
    case 'refused':
      console.error('[booking] Kiln refused a request we accepted: check the form setup');
      return fail(502, 'refused');
    default:
      console.error('[booking] Kiln did not confirm a request: check its Entries tab');
      // It may have been saved, so staff should look.
      waitUntil(alertStaff());
      return fail(502, 'unconfirmed');
  }
};

async function alertStaff(): Promise<void> {
  const sent = await sendBookingRequestAlert(`${kilnBaseUrl()}/editor/forms`, {
    resendApiKey: RESEND_API_KEY,
    resendFromEmail: RESEND_FROM_EMAIL,
    resendFromName: RESEND_FROM_NAME,
    adminEmail: PUBLIC_ADMIN_EMAIL,
  });
  if (!sent) console.error('[booking] staff alert failed: check the Kiln form for new requests');
}
