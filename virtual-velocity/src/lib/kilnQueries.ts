/**
 * Content queries against Kiln CMS — the successor to sanityQueries.ts, with
 * matching function names and page-facing shapes (see src/types/content.ts).
 *
 * Lists come from Kiln's JSON:API; detail (BySlug) functions additionally
 * fetch the record's fired artifact and attach rendered HTML (`contentHtml` /
 * `bioHtml`) via the shared block renderer, replacing the per-page Portable
 * Text serializers of the Sanity era.
 *
 * The get* functions are for prerendered pages. They cache responses for 5
 * minutes per base URL, which collapses the getStaticPaths + per-page
 * refetches of a build into one request each, and they throw when Kiln is
 * down so a build fails instead of deploying old content.
 *
 * SSR routes must use kilnLive.ts instead, which survives a Kiln outage. It
 * shares the uncached load* functions below.
 */

import {
  kilnList,
  kilnArtifact,
  related,
  relatedList,
  type JsonApiResource,
  type KilnFetchOptions,
} from './kiln';
import { renderBlocks, blocksToPlainText, readTimeMinutes } from './kilnBlocks';
import { cleanExcerpt } from './format';
import type { BlogPost, Condition, ContentImage, FAQ, TeamMember, Testimonial } from '../types/content';

const CACHE_TTL_MS = 5 * 60 * 1000;
const listCache = new Map<string, { at: number; data: Promise<any> }>();

function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = listCache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.data as Promise<T>;
  const data = load().catch((err) => {
    listCache.delete(key);
    throw err;
  });
  listCache.set(key, { at: Date.now(), data });
  return data;
}

function image(resource: JsonApiResource | null, fallbackAlt = ''): ContentImage | undefined {
  if (!resource?.attributes?.url) return undefined;
  return {
    url: resource.attributes.url,
    alt: resource.attributes.alt || fallbackAlt,
    width: resource.attributes.width || undefined,
    height: resource.attributes.height || undefined,
  };
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/**
 * Plain text of a custom field. Kiln's editor now stores text custom fields
 * (symptoms, icon, specialties…) as rich-text HTML (`<p>one</p><p>two</p>`),
 * while older records hold plain newline-separated text. Block-level breaks
 * become newlines, tags are dropped and entities decoded; plain text passes
 * through unchanged.
 */
export function fieldText(value: unknown): string {
  if (typeof value !== 'string') return '';
  if (!value.includes('<')) return value;
  return value
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|li|h[1-6]|div|blockquote)>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
      if (code[0] !== '#') return ENTITIES[code.toLowerCase()] ?? match;
      const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : match;
    });
}

const splitLines = (value: unknown): string[] | undefined => {
  const text = fieldText(value);
  return text.trim() ? text.split('\n').map((line) => line.trim()).filter(Boolean) : undefined;
};

const splitStructured = (value: unknown, keys: string[]) =>
  splitLines(value)?.map((line) => {
    const parts = line.split('|').map((p) => p.trim());
    return Object.fromEntries(
      keys.map((key, i) => [key, key === 'year' ? Number(parts[i]) || undefined : parts[i] || undefined])
    );
  });

// --- Blog posts ------------------------------------------------------------

function mapPost(record: JsonApiResource, included: Map<string, JsonApiResource>): BlogPost {
  const attrs = record.attributes;
  const cf = attrs.custom_fields || {};
  return {
    _id: record.id,
    title: attrs.title,
    slug: { current: attrs.slug },
    excerpt: cleanExcerpt(attrs.excerpt || ''),
    category: related(record, 'category', included)?.attributes.slug || 'wellness',
    tags: relatedList(record, 'tags', included).map((t) => t.attributes.name),
    featuredImage: image(related(record, 'featured_image', included), attrs.title),
    publishedAt: attrs.published_at,
    updatedAt: attrs.updated_at,
    readTime: attrs.reading_time_minutes ?? 3,
    featured: cf.featured === true,
    author: cf.author_name
      ? {
          name: cf.author_name,
          slug: cf.author_slug ? { current: cf.author_slug } : undefined,
        }
      : undefined,
    seo:
      attrs.seo_title || attrs.seo_description
        ? { metaTitle: attrs.seo_title || undefined, metaDescription: attrs.seo_description || undefined }
        : undefined,
  };
}

