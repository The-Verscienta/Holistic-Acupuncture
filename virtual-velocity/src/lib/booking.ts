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

/**
 * Check the form's public schema. Throws if it isn't set up as we need: Kiln
 * silently drops fields it doesn't know, so a renamed `phone` would save
 * requests nobody could answer.
 */
export function checkBookingForm(schema: any): void {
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
  for (const field of fields) {
    if (!(field?.name in FIELD_TYPES)) problems.push(`unexpected field ${field?.name}`);
  }
  // We don't send a token, so Kiln would hold every request as spam.
  if (schema?.challenge) problems.push('human verification must be off');

  if (problems.length) throw new Error(`Kiln form "${BOOKING_FORM_SLUG}": ${problems.join('; ')}`);
}

// --- Requests --------------------------------------------------------------

/** Exactly what is sent to Kiln. */
export interface BookingRequest {
  name: string;
  phone: string;
  email: string;
  first_choice: string;
  backup_choice?: string;
}

export type BookingErrors = Partial<Record<keyof BookingRequest, string>>;

// Same rules as Kiln, so it doesn't refuse something we accepted.
const EMAIL_PATTERN =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;
const PHONE_PATTERN = /^[0-9+() .-]{1,32}$/;

export const TIME_GONE = 'That time is no longer listed. Please choose another.';

/** Check a request against the current times. Anything but these five fields is ignored. */
export function checkBookingRequest(
  input: unknown,
  times: BookingTime[]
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

  if (Object.keys(errors).length) return { errors };
  return {
    request: { name, phone, email, first_choice: first, ...(backup && { backup_choice: backup }) },
  };
}
