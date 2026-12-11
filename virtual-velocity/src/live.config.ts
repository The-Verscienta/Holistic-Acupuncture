/**
 * Live content collections, loaded per request (SSR routes only).
 *
 * `posts` is the Kiln blog: /blog/ and /blog/<slug>/ read it with
 * getLiveCollection / getLiveEntry. The prerendered shadow pages under
 * src/pages/search-index/ stay on build-time data (kilnQueries.ts) because
 * they feed Pagefind and the sitemap.
 */

import { defineLiveCollection } from 'astro:content';
import { z } from 'astro/zod';
import { kilnPostsLoader } from './lib/kilnLoader';

// Kiln may send null where the mapper passes a field through; treat it as absent.
const optionalString = z
  .string()
  .nullish()
  .transform((v) => v ?? undefined);

const slugSchema = z.object({ current: z.string().min(1) });

/** Mirrors BlogPost in src/types/content.ts (what kilnQueries.mapPost returns). */
const postSchema = z.object({
  _id: z.string(),
  title: z.string(),
  slug: slugSchema,
  excerpt: z.string(),
  category: z.string(),
  tags: z.array(z.string()).optional(),
  featuredImage: z
    .object({
      url: z.string(),
      alt: z.string(),
      width: z.number().optional(),
      height: z.number().optional(),
    })
    .optional(),
  publishedAt: z.string(),
  updatedAt: optionalString,
  readTime: z.number(),
  featured: z.boolean(),
  author: z
    .object({
      name: z.string(),
      slug: slugSchema.optional(),
      role: optionalString,
    })
    .optional(),
  seo: z
    .object({
      metaTitle: optionalString,
      metaDescription: optionalString,
    })
    .optional(),
  /** Rendered body; present on single-entry loads. */
  contentHtml: z.string().optional(),
});

const posts = defineLiveCollection({
  loader: kilnPostsLoader(),
  schema: postSchema.extend({
    /** Up to three other posts, same category first; single-entry loads only. */
    relatedPosts: z.array(postSchema).optional(),
  }),
});

export const collections = { posts };