export async function loadBlogPosts(options: KilnFetchOptions = {}): Promise<BlogPost[]> {
  const { records, included } = await kilnList('posts/published', {
    ...options,
    include: ['category', 'tags', 'featured_image'],
    sort: '-published_at',
    params: {
      // Default JSON:API attributes plus the `reading_time_minutes`
      // calculation, which Ash only returns when explicitly requested via
      // a sparse fieldset — omitting it here is what left every post on
      // the index page showing the mapPost() placeholder (3 min read).
      'fields[post]':
        'title,slug,excerpt,custom_fields,published_at,updated_at,seo_title,seo_description,reading_time_minutes',
    },
  });
  return records.map((record) => mapPost(record, included));
}

export function getAllBlogPosts(baseUrl?: string): Promise<BlogPost[]> {
  return cached(`posts:${baseUrl || ''}`, () => loadBlogPosts({ baseUrl }));
}

/** The part of a post that comes from its artifact rather than the list. */
export type BlogPostBody = Required<Pick<BlogPost, 'contentHtml' | 'readTime'>>;

/** Returns null when Kiln has no published post at this slug. */
export async function loadBlogPostBody(
  slug: string,
  options: KilnFetchOptions = {}
): Promise<BlogPostBody | null> {
  const artifact = await kilnArtifact('post', slug, options);
  return artifact
    ? { contentHtml: renderBlocks(artifact.blocks), readTime: readTimeMinutes(artifact.blocks) }
    : null;
}

export function getBlogPostBody(slug: string, baseUrl?: string): Promise<BlogPostBody | null> {
  return cached(`post-body:${baseUrl || ''}:${slug}`, () => loadBlogPostBody(slug, { baseUrl }));
}

export async function getFeaturedBlogPosts(limit = 3, baseUrl?: string): Promise<BlogPost[]> {
  const posts = await getAllBlogPosts(baseUrl);
  return posts.filter((p) => p.featured).slice(0, limit);
}

export async function getBlogPostBySlug(slug: string, baseUrl?: string): Promise<BlogPost | null> {
  const posts = await getAllBlogPosts(baseUrl);
  const post = posts.find((p) => p.slug.current === slug);
  if (!post) return null;
  return { ...post, ...(await getBlogPostBody(slug, baseUrl)) };
}

/** Up to `limit` other posts, same category first. */
export function pickRelatedPosts(
  posts: BlogPost[],
  slug: string,
  category: string,
  limit = 3
): BlogPost[] {
  const sameCategory = posts.filter((p) => p.slug.current !== slug && p.category === category);
  const fill = posts.filter((p) => p.slug.current !== slug && p.category !== category);
  return [...sameCategory, ...fill].slice(0, limit);
}

export async function getRelatedBlogPosts(
  slug: string,
  category: string,
  limit = 3,
  baseUrl?: string
): Promise<BlogPost[]> {
  return pickRelatedPosts(await getAllBlogPosts(baseUrl), slug, category, limit);
}

// --- Conditions ------------------------------------------------------------

function mapCondition(record: JsonApiResource): Condition {
  const attrs = record.attributes;
  const cf = attrs.custom_fields || {};
  return {
    _id: record.id,
    name: attrs.title,
    slug: { current: attrs.slug },
    category: cf.category || 'other',
    description: attrs.excerpt || '',
    icon: fieldText(cf.icon).trim() || undefined,
    symptoms: splitLines(cf.symptoms),
    treatmentDuration: cf.treatment_duration || undefined,
    featuredOnHomepage: cf.featured === true,
    order: cf.display_order ?? 0,
    seo:
      attrs.seo_title || attrs.seo_description
        ? { metaTitle: attrs.seo_title || undefined, metaDescription: attrs.seo_description || undefined }
        : undefined,
  };
}

export async function loadConditions(options: KilnFetchOptions = {}): Promise<Condition[]> {
  const { records, included } = await kilnList('conditions/published', {
    ...options,
    include: ['related_conditions'],
  });
  return records
    .map((record) => {
      const condition = mapCondition(record);
      condition.relatedConditions = relatedList(record, 'related_conditions', included).map((r) => ({
        name: r.attributes.title,
        slug: { current: r.attributes.slug },
      }));
      return condition;
    })
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
}

export function getAllConditions(baseUrl?: string): Promise<Condition[]> {
  return cached(`conditions:${baseUrl || ''}`, () => loadConditions({ baseUrl }));
}

