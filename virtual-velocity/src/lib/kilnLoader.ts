/**
 * Live loader for the `posts` collection (src/live.config.ts): the SSR blog's
 * Kiln fetches, behind getLiveCollection('posts') / getLiveEntry('posts', slug).
 *
 * It wraps kilnLive.ts rather than calling Kiln itself, so the saved-copy
 * fallback still applies: when Kiln is unavailable the newest saved list or
 * post is served, and only when there is none does the loader return a
 * KilnUnavailableError (the page then shows /unavailable). A post that isn't
 * published, or is withheld (401/403/410 on its artifact), comes back as
 * undefined, which Astro turns into LiveEntryNotFoundError.
 */

import type { LiveLoader } from 'astro/loaders';
import { getLiveBlogPost, getLiveBlogPosts, KilnUnavailableError } from './kilnLive';
import type { BlogPost } from '../types/content';

/** A post, plus related posts on single-entry loads (the post page shows them). */
export type PostEntryData = BlogPost & { relatedPosts?: BlogPost[] };

/** Cache tags: every list and post page, and one post (for per-post purges). */
export const POSTS_TAG = 'posts';
export const postTag = (slug: string) => `post:${slug}`;

function lastModified(post: BlogPost): Date | undefined {
  const date = new Date(post.updatedAt || post.publishedAt);
  // An invalid date would fail Astro's cache-hint check and error the page.
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function cacheHint(post: BlogPost) {
  const modified = lastModified(post);
  return {
    tags: [POSTS_TAG, postTag(post.slug.current)],
    ...(modified ? { lastModified: modified } : {}),
  };
}

export function kilnPostsLoader(): LiveLoader<PostEntryData, { id: string }, never, KilnUnavailableError> {
  return {
    name: 'kiln-posts',

    async loadCollection() {
      let posts: BlogPost[];
      try {
        posts = await getLiveBlogPosts();
      } catch (err) {
        if (err instanceof KilnUnavailableError) return { error: err };
        throw err;
      }
      // Entry hints (tags, lastModified) are merged into the collection's by Astro.
      return {
        entries: posts.map((post) => ({ id: post.slug.current, data: post, cacheHint: cacheHint(post) })),
        cacheHint: { tags: [POSTS_TAG] },
      };
    },

    async loadEntry({ filter }) {
      let result: Awaited<ReturnType<typeof getLiveBlogPost>>;
      try {
        result = await getLiveBlogPost(filter.id);
      } catch (err) {
        if (err instanceof KilnUnavailableError) return { error: err };
        throw err;
      }
      if (!result) return undefined;
      const { post, relatedPosts } = result;
      return {
        id: post.slug.current,
        data: { ...post, relatedPosts },
        rendered: { html: post.contentHtml || '' },
        cacheHint: cacheHint(post),
      };
    },
  };
}
