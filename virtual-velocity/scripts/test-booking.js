#!/usr/bin/env node
// Tests for src/lib/booking.ts. Needs Node 22.18+ (it runs TypeScript directly).
// Run from virtual-velocity/: npm run test:booking
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONTACT_ME,
  TIME_GONE,
  bookingTimes,
  checkBookingForm,
  checkBookingRequest,
  parseBookingTime,
  preferredTimeError,
  preferredTimeInput,
} from '../src/lib/booking.ts';

const iso = (date, time) => {
  const parsed = parseBookingTime(date, time);
  return parsed && new Date(parsed.at).toISOString();
};

test("reads Kiln's date and time as the clinic's clock", () => {
  assert.deepEqual(parseBookingTime('2026-12-08', '14:15'), {
    value: 'Tue, Dec 8, 2026, 2:15 PM',
    day: 'Tuesday, December 8',
    clock: '2:15 PM',
    at: Date.parse('2026-12-08T20:15:00Z'),
  });
  assert.equal(parseBookingTime('2026-12-08', '00:30').clock, '12:30 AM');
  assert.equal(parseBookingTime('2026-12-08', '12:00').clock, '12:00 PM');
  // Late enough to be the next day in UTC
  assert.equal(parseBookingTime('2026-12-31', '19:00').value, 'Thu, Dec 31, 2026, 7:00 PM');
});

test('handles daylight saving time', () => {
  assert.equal(iso('2027-03-13', '09:00'), '2027-03-13T15:00:00.000Z'); // standard
  assert.equal(iso('2027-03-15', '09:00'), '2027-03-15T14:00:00.000Z'); // daylight
  assert.equal(iso('2027-03-14', '02:30'), null); // skipped by the clock change
  assert.equal(iso('2027-11-07', '01:30'), '2027-11-07T06:30:00.000Z'); // happens twice: the first
});

test('rejects anything that is not a real date and time', () => {
  for (const [date, time] of [
    [undefined, '14:15'], ['2026-12-08', undefined], [null, null], [20261208, 1415], ['', ''],
    ['2027-02-30', '14:15'], ['2026-13-01', '14:15'], ['12/08/2026', '14:15'],
    ['2026-12-08T14:15:00Z', '14:15'], ['2026-12-08', '24:00'], ['2026-12-08', '14:60'],
    ['2026-12-08', '2:15 PM'], ['2026-12-08', '9:15'], ['2026-12-08\n', '14:15'], [['2026-12-08'], '14:15'],
  ]) {
    assert.equal(parseBookingTime(date, time), null, `${date} ${time}`);
  }
});

const NOW = Date.parse('2026-12-01T16:00:00Z'); // Dec 1, 10:00 AM Central
const entry = (visit_date, start_time) => ({ attributes: { custom_fields: { visit_date, start_time } } });
const EARLY = 'Tue, Dec 8, 2026, 2:15 PM';
const LATE = 'Thu, Dec 10, 2026, 6:15 PM';

test('hides past, too-soon, repeated and unreadable times, and sorts the rest', () => {
  const times = bookingTimes(
    [
      entry('2026-12-10', '18:15'),
      entry('2020-01-07', '14:15'),
      entry('2026-12-02', '09:59'), // a minute under 24 hours
      entry('2026-12-02', '10:00'), // exactly 24 hours
      entry('2026-12-08', '14:15'),
      entry('2026-12-08', '14:15'),
      entry('2026-12-09', ''),
      { attributes: { custom_fields: null } },
      { attributes: {} },
      {},
    ],
    NOW
  );
  assert.deepEqual(times.map((t) => t.value), ['Wed, Dec 2, 2026, 10:00 AM', EARLY, LATE]);
  assert.deepEqual(bookingTimes([], NOW), []);
});

const schema = (change = (fields) => fields, extra = {}) => ({
  fields: change([
    { name: 'name', type: 'string', required: true },
    { name: 'phone', type: 'phone', required: true },
    { name: 'email', type: 'email', required: true },
    { name: 'first_choice', type: 'string', required: true },
    { name: 'backup_choice', type: 'string', required: false },
  ]),
  challenge: null,
  ...extra,
});