export async function getConditionBySlug(slug: string, baseUrl?: string): Promise<Condition | null> {
  const conditions = await getAllConditions(baseUrl);
  const condition = conditions.find((c) => c.slug.current === slug);
  if (!condition) return null;
  const artifact = await kilnArtifact('condition', slug, { baseUrl });
  return artifact ? { ...condition, contentHtml: renderBlocks(artifact.blocks) } : condition;
}

// --- Team members ----------------------------------------------------------

function mapTeamMember(record: JsonApiResource, included: Map<string, JsonApiResource>): TeamMember {
  const attrs = record.attributes;
  const cf = attrs.custom_fields || {};
  return {
    _id: record.id,
    name: attrs.title,
    slug: { current: attrs.slug },
    role: cf.role || 'Practitioner',
    credentials: cf.credentials || undefined,
    photo: image(related(record, 'featured_image', included), attrs.title),
    shortBio: attrs.excerpt || '',
    specialties: splitLines(cf.specialties),
    certifications: splitStructured(cf.certifications, ['title', 'organization', 'year']) as
      | TeamMember['certifications']
      | undefined,
    education: splitStructured(cf.education, ['degree', 'school', 'year']) as
      | TeamMember['education']
      | undefined,
    yearsExperience: cf.years_experience ?? undefined,
    languages: splitLines(cf.languages),
    email: cf.email || undefined,
    phone: cf.phone || undefined,
    order: cf.display_order ?? 0,
  };
}

export function getAllTeamMembers(baseUrl?: string): Promise<TeamMember[]> {
  return cached(`team:${baseUrl || ''}`, async () => {
    const { records, included } = await kilnList('team_members/published', {
      include: ['featured_image'],
      baseUrl,
    });
    return records
      .map((record) => mapTeamMember(record, included))
      .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  });
}

export async function getTeamMemberBySlug(slug: string, baseUrl?: string): Promise<TeamMember | null> {
  const members = await getAllTeamMembers(baseUrl);
  const member = members.find((m) => m.slug.current === slug);
  if (!member) return null;
  const artifact = await kilnArtifact('team_member', slug, { baseUrl });
  return artifact ? { ...member, bioHtml: renderBlocks(artifact.blocks) } : member;
}

// --- Testimonials ----------------------------------------------------------

function mapTestimonial(record: JsonApiResource, included: Map<string, JsonApiResource>): Testimonial {
  const attrs = record.attributes;
  const cf = attrs.custom_fields || {};
  return {
    _id: record.id,
    author: attrs.title,
    condition: cf.condition_treated || '',
    quote: attrs.excerpt || '',
    rating: cf.rating ?? 5,
    date: cf.review_date || attrs.published_at,
    featured: cf.featured === true,
    verified: cf.verified === true,
    avatar: image(related(record, 'featured_image', included), attrs.title),
  };
}

export function getAllTestimonials(baseUrl?: string): Promise<Testimonial[]> {
  return cached(`testimonials:${baseUrl || ''}`, async () => {
    const { records, included } = await kilnList('testimonials/published', {
      include: ['featured_image'],
      sort: '-published_at',
      baseUrl,
    });
    return records.map((record) => mapTestimonial(record, included));
  });
}

export async function getFeaturedTestimonials(limit = 3, baseUrl?: string): Promise<Testimonial[]> {
  const all = await getAllTestimonials(baseUrl);
  return all.filter((t) => t.featured).slice(0, limit);
}

export async function getRandomTestimonials(count = 3, baseUrl?: string): Promise<Testimonial[]> {
  const all = await getAllTestimonials(baseUrl);
  const shuffled = [...all].sort(() => Math.random() - 0.5);
  return shuffled.slice(0, count);
}

// --- FAQs ------------------------------------------------------------------

export function getAllFAQs(baseUrl?: string): Promise<FAQ[]> {
  return cached(`faqs:${baseUrl || ''}`, async () => {
    const { records } = await kilnList('faqs/published', { baseUrl });
    const faqs = await Promise.all(
      records.map(async (record) => {
        const attrs = record.attributes;
        const cf = attrs.custom_fields || {};
        const artifact = await kilnArtifact('faq', attrs.slug, { baseUrl });
        return {
          _id: record.id,
          question: attrs.title,
          answer: artifact ? blocksToPlainText(artifact.blocks) : '',
          category: cf.category || 'about-acupuncture',
          order: cf.display_order ?? 0,
          featured: cf.featured === true,
        } satisfies FAQ;
      })
    );
    return faqs.sort((a, b) => a.order - b.order || a.question.localeCompare(b.question));
  });
}
