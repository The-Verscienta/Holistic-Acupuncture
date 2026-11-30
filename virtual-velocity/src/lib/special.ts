/**
 * New patient special: the single source of truth for its price and tagline.
 *
 * Most pages are prerendered, so a price picked at build time would go stale
 * when the month changes. Render offer text with <SpecialValue />, which also
 * re-checks the date in the visitor's browser. Don't put the price anywhere
 * that can't update itself (e.g. a meta description).
 *
 * This module runs on the server AND in the browser: keep it dependency-free.
 */

const REGULAR_PRICE = 350;

interface Offer {
  price: number;
  tagline?: string;
}

// Runs in any month without an entry in MONTHLY_OFFERS.
const DEFAULT_OFFER: Offer = { price: 59 };
const DEFAULT_HEADLINE = 'Ready to Experience the Benefits of Acupuncture?';

// Limited-time offers by month (YYYY-MM, clinic time).
const MONTHLY_OFFERS: Record<string, Offer> = {
  '2026-12': { price: 39, tagline: 'Give the Gift of Health Today' },
  '2027-01': { price: 39, tagline: 'Start the Year Off Right with Increased Vitality' },
};

/** The offer running at `now`, by the clinic's (Milwaukee) calendar. */
export function getSpecial(now: Date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Chicago',
    year: 'numeric',
    month: 'numeric',
  }).formatToParts(now);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const year = part('year');
  const month = part('month'); // 1-12

  const offer = MONTHLY_OFFERS[`${year}-${String(month).padStart(2, '0')}`] ?? DEFAULT_OFFER;

  // Offers end at midnight Central when the next month begins. The first of
  // the month falls in daylight time (UTC-5) from April through November 1.
  const nextMonth = (month % 12) + 1;
  const utcOffsetHours = nextMonth >= 4 && nextMonth <= 11 ? 5 : 6;
  const endsAt = Date.UTC(year, month, 1, utcOffsetHours);

  const expiryShort = new Date(Date.UTC(year, month, 0)).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    month: 'long',
    day: 'numeric',
  });

  return {
    price: offer.price,
    regularPrice: REGULAR_PRICE,
    savings: REGULAR_PRICE - offer.price,
    /** Seasonal tagline; empty when the standard offer is running. */
    tagline: offer.tagline ?? '',
    /** Seasonal tagline, or the standard heading. */
    headline: offer.tagline ?? DEFAULT_HEADLINE,
    expiry: `${expiryShort}, ${year}`,
    expiryShort,
    /** Epoch ms when the offer ends. */
    endsAt,
  };
}

export type SpecialField = keyof ReturnType<typeof getSpecial>;
