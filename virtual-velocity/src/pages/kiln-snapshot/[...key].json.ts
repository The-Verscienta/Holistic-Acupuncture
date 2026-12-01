/**
 * Build-time snapshot of the Kiln content that SSR routes need, written as
 * static JSON: posts, conditions and post/<slug>. src/lib/kilnLive.ts reads it
 * through the ASSETS binding when Kiln is down and nothing newer is saved.
 * It is refreshed by every deploy, including the ones CMS edits trigger.
 */
import type { APIRoute, GetStaticPaths } from 'astro';
import type { Saved } from '../../lib/kilnLive';
import { getAllBlogPosts, getAllConditions, getBlogPostBody } from '../../lib/kilnQueries';

export const prerender = true;

export const getStaticPaths = (async () => {
  const posts = await getAllBlogPosts();
  const bodies = await Promise.all(
    posts.map(async ({ slug: { current: slug } }) => ({
      params: { key: `post/${slug}` },
      props: { data: await getBlogPostBody(slug) },
    }))
  );
  return [
    { params: { key: 'posts' }, props: { data: posts } },
    { params: { key: 'conditions' }, props: { data: await getAllConditions() } },
    ...bodies,
  ];
}) satisfies GetStaticPaths;

export const GET: APIRoute = ({ props }) => {
  // The build's start time, so anything a visitor's request saved after the
  // build began counts as newer than this.
  const saved: Saved<unknown> = { at: import.meta.env.BUILD_STARTED_AT, data: props.data };
  return Response.json(saved);
};
