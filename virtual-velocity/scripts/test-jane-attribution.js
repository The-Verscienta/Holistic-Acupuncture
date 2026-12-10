#!/usr/bin/env node
// Tests for src/lib/janeAttribution.ts. Needs Node 22.18+ (runs TypeScript directly).
// Run from virtual-velocity/: npm run test:jane
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ATTRIBUTION_STORAGE_KEY,
  JANE_HOST,
  analyticsConsentFromCookie,
  attributionFromSearch,
  decorateJaneHref,
  installJaneBookingTracking,
  janeHostFromUrl,
  mergeAttribution,
  parseStoredAttribution,
} from '../src/lib/janeAttribution.ts';

const JANE = 'https://ahha.janeapp.com/#/staff_member/1/treatment/2';

test('reads the analytics consent cookie the same way the banner writes it', () => {
  assert.equal(analyticsConsentFromCookie(''), null);
  assert.equal(analyticsConsentFromCookie('analytics_consent=accepted'), 'accepted');
  assert.equal(analyticsConsentFromCookie('theme=light; analytics_consent=declined'), 'declined');
  assert.equal(analyticsConsentFromCookie('analytics_consent=later'), null);
});

test('reads the Jane host from the configured booking URL', () => {
  assert.equal(janeHostFromUrl('https://ahha.janeapp.com'), JANE_HOST);
  assert.equal(janeHostFromUrl('https://AHHA.janeapp.com/locations'), JANE_HOST);
  assert.equal(janeHostFromUrl('not a url'), JANE_HOST);
});

test('keeps utm params and click ids, and drops everything else', () => {
  assert.deepEqual(
    attributionFromSearch('?utm_source=facebook&UTM_Medium=paid&utm_campaign=spring&fbclid=IwAR&FBCLID=second&gclid=Cj0&page=2&q=acupuncture'),
    {
      utm_source: 'facebook',
      utm_medium: 'paid',
      utm_campaign: 'spring',
      fbclid: 'second',
      gclid: 'Cj0',
    }
  );
  assert.deepEqual(attributionFromSearch(''), {});
  assert.deepEqual(attributionFromSearch('?utm_source='), {});
  assert.deepEqual(attributionFromSearch(`?utm_source=${'x'.repeat(1025)}`), {});
});

test('ignores corrupt or tampered session storage', () => {
  assert.deepEqual(parseStoredAttribution(null), {});
  assert.deepEqual(parseStoredAttribution('not json'), {});
  assert.deepEqual(parseStoredAttribution('[]'), {});
  assert.deepEqual(parseStoredAttribution('{"utm_source":"facebook","page":"1","utm_medium":""}'), {
    utm_source: 'facebook',
  });
});

test('a later landing replaces only the keys it carries', () => {
  assert.deepEqual(
    mergeAttribution({ utm_source: 'google', utm_campaign: 'old' }, { utm_source: 'facebook' }),
    { utm_source: 'facebook', utm_campaign: 'old' }
  );
});

test('appends attribution before the hash and will not overwrite a param the link already has', () => {
  const href = decorateJaneHref(JANE, {
    utm_source: 'facebook',
    utm_medium: 'paid',
    fbclid: 'IwAR',
    gclid: 'Cj0',
  });
  const url = new URL(href);
  assert.equal(url.origin, 'https://ahha.janeapp.com');
  assert.equal(url.hash, '#/staff_member/1/treatment/2');
  assert.equal(url.searchParams.get('utm_source'), 'facebook');
  assert.equal(url.searchParams.get('utm_medium'), 'paid');
  assert.equal(url.searchParams.get('fbclid'), 'IwAR');
  assert.equal(url.searchParams.get('gclid'), 'Cj0');

  const existing = 'https://ahha.janeapp.com/?UTM_source=newsletter#/staff_member/1/treatment/2';
  const kept = new URL(decorateJaneHref(existing, { utm_source: 'facebook', utm_medium: 'paid' }));
  assert.equal(kept.searchParams.get('UTM_source'), 'newsletter');
  assert.equal(kept.searchParams.get('utm_medium'), 'paid');
  assert.equal(kept.hash, '#/staff_member/1/treatment/2');

  assert.equal(decorateJaneHref('https://holisticacupuncture.net/book/', { utm_source: 'facebook' }), null);
  assert.equal(decorateJaneHref('https://ahha.janeapp.com.evil.example/', { utm_source: 'facebook' }), null);
  assert.equal(decorateJaneHref('https://notjane.example/?next=https://ahha.janeapp.com', { utm_source: 'facebook' }), null);
  assert.equal(decorateJaneHref(JANE, {}), JANE);
});

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    getItem(key) {
      return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null;
    },
    setItem(key, value) {
      data[key] = String(value);
    },
    removeItem(key) {
      delete data[key];
    },
  };
}

