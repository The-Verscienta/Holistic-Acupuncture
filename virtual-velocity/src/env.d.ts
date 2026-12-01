// Only the parts of the Workers runtime API this site uses.
declare module 'cloudflare:workers' {
  export const env: {
    /** The site's static assets (wrangler.json, filled in by the Astro adapter). */
    ASSETS: { fetch(url: string): Promise<Response> };
  };
  export function waitUntil(promise: Promise<unknown>): void;
}

interface ImportMetaEnv {
  /** Epoch ms when the build (or dev server) started: see astro.config.mjs. */
  readonly BUILD_STARTED_AT: number;
}
