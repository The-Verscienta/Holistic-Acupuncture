/**
 * Kiln content for SSR routes (blog, /api/search). Always asks Kiln first. If
 * Kiln is down (5xx, network failure or timeout, never a 4xx), it uses the
 * newest saved copy, from:
 *
 *  - this isolate's memory (lists only);
 *  - Cloudflare's Cache API, written after every successful fetch. Covers
 *    changes since the last build, but it is per data centre and can be evicted;
 *  - the build-time snapshot (src/pages/kiln-snapshot/), a static asset that
 *    always exists, so a new isolate with empty caches still has every post.
 *
 * "Not published" is saved too, as null. Newest wins, so a post we have seen
 * removed isn't brought back by an older copy.
 */

import { env, waitUntil } from 'cloudflare:workers';
import { KilnStatusError, KilnUnavailableError } from './kiln';
import {
  loadBlogPostBody,
  loadBlogPosts,
  loadConditions,
  pickRelatedPosts,
  type BlogPostBody,
} from './kilnQueries';
import { SITE_URL } from './config';
import type { BlogPost, Condition } from '../types/content';

export { KilnUnavailableError };

/** Seconds a client should wait before retrying when there is nothing saved. */
export const RETRY_AFTER_SECONDS = '60';

/** A Kiln answer. `at` is when it was requested, so it is never newer than its content. */
export interface Saved<T> {
  at: number;
  data: T;
}

// --- Saved copies ----------------------------------------------------------

// Change the version if the shape of saved data changes: the old deployment
// can still write entries while the new one is being built.
const CACHE_NAME = 'kiln-last-good-v1';
const CACHE_SECONDS = 30 * 24 * 60 * 60;

const savedUrl = (key: string) => `${SITE_URL}/kiln-snapshot/${key}.json`;

async function writeSaved(key: string, saved: Saved<unknown>): Promise<void> {
  try {
    const cache = await caches.open(CACHE_NAME);
    await cache.put(
      savedUrl(key),
      new Response(JSON.stringify(saved), {
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': `public, max-age=${CACHE_SECONDS}`,
        },
      })
    );
  } catch (err) {
    console.warn(`Could not save Kiln content for ${key}: ${err}`);
  }
}

async function readSaved<T>(key: string, inMemory?: Saved<T>): Promise<Saved<T> | undefined> {
  const read = async (find: () => Promise<Response | undefined>): Promise<Saved<T> | undefined> => {
    try {
      const res = await find();
      return res?.ok ? ((await res.json()) as Saved<T>) : undefined;
    } catch (err) {
      console.warn(`Could not read saved Kiln content for ${key}: ${err}`);
      return undefined;
    }
  };
  const copies = await Promise.all([
    inMemory,
    read(async () => (await caches.open(CACHE_NAME)).match(savedUrl(key))),
    read(() => env.ASSETS.fetch(savedUrl(key))),
  ]);
  return copies.reduce((best, copy) => (copy && (!best || copy.at > best.at) ? copy : best), undefined);
}

async function liveOrSaved<T>(
  key: string,
  load: () => Promise<T>,
  inMemory?: Saved<T>
): Promise<Saved<T> & { live: boolean }> {
  const at = Date.now();
  try {
    const fresh = { at, data: await load() };
    waitUntil(writeSaved(key, fresh));
    return { ...fresh, live: true };
  } catch (err) {
    if (!(err instanceof KilnUnavailableError)) throw err;
    const saved = await readSaved(key, inMemory);
    if (!saved) throw err;
    console.warn(`${err.message}; serving content saved ${new Date(saved.at).toISOString()}`);
    return { ...saved, live: false };
  }
}

// --- Lists -----------------------------------------------------------------

const LIST_TTL_MS = 5 * 60 * 1000;
// Lets a post page find a post published after its isolate fetched the list,
// while bounding refetches when bots probe nonexistent slugs.
const MIN_REFRESH_MS = 30 * 1000;
// While Kiln is down, how long to keep using a saved list before asking again.
const DOWN_RECHECK_MS = 10 * 1000;

// Holds results, not promises: on Workers a promise is tied to the request
// that started it, and others waiting on it hang if that request is cancelled.
const lists = new Map<string, Saved<any> & { live: boolean; checkedAt: number }>();

async function liveList<T>(
  key: string,
  load: () => Promise<T>,
  maxAge = LIST_TTL_MS
): Promise<Saved<T>> {
  const hit = lists.get(key);
  if (hit && Date.now() - hit.checkedAt < (hit.live ? maxAge : DOWN_RECHECK_MS)) return hit;
  const result = { ...(await liveOrSaved<T>(key, load, hit)), checkedAt: Date.now() };
  // Keep a newer list if another request stored one while this one waited.
  const current = lists.get(key);
  if (current && current.at > result.at) return current;
  lists.set(key, result);
  return result;
}

/**
 * Make this isolate's lists stale so the next read asks Kiln (called on a Kiln
 * publish webhook). Entries are kept, not deleted: if Kiln is down on that
 * read, they are still the fallback copy.
 */
export function expireLiveLists(): void {
  for (const entry of lists.values()) entry.checkedAt = 0;
}

const livePosts = (maxAge?: number) =>
  liveList('posts', () => loadBlogPosts({ live: true }), maxAge);

export async function getLiveBlogPosts(): Promise<BlogPost[]> {
  return (await livePosts()).data;
}

export async function getLiveConditions(): Promise<Condition[]> {
  return (await liveList('conditions', () => loadConditions({ live: true }))).data;
}

// --- Single post -----------------------------------------------------------

async function loadLiveBody(slug: string): Promise<BlogPostBody | null> {
  try {
    return await loadBlogPostBody(slug, { live: true });
  } catch (err) {
    // Password-locked (or otherwise withheld): not public, so don't serve it
    // now, and save that so an older public copy isn't served later.
    if (err instanceof KilnStatusError && [401, 403, 410].includes(err.status)) return null;
    throw err;
  }
}

/** Whether a post with this slug is published (list lookup only, no body fetch). */
export async function isPublishedPost(slug: string): Promise<boolean> {
  const has = (list: Saved<BlogPost[]>) => list.data.some((p) => p.slug.current === slug);
  return has(await livePosts()) || has(await livePosts(MIN_REFRESH_MS));
}

/**
 * Returns null if the post isn't published. Throws KilnUnavailableError if
 * Kiln is down and the post has no saved copy.
 */
export async function getLiveBlogPost(
  slug: string
): Promise<{ post: BlogPost; relatedPosts: BlogPost[] } | null> {
  const findIn = (list: Saved<BlogPost[]>) => list.data.find((p) => p.slug.current === slug);
  let list = await livePosts();
  let post = findIn(list);
  if (!post) {
    list = await livePosts(MIN_REFRESH_MS);
    post = findIn(list);
  }
  if (!post) return null;

  const body = await liveOrSaved(`post/${encodeURIComponent(slug)}`, () => loadLiveBody(slug));
  if (!body.data) {
    // A saved "not published" older than a list that includes the post means
    // it has been republished since, and we have no copy of the new version.
    if (!body.live && body.at < list.at) {
      throw new KilnUnavailableError(`Kiln is down and "${slug}" has no saved copy`);
    }
    return null;
  }
  return {
    post: { ...post, ...body.data },
    relatedPosts: pickRelatedPosts(list.data, slug, post.category),
  };
}