test('accepts the documented form and refuses a misconfigured one', () => {
  assert.doesNotThrow(() => checkBookingForm(schema()));

  const without = (name) => (fields) => fields.filter((f) => f.name !== name);
  const patch = (name, values) => (fields) => fields.map((f) => (f.name === name ? { ...f, ...values } : f));

  assert.throws(() => checkBookingForm(null), /name is missing/);
  assert.throws(() => checkBookingForm(schema(without('phone'))), /phone is missing/);
  assert.throws(() => checkBookingForm(schema(patch('phone', { type: 'text' }))), /phone must be type phone/);
  assert.throws(() => checkBookingForm(schema(patch('email', { required: false }))), /email must be required/);
  assert.throws(
    () => checkBookingForm(schema(patch('first_choice', { type: 'select' }))),
    /first_choice must be type string/
  );
  assert.throws(() => checkBookingForm(schema(patch('backup_choice', { required: true }))), /must be optional/);
  assert.throws(
    () => checkBookingForm(schema((f) => [...f, { name: 'notes', type: 'text', required: false }])),
    /unexpected field notes/
  );
  assert.throws(() => checkBookingForm(schema(undefined, { challenge: { required: true } })), /verification/);
});

const times = bookingTimes([entry('2026-12-08', '14:15'), entry('2026-12-10', '18:15')], NOW);
const valid = {
  name: ' Test Patient ',
  phone: '(414) 555-0100',
  email: 'test@example.com',
  first_choice: EARLY,
  backup_choice: LATE,
};
const errorsFor = (change, list = times) => checkBookingRequest({ ...valid, ...change }, list).errors;

test('keeps only the five fields', () => {
  const result = checkBookingRequest({ ...valid, notes: 'private', website: 'x', locale: 'en' }, times);
  assert.deepEqual(result, { request: { ...valid, name: 'Test Patient' } });
});

test('backup time is optional, and dropped for "contact me"', () => {
  assert.equal('backup_choice' in checkBookingRequest({ ...valid, backup_choice: '' }, times).request, false);
  assert.deepEqual(checkBookingRequest({ ...valid, first_choice: CONTACT_ME }, times).request, {
    name: 'Test Patient',
    phone: valid.phone,
    email: valid.email,
    first_choice: CONTACT_ME,
  });
});

test('reports what needs fixing', () => {
  assert.deepEqual(Object.keys(checkBookingRequest(null, times).errors), [
    'name', 'phone', 'email', 'first_choice',
  ]);
  for (const name of ['   ', 'x'.repeat(101), 'A\nB', { a: 1 }]) assert.ok(errorsFor({ name }).name);
  for (const phone of ['555-0100', 'call me', '1'.repeat(16), '414-555-0100 x2']) {
    assert.ok(errorsFor({ phone }).phone, phone);
  }
  for (const email of ['nope', 'a@b', 'a@b.com,c@d.com', 'a b@c.com', `${'a'.repeat(250)}@b.co`]) {
    assert.ok(errorsFor({ email }).email, email);
  }
  assert.equal(errorsFor({ first_choice: 'Wed, Dec 9, 2026, 1:00 PM' }).first_choice, TIME_GONE);
  assert.equal(errorsFor({ backup_choice: 'Wed, Dec 9, 2026, 1:00 PM' }).backup_choice, TIME_GONE);
  assert.ok(errorsFor({ backup_choice: EARLY }).backup_choice);
  assert.ok(errorsFor({ backup_choice: CONTACT_ME }).backup_choice);
  assert.equal(errorsFor({ first_choice: `${EARLY} ` }).first_choice, TIME_GONE); // must match exactly
  assert.equal(errorsFor({}, []).first_choice, TIME_GONE);
});

// --- Preferred time ("None of these work") ----------------------------------

const PREFERRED = {
  name: 'preferred_time',
  type: 'datetime',
  required: false,
  label: 'Is there a time that would work for you?',
  help_text: 'We are open Monday to Thursday.',
  condition: null,
  limits: { no_past: true, earliest_time: '09:00', latest_time: '17:45', slot_minutes: 15, time_zone: 'America/Chicago' },
};
const withPreferred = (change = {}) => schema((fields) => [...fields, { ...PREFERRED, ...change }]);

test('the preferred-time field is optional, but must be set up right if it is there', () => {
  assert.equal(checkBookingForm(schema()), null);
  assert.deepEqual(checkBookingForm(withPreferred()), {
    label: PREFERRED.label,
    help: PREFERRED.help_text,
    limits: PREFERRED.limits,
  });
  assert.deepEqual(checkBookingForm(withPreferred({ label: ' ', help_text: null, limits: null })), {
    label: 'Is there a time that would work for you?',
    help: '',
    limits: {},
  });
  assert.throws(() => checkBookingForm(withPreferred({ type: 'date' })), /preferred_time must be type datetime/);
  assert.throws(() => checkBookingForm(withPreferred({ required: true })), /preferred_time must be optional/);
  assert.throws(
    () => checkBookingForm(withPreferred({ condition: { action: 'show', rule: {} } })),
    /must have no condition/
  );
});

