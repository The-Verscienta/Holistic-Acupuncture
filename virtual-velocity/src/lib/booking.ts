/**
 * New-patient visit requests: the rules, with no network or page code, so
 * scripts/test-booking.js can test them. Setup: docs/BOOKING-REQUESTS.md.
 *
 * Staff publish times in Kiln as "Available time" entries. Requests are saved
 * separately, in a private Kiln form. A request does not reserve a time.
 */

/** The Kiln form's slug. */
export const BOOKING_FORM_SLUG = 'new-patient-booking';

/** The Kiln content type that holds the times. */
export const AVAILABLE_TIME_TYPE = 'available_time';

/** Optional Kiln form field: a time the patient would like instead. */
export const PREFERRED_TIME_FIELD = 'preferred_time';

/** Offered after the times, whenever there are any. */
export const CONTACT_ME = 'None of these work. Please contact me.';

/** Times sooner than this are hidden, so staff have time to confirm. */
export const MIN_NOTICE_HOURS = 24;

const TIME_ZONE = 'America/Chicago';
const HOUR_MS = 60 * 60 * 1000;

export interface BookingTime {
  /** What is saved in Kiln for staff to read, e.g. "Tue, Dec 8, 2026, 2:15 PM". */
  value: string;
  /** e.g. "Tuesday, December 8" */
  day: string;
  /** e.g. "2:15 PM" */
  clock: string;
  /** Epoch ms. */
  at: number;
}

// --- Times -----------------------------------------------------------------

const clinicClock = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
});

/** The moment a clinic clock shows this time, or null if it never does. */
function clinicTime(year: number, month: number, day: number, hour: number, minute: number): number | null {
  const wanted = [year, month, day, hour, minute].join();
  // Central is UTC-5 in daylight time and UTC-6 otherwise.
  for (const offset of [5, 6]) {
    const at = Date.UTC(year, month - 1, day, hour + offset, minute);
    const parts = clinicClock.formatToParts(at);
    const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
    const shown = [part('year'), part('month'), part('day'), part('hour'), part('minute')].join();
    if (shown === wanted) return at;
  }
  return null;
}

const format = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, ...options });
const longDay = format({ weekday: 'long', month: 'long', day: 'numeric' });
const shortDay = format({ weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });

/**
 * Read an entry's `visit_date` ("2026-12-08") and `start_time` ("14:15").
 * Neither has a time zone in Kiln, so they always mean the clinic's clock.
 * Null if either is missing, malformed or doesn't exist (e.g. February 30).
 */
export function parseBookingTime(date: unknown, time: unknown): BookingTime | null {
  const d = typeof date === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const t = typeof time === 'string' && /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!d || !t) return null;

  const [year, month, day] = d.slice(1).map(Number);
  const [hour, minute] = t.slice(1).map(Number);
  const at = clinicTime(year, month, day, hour, minute);
  if (at === null) return null;

  const clock = `${hour % 12 || 12}:${t[2]} ${hour < 12 ? 'AM' : 'PM'}`;
  return { value: `${shortDay.format(at)}, ${clock}`, day: longDay.format(at), clock, at };
}

/** The times patients can choose now: valid, far enough ahead, in order, no repeats. */
export function bookingTimes(entries: Array<{ attributes?: any }>, now: number): BookingTime[] {
  const earliest = now + MIN_NOTICE_HOURS * HOUR_MS;
  const byMoment = new Map<number, BookingTime>();
  for (const { attributes } of entries) {
    const fields = attributes?.custom_fields;
    const time = parseBookingTime(fields?.visit_date, fields?.start_time);
    if (time && time.at >= earliest) byMoment.set(time.at, time);
  }
  return [...byMoment.values()].sort((a, b) => a.at - b.at);
}

// --- The Kiln form ---------------------------------------------------------

const FIELD_TYPES: Record<string, string[]> = {
  name: ['string'],
  phone: ['phone'],
  email: ['email'],
  // Text, because Kiln can't check these against the published times. We do.
  first_choice: ['string'],
  backup_choice: ['string'],
};
const REQUIRED_FIELDS = ['name', 'phone', 'email', 'first_choice'];

/** Kiln's limits on the preferred time (the field's `limits`), all optional. */
export interface TimeLimits {
  earliest_date?: string | null;
  latest_date?: string | null;
  earliest_time?: string | null;
  latest_time?: string | null;
  slot_minutes?: number | null;
}

