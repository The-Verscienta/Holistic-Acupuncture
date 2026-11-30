/**
 * /.well-known/security.txt: how to report a security vulnerability (RFC 9116).
 *
 * Prerendered, so it is served as a free static asset. Expires is set at build
 * time and every deploy (including CMS-triggered ones) renews it. If the site
 * goes unbuilt for EXPIRES_DAYS the file lapses, which tells researchers the
 * contact may be stale. RFC 9116 recommends an expiry less than a year out.
 */
import type { APIRoute } from 'astro';
import { CONTACT, SITE_URL } from '../../lib/config';

export const prerender = true;

const EXPIRES_DAYS = 330;

export const GET: APIRoute = () => {
  const expires = new Date(Date.now() + EXPIRES_DAYS * 24 * 60 * 60 * 1000);

  const lines = [
    `Contact: mailto:${CONTACT.email}`,
    `Expires: ${expires.toISOString().replace(/\.\d{3}Z$/, 'Z')}`,
    'Preferred-Languages: en',
    `Canonical: ${SITE_URL}/.well-known/security.txt`,
  ];

  return new Response(`${lines.join('\n')}\n`, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
};