function anchor(href) {
  const link = { tagName: 'A', href, parentElement: null };
  const child = { tagName: 'SPAN', parentElement: link };
  return { link, child };
}

function mount({ search = '', storage = memoryStorage(), fbq, zarazTrack, consent = () => 'accepted' } = {}) {
  const listeners = [];
  const calls = [];
  const doc = {
    addEventListener(type, fn, capture) {
      listeners.push({ type, fn, capture: Boolean(capture) });
    },
  };
  installJaneBookingTracking({
    document: doc,
    location: { search },
    sessionStorage: storage,
    fbq: fbq || (() => (command, name, params) => calls.push({ command, name, params })),
    zarazTrack: zarazTrack || (() => undefined),
    consent,
  });
  return {
    listeners,
    calls,
    storage,
    dispatch(type, target, button) {
      let prevented = false;
      const event = {
        type,
        target,
        preventDefault() {
          prevented = true;
        },
      };
      if (button !== undefined) event.button = button;
      for (const listener of listeners) {
        if (listener.type === type) listener.fn(event);
      }
      return prevented;
    },
  };
}

test('a delegated click tracks once and decorates the Jane link, including clicks on a child', () => {
  const { link, child } = anchor(JANE);
  const page = mount({
    search: '?utm_source=facebook&utm_medium=paid&fbclid=IwAR&gclid=Cj0&page=2',
  });

  for (const type of ['mousedown', 'click', 'auxclick']) {
    assert.ok(page.listeners.some((listener) => listener.type === type && listener.capture));
  }

  const prevented = page.dispatch('click', child, 0);
  assert.equal(prevented, false);
  const url = new URL(link.href);
  assert.equal(url.searchParams.get('utm_source'), 'facebook');
  assert.equal(url.searchParams.get('utm_medium'), 'paid');
  assert.equal(url.searchParams.get('fbclid'), 'IwAR');
  assert.equal(url.searchParams.get('gclid'), 'Cj0');
  assert.equal(url.searchParams.get('page'), null);
  assert.equal(url.hash, '#/staff_member/1/treatment/2');
  assert.deepEqual(page.calls, [
    {
      command: 'track',
      name: 'InitiateCheckout',
      params: { content_name: 'Jane booking click', value: 39, currency: 'USD' },
    },
  ]);

  page.dispatch('click', link, 0);
  assert.equal(page.calls.length, 2);
  assert.equal(new URL(link.href).searchParams.getAll('utm_source').length, 1);
});

test('does nothing for in-site Book links, and does nothing when fbq is missing', () => {
  const { link, child } = anchor('https://holisticacupuncture.net/book/');
  const page = mount({ search: '?utm_source=facebook' });
  page.dispatch('click', child, 0);
  assert.equal(link.href, 'https://holisticacupuncture.net/book/');
  assert.equal(page.calls.length, 0);

  const jane = anchor(JANE);
  const quiet = mount({
    search: '?utm_source=facebook',
    fbq: () => undefined,
  });
  assert.equal(quiet.dispatch('click', jane.child, 0), false);
  assert.equal(new URL(jane.link.href).searchParams.get('utm_source'), 'facebook');
  assert.equal(quiet.calls.length, 0);
});

test('a pixel exception falls through to Zaraz and does not escape the click handler', () => {
  const zarazCalls = [];
  const { link, child } = anchor(JANE);
  const page = mount({
    search: '?utm_source=facebook',
    fbq: () => () => {
      throw new Error('pixel down');
    },
    zarazTrack: () => (name) => zarazCalls.push(name),
  });
  assert.doesNotThrow(() => page.dispatch('click', child, 0));
  assert.deepEqual(zarazCalls, ['InitiateCheckout']);
  assert.equal(new URL(link.href).searchParams.get('utm_source'), 'facebook');
});

test('uses zaraz.track when fbq is not defined, and does not call both', () => {
  const zarazCalls = [];
  const { child } = anchor(JANE);
  const viaZaraz = mount({
    fbq: () => undefined,
    zarazTrack: () => (name, params) => zarazCalls.push({ name, params }),
  });
  viaZaraz.dispatch('click', child, 0);
  assert.equal(viaZaraz.calls.length, 0);
  assert.deepEqual(zarazCalls, [
    {
      name: 'InitiateCheckout',
      params: { content_name: 'Jane booking click', value: 39, currency: 'USD' },
    },
  ]);

  const both = [];
  const viaPixel = mount({
    zarazTrack: () => (name) => both.push(name),
  });
  viaPixel.dispatch('click', child, 0);
  assert.equal(viaPixel.calls.length, 1);
  assert.deepEqual(both, []);
});