/** The preferred-time question, as staff set it up in Kiln. */
export interface PreferredTime {
  label: string;
  help: string;
  limits: TimeLimits;
}

/**
 * Check the form's public schema, and return the preferred-time question if
 * the form has one. Throws if the form isn't set up as we need: Kiln silently
 * drops fields it doesn't know, so a renamed `phone` would save requests
 * nobody could answer.
 *
 * `preferred_time` is optional because Kiln only has Date and time fields from
 * 1.14.1. An older Kiln leaves the field out of the schema, and then we don't
 * ask: it would drop the answer.
 */
export function checkBookingForm(schema: any): PreferredTime | null {
  const problems: string[] = [];
  const fields: any[] = Array.isArray(schema?.fields) ? schema.fields : [];

  for (const [name, types] of Object.entries(FIELD_TYPES)) {
    const field = fields.find((f) => f?.name === name);
    const required = REQUIRED_FIELDS.includes(name);
    if (!field) problems.push(`${name} is missing`);
    else if (!types.includes(field.type)) problems.push(`${name} must be type ${types.join(' or ')}`);
    else if (Boolean(field.required) !== required) {
      problems.push(`${name} must be ${required ? 'required' : 'optional'}`);
    }
  }

  const preferred = fields.find((f) => f?.name === PREFERRED_TIME_FIELD);
  if (preferred) {
    if (preferred.type !== 'datetime') problems.push(`${PREFERRED_TIME_FIELD} must be type datetime`);
    else if (preferred.required) problems.push(`${PREFERRED_TIME_FIELD} must be optional`);
    // Kiln can show or hide a field by an earlier answer. We decide that here.
    else if (preferred.condition) problems.push(`${PREFERRED_TIME_FIELD} must have no condition`);
  }

  for (const field of fields) {
    if (!(field?.name in FIELD_TYPES) && field?.name !== PREFERRED_TIME_FIELD) {
      problems.push(`unexpected field ${field?.name}`);
    }
  }
  // We don't send a token, so Kiln would hold every request as spam.
  if (schema?.challenge) problems.push('human verification must be off');

  if (problems.length) throw new Error(`Kiln form "${BOOKING_FORM_SLUG}": ${problems.join('; ')}`);
  if (!preferred) return null;

  const text = (value: unknown, fallback = '') => (typeof value === 'string' ? value.trim() : fallback);
  return {
    label: text(preferred.label) || 'Is there a time that would work for you?',
    help: text(preferred.help_text),
    limits: typeof preferred.limits === 'object' && preferred.limits !== null ? preferred.limits : {},
  };
}

// --- Preferred time --------------------------------------------------------

const DATETIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d)$/;
const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const clockText = (hhmm: string) => {
  const hour = Number(hhmm.slice(0, 2));
  return `${hour % 12 || 12}:${hhmm.slice(3, 5)} ${hour < 12 ? 'AM' : 'PM'}`;
};
const dateText = (iso: string) => longDay.format(Date.parse(`${iso}T12:00:00Z`));

