/**
 * New-patient visit requests: the rules, with no network or page code, so
 * scripts/test-booking.js can test them. Setup: docs/BOOKING-REQUESTS.md.
 *
 * Staff keep the list of times in Kiln, as the options of the form's
 * `first_choice` field. A request does not reserve a time.
 */

/** The Kiln form's slug. */
export const BOOKING_FORM_SLUG = 'new-patient-booking';

/** Optional extra option in Kiln. Must match exactly. */
export const CONTACT_ME = 'None of these work. Please contact me.';

/** Times sooner than this are hidden, so staff have time to confirm. */
export const MIN_NOTICE_HOURS = 24;

const TIME_ZONE = 'America/Chicago';
const HOUR_MS = 60 * 60 * 1000;

export interface BookingTime {
  /** Exactly as written in Kiln, which only accepts its own options. */
  value: string;
  /** e.g. "Tuesday, December 8 at 2:15 PM" */
  label: string;
  /** Epoch ms. */
  at: number;
}

export interface BookingOptions {
  times: BookingTime[];
  /** Whether "please contact me" is offered. */
  contactMe: boolean;
}

// --- Times -----------------------------------------------------------------

const MONTHS = [
  'january', 'february', 'march', 'april', 'may', 'june', 'july',
  'august', 'september', 'october', 'november', 'december',
];
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

const TIME_PATTERN =
  /^(?:([a-z]+)\.?,?\s+)?([a-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})(?:,|\s+at)?\s+(\d{1,2}):(\d{2})\s*([ap])\.?m\.?$/i;

/** Index of the name that `text` is, or shortens to 3+ letters ("Tue", "Sept"). */
const nameIndex = (names: string[], text: string) =>
  text.length < 3 ? -1 : names.findIndex((name) => name.startsWith(text.toLowerCase()));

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

const labelDay = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  weekday: 'long',
  month: 'long',
  day: 'numeric',
});

/**
 * Read a time staff typed, e.g. "Tue, Dec 8, 2026, 2:15 PM". The weekday is
 * optional, but a wrong one means there's a typo somewhere, so the whole time
 * is rejected. So are dates that don't exist.
 */
export function parseBookingTime(value: string): BookingTime | null {
  const match = TIME_PATTERN.exec(value.trim());
  if (!match) return null;
  const [, weekday, monthName, dayText, yearText, hourText, minuteText, half] = match;

  const month = nameIndex(MONTHS, monthName) + 1;
  const [year, day, hour12, minute] = [yearText, dayText, hourText, minuteText].map(Number);
  if (!month || hour12 < 1 || hour12 > 12 || minute > 59) return null;

  if (weekday) {
    const actual = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
    if (nameIndex(WEEKDAYS, weekday) !== actual) return null;
  }

  const hour = (hour12 % 12) + (half.toLowerCase() === 'p' ? 12 : 0);
  const at = clinicTime(year, month, day, hour, minute);
  if (at === null) return null;

  const clock = `${hour12}:${minuteText} ${half.toUpperCase()}M`;
  return { value, label: `${labelDay.format(at)} at ${clock}`, at };
}

/** The options patients can choose now: valid, far enough ahead, in order, no repeats. */
export function bookingOptions(options: string[], now: number): BookingOptions {
  const earliest = now + MIN_NOTICE_HOURS * HOUR_MS;
  const byMoment = new Map<number, BookingTime>();
  for (const option of options) {
    const time = parseBookingTime(option);
    if (time && time.at >= earliest && !byMoment.has(time.at)) byMoment.set(time.at, time);
  }
  return {
    times: [...byMoment.values()].sort((a, b) => a.at - b.at),
    contactMe: options.includes(CONTACT_ME),
  };
}

// --- The Kiln form ---------------------------------------------------------

const FIELD_TYPES: Record<string, string[]> = {
  name: ['string'],
  phone: ['phone'],
  email: ['email'],
  first_choice: ['select', 'radio'],
  // Free text, so staff only keep one list of times. We check it against that list.
  backup_choice: ['string'],
};
const REQUIRED_FIELDS = ['name', 'phone', 'email', 'first_choice'];

/**
 * Check the form's public schema and return its time options. Throws if the
 * form isn't set up as we need: Kiln silently drops fields it doesn't know, so
 * a renamed `phone` would save requests nobody could answer.
 */
export function readBookingForm(schema: any): string[] {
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

  const options = fields.find((f) => f.name === 'first_choice').options;
  return Array.isArray(options) ? options.filter((o) => typeof o === 'string') : [];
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

/** Check a request against the current options. Anything but these five fields is ignored. */
export function checkBookingRequest(
  input: unknown,
  { times, contactMe }: BookingOptions
): { request: BookingRequest } | { errors: BookingErrors } {
  const raw = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>;
  const text = (key: string) => (typeof raw[key] === 'string' ? (raw[key] as string).trim() : '');
  // Option values must reach Kiln unchanged.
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
  const contactOnly = contactMe && first === CONTACT_ME;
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