test('appends attribution only after analytics consent, and a decline deletes it', () => {
  const storage = memoryStorage();
  const { link, child } = anchor(JANE);
  const pending = mount({
    search: '?utm_source=facebook&fbclid=IwAR',
    storage,
    consent: () => null,
    fbq: () => undefined,
  });
  assert.equal(JSON.parse(storage.data[ATTRIBUTION_STORAGE_KEY]).fbclid, 'IwAR');
  pending.dispatch('click', child, 0);
  assert.equal(link.href, JANE);

  const accepted = mount({
    search: '',
    storage,
    consent: () => 'accepted',
    fbq: () => undefined,
  });
  accepted.dispatch('click', child, 0);
  assert.equal(new URL(link.href).searchParams.get('utm_source'), 'facebook');
  assert.equal(new URL(link.href).searchParams.get('fbclid'), 'IwAR');

  let choice = 'accepted';
  const switching = mount({
    search: '?gclid=Cj0',
    storage,
    consent: () => choice,
    fbq: () => undefined,
  });
  choice = 'declined';
  switching.dispatch('click', { tagName: 'BUTTON', parentElement: null }, 0);
  assert.equal(storage.data[ATTRIBUTION_STORAGE_KEY], undefined);

  const declined = mount({
    search: '?utm_source=facebook&gclid=Cj0',
    storage,
    consent: () => 'declined',
  });
  assert.equal(storage.data[ATTRIBUTION_STORAGE_KEY], undefined);
  const fresh = anchor(JANE);
  declined.dispatch('click', fresh.child, 0);
  assert.equal(fresh.link.href, JANE);
  assert.equal(declined.calls.length, 1);
});

test('middle-click tracks, right-click only decorates, mousedown does not track', () => {
  const { link, child } = anchor(JANE);
  const page = mount({ search: '?utm_source=facebook' });

  page.dispatch('mousedown', child, 0);
  assert.equal(new URL(link.href).searchParams.get('utm_source'), 'facebook');
  assert.equal(page.calls.length, 0);

  page.dispatch('auxclick', child, 1);
  assert.equal(page.calls.length, 1);

  page.dispatch('auxclick', child, 2);
  assert.equal(page.calls.length, 1);

  page.dispatch('click', { tagName: 'BUTTON', parentElement: null }, 0);
  assert.equal(page.calls.length, 1);
});

test('attribution stored on the landing page is appended on a later page', () => {
  const storage = memoryStorage();
  mount({ search: '?utm_source=facebook&utm_campaign=spring&fbclid=IwAR', storage });
  assert.deepEqual(JSON.parse(storage.data[ATTRIBUTION_STORAGE_KEY]), {
    utm_source: 'facebook',
    utm_campaign: 'spring',
    fbclid: 'IwAR',
  });

  const { link, child } = anchor(JANE);
  const later = mount({ search: '', storage });
  later.dispatch('click', child, 0);
  const url = new URL(link.href);
  assert.equal(url.searchParams.get('utm_source'), 'facebook');
  assert.equal(url.searchParams.get('utm_campaign'), 'spring');
  assert.equal(url.searchParams.get('fbclid'), 'IwAR');
});

test('a new landing keeps stored keys it does not replace', () => {
  const storage = memoryStorage({
    [ATTRIBUTION_STORAGE_KEY]: JSON.stringify({ utm_source: 'google', utm_campaign: 'old', fbclid: 'first' }),
  });
  mount({ search: '?utm_source=facebook', storage });
  assert.deepEqual(JSON.parse(storage.data[ATTRIBUTION_STORAGE_KEY]), {
    utm_source: 'facebook',
    utm_campaign: 'old',
    fbclid: 'first',
  });
});

test('storage failures still allow the pixel event', () => {
  const { child } = anchor(JANE);
  const page = mount({
    search: '?utm_source=facebook',
    storage: {
      getItem() {
        throw new Error('blocked');
      },
      setItem() {
        throw new Error('blocked');
      },
      removeItem() {
        throw new Error('blocked');
      },
    },
  });
  assert.doesNotThrow(() => page.dispatch('click', child, 0));
  assert.equal(page.calls.length, 1);
});
