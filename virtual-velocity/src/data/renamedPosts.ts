/**
 * Blog posts whose slug was changed in Kiln: old slug → new slug.
 *
 * src/pages/blog/[slug].astro 301s an old URL to the new one only once the old
 * slug is no longer published and the new one is, so an entry can be added
 * before or after the rename is published in Kiln. Never remove an entry:
 * search engines and old links keep requesting the old URL.
 */
export const RENAMED_POSTS: Record<string, string> = {
  // Typo / WordPress numeric slugs (SEO audit, 2026-12-03)
  'acupuncture-and-alleriges': 'acupuncture-and-allergies',
  'what-is-the-difference-between-acupuncture-and-chirporactic':
    'what-is-the-difference-between-acupuncture-and-chiropractic',
  '2601-2': 'liver-function',
  '2697-2': 'chicken-and-winter-vegetable-soup-recipe',
};