const LIMITS = PREFERRED.limits;
const wantedError = (value, limits = LIMITS) => preferredTimeError(value, limits, NOW);

test('a preferred time must be real, 24 hours away and within the limits', () => {
  assert.equal(wantedError('2026-12-09T15:30'), null);
  assert.equal(wantedError('2026-12-02T10:00'), null); // exactly 24 hours
  assert.equal(wantedError('2026-12-09T15:31', {}), null); // no limits
  assert.match(wantedError('2026-12-02T09:45'), /at least 24 hours/);
  assert.match(wantedError('2026-11-30T15:30'), /at least 24 hours/);
  for (const value of ['', '2026-12-09', '2026-12-09 15:30', '2026-12-09T15:30Z', '2026-12-09T15:30:00',
    '2026-02-30T10:00', '2026-12-09T24:00', '2027-03-14T02:30']) {
    assert.match(wantedError(value), /real date and time/, value);
  }
  assert.match(wantedError('2026-12-09T08:45'), /from 9:00 AM to 5:45 PM/);
  assert.match(wantedError('2026-12-09T18:00'), /from 9:00 AM to 5:45 PM/);
  assert.equal(wantedError('2026-12-09T17:45'), null); // the latest start is allowed
  assert.match(wantedError('2026-12-09T15:40'), /15-minute steps, starting from 9:00 AM/);
  assert.match(wantedError('2026-12-09T15:40', { slot_minutes: 30 }), /30-minute steps, starting from 12:00 AM/);
  assert.match(wantedError('2026-12-09T15:30', { earliest_date: '2026-12-10' }), /Thursday, December 10 or later/);
  assert.match(wantedError('2026-12-09T15:30', { latest_date: '2026-12-08' }), /Tuesday, December 8 or earlier/);
  assert.match(wantedError('2026-12-09T08:00', { earliest_time: '09:00' }), /9:00 AM or later/);
  assert.match(wantedError('2026-12-09T20:00', { latest_time: '19:00' }), /7:00 PM or earlier/);
});

test("the picker's min and step keep to Kiln's slots", () => {
  assert.deepEqual(preferredTimeInput(LIMITS, NOW), { min: '2026-12-02T09:00', step: 900 });
  // Dec 1, 11:30 PM Central: 24 hours later is Dec 2 (not Dec 3, as UTC would say).
  // The picker starts at that day's first slot; the server refuses anything sooner.
  assert.equal(preferredTimeInput({}, Date.parse('2026-12-02T05:30:00Z')).min, '2026-12-02T00:00');
  assert.equal(preferredTimeInput({}, Date.parse('2026-12-02T06:30:00Z')).min, '2026-12-03T00:00');
  assert.deepEqual(
    preferredTimeInput({ earliest_date: '2027-01-04', latest_date: '2027-01-31', latest_time: '18:00' }, NOW),
    { min: '2027-01-04T00:00', max: '2027-01-31T18:00', step: 60 }
  );
  assert.equal(preferredTimeInput({ earliest_date: '2026-11-01' }, NOW).min, '2026-12-02T00:00');
});

test('the preferred time is only sent with "None of these work", if the form asks for it', () => {
  const asked = checkBookingForm(withPreferred());
  const contact = { ...valid, first_choice: CONTACT_ME, preferred_time: '2026-12-09T15:30' };
  assert.equal(checkBookingRequest(contact, times, asked, NOW).request.preferred_time, '2026-12-09T15:30');
  assert.equal('preferred_time' in checkBookingRequest(contact, times, null, NOW).request, false);
  assert.equal('preferred_time' in checkBookingRequest({ ...contact, first_choice: EARLY }, times, asked, NOW).request, false);
  assert.equal('preferred_time' in checkBookingRequest({ ...contact, preferred_time: '  ' }, times, asked, NOW).request, false);
  assert.match(
    checkBookingRequest({ ...contact, preferred_time: '2026-12-09T15:40' }, times, asked, NOW).errors.preferred_time,
    /15-minute steps/
  );
});
