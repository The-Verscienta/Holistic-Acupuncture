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