/** The clinic's date (YYYY-MM-DD) at a moment. */
function clinicDate(at: number): string {
  const parts = clinicClock.formatToParts(at);
  const part = (type: string) => parts.find((p) => p.type === type)!.value.padStart(2, '0');
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/**
 * Why `value` (as a `datetime-local` input sends it, "2026-12-09T15:30") can't
 * be the preferred time, or null if it can. Applies Kiln's limits, which Kiln
 * checks again, and our own: at least MIN_NOTICE_HOURS from now.
 */
export function preferredTimeError(value: string, limits: TimeLimits, now: number): string | null {
  const match = DATETIME_PATTERN.exec(value);
  const at = match && clinicTime(...(match.slice(1).map(Number) as [number, number, number, number, number]));
  if (!match || at == null) return 'Please choose a real date and time.';

  const date = value.slice(0, 10);
  const time = value.slice(11);
  const { earliest_date, latest_date, earliest_time, latest_time, slot_minutes } = limits;

  if (at < now + MIN_NOTICE_HOURS * HOUR_MS) {
    return `Please choose a time at least ${MIN_NOTICE_HOURS} hours from now.`;
  }
  if (earliest_date && date < earliest_date) return `Please choose ${dateText(earliest_date)} or later.`;
  if (latest_date && date > latest_date) return `Please choose ${dateText(latest_date)} or earlier.`;
  if ((earliest_time && time < earliest_time) || (latest_time && time > latest_time)) {
    if (earliest_time && latest_time) {
      return `Please choose a time from ${clockText(earliest_time)} to ${clockText(latest_time)}.`;
    }
    return earliest_time
      ? `Please choose ${clockText(earliest_time)} or later.`
      : `Please choose ${clockText(latest_time!)} or earlier.`;
  }
  if (slot_minutes && (minutesOf(time) - minutesOf(earliest_time || '00:00')) % slot_minutes !== 0) {
    return `Please choose a time in ${slot_minutes}-minute steps, starting from ${clockText(earliest_time || '00:00')}.`;
  }
  return null;
}

/**
 * `min`, `max` and `step` for the browser's picker. The browser counts steps
 * from `min`, so `min` is a whole day's earliest time, never "now". It can be
 * a little early; the server checks the 24 hours.
 */
export function preferredTimeInput(limits: TimeLimits, now: number): { min: string; max?: string; step: number } {
  const soonest = clinicDate(now + MIN_NOTICE_HOURS * HOUR_MS);
  const day = limits.earliest_date && limits.earliest_date > soonest ? limits.earliest_date : soonest;
  return {
    min: `${day}T${limits.earliest_time || '00:00'}`,
    ...(limits.latest_date && { max: `${limits.latest_date}T${limits.latest_time || '23:59'}` }),
    step: (limits.slot_minutes || 1) * 60,
  };
}

// --- Requests --------------------------------------------------------------

/** Exactly what is sent to Kiln. */
export interface BookingRequest {
  name: string;
  phone: string;
  email: string;
  first_choice: string;
  backup_choice?: string;
  preferred_time?: string;
}

export type BookingErrors = Partial<Record<keyof BookingRequest, string>>;

// Same rules as Kiln, so it doesn't refuse something we accepted.
const EMAIL_PATTERN =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;
const PHONE_PATTERN = /^[0-9+() .-]{1,32}$/;

export const TIME_GONE = 'That time is no longer listed. Please choose another.';

/**
 * Check a request against the current times. Anything else is ignored. The
 * preferred time is kept only with "contact me", and only if the form asks
 * for it (`preferred`).
 */
export function checkBookingRequest(
  input: unknown,
  times: BookingTime[],
  preferred: PreferredTime | null = null,
  now = Date.now()
): { request: BookingRequest } | { errors: BookingErrors } {
  const raw = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>;
  const text = (key: string) => (typeof raw[key] === 'string' ? (raw[key] as string).trim() : '');
  // Must match a listed time exactly.
  const option = (key: string) => (typeof raw[key] === 'string' ? (raw[key] as string) : '');
  const listed = (value: string) => times.some((time) => time.value === value);

  const errors: BookingErrors = {};

  const name = text('name');
  if (!name) errors.name = 'Please enter your name.';
  else if (name.length > 100 || /[\u0000-\u001f\u007f]/.test(name)) errors.name = 'Please enter a shorter name.';

  const phone = text('phone');
  const digits = phone.replace(/\D/g, '').length;
  // Kiln accepts 6 digits, but staff need a number they can call.
  if (!PHONE_PATTERN.test(phone) || digits < 10 || digits > 15) {
    errors.phone = 'Please enter your phone number with area code.';
  }

  const email = text('email');
  if (email.length > 254 || !EMAIL_PATTERN.test(email)) errors.email = 'Please enter a valid email address.';

  const first = option('first_choice');
  const contactOnly = first === CONTACT_ME;
  if (!first) errors.first_choice = 'Please choose a time.';
  else if (!contactOnly && !listed(first)) errors.first_choice = TIME_GONE;

  const backup = contactOnly ? '' : option('backup_choice');
  if (backup && !listed(backup)) errors.backup_choice = TIME_GONE;
  else if (backup && backup === first) errors.backup_choice = 'Please choose a different backup time.';

  const wanted = contactOnly && preferred ? text(PREFERRED_TIME_FIELD) : '';
  const wantedError = wanted && preferredTimeError(wanted, preferred!.limits, now);
  if (wantedError) errors.preferred_time = wantedError;

  if (Object.keys(errors).length) return { errors };
  return {
    request: {
      name,
      phone,
      email,
      first_choice: first,
      ...(backup && { backup_choice: backup }),
      ...(wanted && { preferred_time: wanted }),
    },
  };
}
