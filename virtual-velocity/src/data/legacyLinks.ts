/**
 * Old WordPress paths still linked from CMS post bodies: path → final URL.
 *
 * safeLink() (src/lib/sanitize.ts) swaps these in when it renders post
 * content, so readers and crawlers skip the redirect (or, before the 301s in
 * scripts/generate-condition-redirects.js, a 404). Keys are page paths with
 * the trailing slash. From the site crawl of 2026-12-07; fixing the link in
 * Kiln makes an entry unused but harmless.
 */
const TO_BLOG = [
  // Linked through a 301
  '4-things-seniors-should-know-about-acupuncture',
  'acupuncture-for-digestive-disorders',
  'chinese-herbs-and-you',
  'diet-and-your-immune-function',
  'embracing-autumn-how-acupuncture-can-support-your-seasonal-transition',
  'fast-and-easy-chai-tea-recipe',
  'first-time-acupuncture-in-milwaukee-wisconsin-heres-what-to-expect',
  'fluid-metabolism-in-chinese-medicine',
  'healing-reactions-what-are-they',
  'how-does-your-immune-system-work',
  'soup-or-salad',
  'tea-key-maintaining-immune-strength-winter',
  'the-five-branches-of-oriental-medicine',
  'what-is-a-tdp-lamp-and-how-does-it-work',
  'what-is-acupuncture-and-how-does-it-work',
  'what-you-didnt-know-about-acupuncture-faqs-answered',
  'yoga-for-your-mind-body-and-soul',
  // Were 404s
  'cleansing',
  'intro-concept-yin-yang-life-medicine',
  'one-skillet-mexican-quinoa',
  'stayed-hydrated-summer',
  'the-usefulness-of-five-element-theory',
  'the-wonders-sleep-can-do-for-immunity',
  'what-is-a-disease-process',
];

export const LEGACY_LINKS: Record<string, string> = {
  '/about-us/': '/about/',
  '/contact-us/': '/contact/',
  '/contact-us-2/': '/contact/',
  '/29-acupuncture-special/': '/services/',
  '/2697-2/': '/blog/chicken-and-winter-vegetable-soup-recipe/',
  '/buyer-beware-tips-for-choosing-an-acupuncturist/': '/blog/top-5-tips-to-help-you-choose-the-best-acupuncturist/',
  ...Object.fromEntries(TO_BLOG.map((slug) => [`/${slug}/`, `/blog/${slug}/`])),
};
