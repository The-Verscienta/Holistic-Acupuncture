#!/usr/bin/env node
// Tests for src/lib/booking.ts. Needs Node 22.18+ (it runs TypeScript directly).
// Run from virtual-velocity/: npm run test:booking
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONTACT_ME,
  TIME_GONE,
  bookingOptions,
  checkBookingRequest,
  parseBookingTime,
  readBookingForm,
} from '../src/lib/booking.ts';

const iso = (value) => {
  const time = parseBookingTime(value);
  return time && new Date(time.at).toISOString();
};

test('reads the ways staff might type a time', () => {
  for (const value of [
    'Tue, Dec 8, 2026, 2:15 PM',
    'Tuesday, December 8, 2026 at 2:15 PM',
    'December 8, 2026 2:15 pm',
    'Dec. 8 2026, 2:15p.m.',
    '  Tue Dec 8, 2026, 2:15 PM ',
  ]) {
    assert.equal(iso(value), '2026-12-08T20:15:00.000Z', value);
    assert.equal(parseBookingTime(value).label, 'Tuesday, December 8 at 2:15 PM');
    assert.equal(parseBookingTime(value).value, value, 'value is kept exactly as typed');
  }
});

test('handles noon, midnight and daylight saving time', () => {
  assert.equal(iso('Dec 8, 2026, 12:00 PM'), '2026-12-08T18:00:00.000Z');
  assert.equal(iso('Dec 8, 2026, 12:30 AM'), '2026-12-08T06:30:00.000Z');
  assert.equal(iso('Mar 13, 2027, 9:00 AM'), '2027-03-13T15:00:00.000Z'); // standard
  assert.equal(iso('Mar 15, 2027, 9:00 AM'), '2027-03-15T14:00:00.000Z'); // daylight
  assert.equal(iso('Mar 14, 2027, 2:30 AM'), null); // skipped by the clock change
});

test('rejects typos and dates that do not exist', () => {
  for (const value of [
    '', CONTACT_ME, 'Tuesday afternoon', 'Dec 8, 2:15 PM', '12/8/2026 2:15 PM',
    'Mon, Dec 8, 2026, 2:15 PM', // it's a Tuesday
    'Xyz, Dec 8, 2026, 2:15 PM', 'Foo 8, 2026, 2:15 PM', 'Ju 8, 2026, 2:15 PM',
    'Feb 30, 2027, 2:15 PM', 'Dec 8, 2026, 14:15 PM', 'Dec 8, 2026, 0:15 AM', 'Dec 8, 2026, 2:75 PM',
  ]) {
    assert.equal(parseBookingTime(value), null, value);
  }
});

const NOW = Date.parse('2026-12-01T16:00:00Z'); // Dec 1, 10:00 AM Central
const LATE = 'Thu, Dec 10, 2026, 6:15 PM';
const EARLY = 'Tue, Dec 8, 2026, 2:15 PM';

test('hides past, too-soon, repeated and unreadable times, and sorts the rest', () => {
  const { times, contactMe } = bookingOptions(
    [
      LATE,
      'Nov 30, 2026, 2:15 PM',
      'Dec 2, 2026, 9:59 AM', // a minute under 24 hours
      'Dec 2, 2026, 10:00 AM', // exactly 24 hours
      EARLY,
      'December 8, 2026 2:15 PM', // same moment as EARLY
      'sometime next week',
      CONTACT_ME,
    ],
    NOW
  );
  assert.deepEqual(times.map((t) => t.value), ['Dec 2, 2026, 10:00 AM', EARLY, LATE]);
  assert.equal(contactMe, true);
  assert.equal(bookingOptions([EARLY], NOW).contactMe, false);
});

const schema = (change = (fields) => fields, extra = {}) => ({
  fields: change([
    { name: 'name', type: 'string', required: true },
    { name: 'phone', type: 'phone', required: true },
    { name: 'email', type: 'email', required: true },
    { name: 'first_choice', type: 'select', required: true, options: [EARLY, CONTACT_ME] },
    { name: 'backup_choice', type: 'string', required: false },
  ]),
  challenge: null,
  ...extra,
});

test('accepts the documented form and refuses a misconfigured one', () => {
  assert.deepEqual(readBookingForm(schema()), [EARLY, CONTACT_ME]);

  const without = (name) => (fields) => fields.filter((f) => f.name !== name);
  const patch = (name, values) => (fields) => fields.map((f) => (f.name === name ? { ...f, ...values } : f));

  assert.throws(() => readBookingForm(null), /name is missing/);
  assert.throws(() => readBookingForm(schema(without('phone'))), /phone is missing/);
  assert.throws(() => readBookingForm(schema(patch('phone', { type: 'text' }))), /phone must be type phone/);
  assert.throws(() => readBookingForm(schema(patch('email', { required: false }))), /email must be required/);
  assert.throws(() => readBookingForm(schema(patch('backup_choice', { required: true }))), /must be optional/);
  assert.throws(
    () => readBookingForm(schema((f) => [...f, { name: 'notes', type: 'text', required: false }])),
    /unexpected field notes/
  );
  assert.throws(() => readBookingForm(schema(undefined, { challenge: { required: true } })), /verification/);
});

const options = bookingOptions([EARLY, LATE, CONTACT_ME], NOW);
const valid = {
  name: ' Test Patient ',
  phone: '(414) 555-0100',
  email: 'test@example.com',
  first_choice: EARLY,
  backup_choice: LATE,
};
const errorsFor = (change, opts = options) => checkBookingRequest({ ...valid, ...change }, opts).errors;

test('keeps only the five fields', () => {
  const result = checkBookingRequest({ ...valid, notes: 'private', website: 'x', locale: 'en' }, options);
  assert.deepEqual(result, { request: { ...valid, name: 'Test Patient' } });
});

test('backup time is optional, and dropped for "contact me"', () => {
  assert.equal('backup_choice' in checkBookingRequest({ ...valid, backup_choice: '' }, options).request, false);
  assert.deepEqual(checkBookingRequest({ ...valid, first_choice: CONTACT_ME }, options).request, {
    name: 'Test Patient',
    phone: valid.phone,
    email: valid.email,
    first_choice: CONTACT_ME,
  });
});

test('reports what needs fixing', () => {
  assert.deepEqual(Object.keys(checkBookingRequest(null, options).errors), [
    'name', 'phone', 'email', 'first_choice',
  ]);
  for (const name of ['   ', 'x'.repeat(101), 'A\nB', { a: 1 }]) assert.ok(errorsFor({ name }).name);
  for (const phone of ['555-0100', 'call me', '1'.repeat(16), '414-555-0100 x2']) {
    assert.ok(errorsFor({ phone }).phone, phone);
  }
  for (const email of ['nope', 'a@b', 'a@b.com,c@d.com', 'a b@c.com', `${'a'.repeat(250)}@b.co`]) {
    assert.ok(errorsFor({ email }).email, email);
  }
  assert.equal(errorsFor({ first_choice: 'Dec 9, 2026, 1:00 PM' }).first_choice, TIME_GONE);
  assert.equal(errorsFor({ backup_choice: 'Dec 9, 2026, 1:00 PM' }).backup_choice, TIME_GONE);
  assert.ok(errorsFor({ backup_choice: EARLY }).backup_choice);
  assert.ok(errorsFor({ backup_choice: CONTACT_ME }).backup_choice);
  assert.equal(errorsFor({ first_choice: CONTACT_ME }, { ...options, contactMe: false }).first_choice, TIME_GONE);
});
