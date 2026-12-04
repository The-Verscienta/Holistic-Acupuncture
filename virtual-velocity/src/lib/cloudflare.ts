/**
 * Cloudflare Images Helper Functions
 *
 * Cloudflare Images provides automatic variants:
 * - public: Original image
 * - thumbnail: 200x200
 * - And custom variants you can create in CF dashboard
 */

const CLOUDFLARE_ACCOUNT_HASH = 't5tnnNBoCpmnml-JZw7JMA'; // Your Cloudflare account hash

/**
 * Generate Cloudflare Images URL
 * @param imageId - Cloudflare image ID (e.g., "wp-18978")
 * @param variant - Variant name (default: "public" for original)
 * @returns Full Cloudflare Images URL
 */
export function getCloudflareImageUrl(imageId: string, variant: string = 'public'): string {
  return `https://imagedelivery.net/${CLOUDFLARE_ACCOUNT_HASH}/${imageId}/${variant}`;
}

/**
 * Generate responsive image srcset for Cloudflare Images
 * Uses Cloudflare's flexible variants
 */
export function getResponsiveSrcSet(imageId: string): string {
  // You can create custom variants in Cloudflare dashboard
  // For now, we'll use the public variant with width parameters
  return `
    ${getCloudflareImageUrl(imageId, 'public')} 1x,
    ${getCloudflareImageUrl(imageId, 'public')} 2x
  `.trim();
}

/**
 * Get thumbnail URL (useful for galleries)
 */
export function getThumbnailUrl(imageId: string): string {
  return getCloudflareImageUrl(imageId, 'thumbnail');
}

/**
 * Resize/format options for Cloudflare Images flexible variants.
 * https://developers.cloudflare.com/images/transform-images/flexible-variants/
 */
export interface CloudflareImageOptions {
  width?: number;
  height?: number;
  fit?: 'scale-down' | 'contain' | 'cover' | 'crop' | 'pad';
  /** 'auto' (default) serves AVIF or WebP by the browser's Accept header. */
  format?: 'auto' | 'avif' | 'webp' | 'jpeg' | 'json';
  quality?: number; // 1-100
}

const DELIVERY_URL = /^(https:\/\/imagedelivery\.net\/[^/]+\/[^/?#]+)\/[^/?#]+(?:\?[^#]*)?$/;

/**
 * Apply resize/format options to a Cloudflare Images delivery URL
 * (`https://imagedelivery.net/<hash>/<id>/<variant>`).
 *
 * Options go in the path as a flexible variant, replacing the named variant:
 * `/<id>/w=640,h=800,fit=cover,q=85,f=auto`. Query strings such as
 * `?width=640` are ignored by imagedelivery.net, which serves the named
 * variant unchanged (every size was the same full JPEG). Flexible variants
 * must be enabled for the account (Images → Delivery → Flexible variants).
 *
 * Any other URL (e.g. Kiln's local /uploads/) is returned unchanged.
 */
export function cloudflareImageUrl(url: string, options: CloudflareImageOptions = {}): string {
  const match = url.match(DELIVERY_URL);
  if (!match) return url;
  const { width, height, fit, quality, format = 'auto' } = options;
  const parts = [
    width && `w=${Math.round(width)}`,
    height && `h=${Math.round(height)}`,
    fit && `fit=${fit}`,
    quality && `q=${quality}`,
    format && `f=${format}`,
  ].filter(Boolean);
  return `${match[1]}/${parts.join(',')}`;
}

// Widths offered to the browser when an image's display width depends on the
// viewport. Every candidate is a separate cached transform, so keep it short.
const WIDTH_STEPS = [320, 480, 640, 768, 960, 1200, 1600, 2000, 2400];

/**
 * `src`, `srcset` and `sizes` for an <img>.
 *
 * Without `sizes`: a 1x/2x `srcset` for an image shown at a fixed CSS size
 * (portraits, logos). With `sizes` (the CSS width at each breakpoint, e.g.
 * `(min-width: 1088px) 1024px, calc(100vw - 32px)`): a width-based `srcset`
 * up to twice `options.width`, so a phone downloads a phone-sized file and a
 * retina laptop a sharp one. `options.width` is the largest CSS width the
 * image is shown at and is the `src` fallback; `height` keeps the aspect.
 */
export function cloudflareImageSources(
  url: string,
  options: CloudflareImageOptions,
  sizes?: string
): { src: string; srcset?: string; sizes?: string } {
  const src = cloudflareImageUrl(url, options);
  const { width, height } = options;
  if (!width || src === url) return { src };
  const at = (w: number) =>
    cloudflareImageUrl(url, { ...options, width: w, height: height ? (height * w) / width : undefined });
  if (!sizes) return { src, srcset: `${src} 1x, ${at(width * 2)} 2x` };
  const widths = [...new Set([...WIDTH_STEPS.filter((w) => w < width * 2), width, width * 2])].sort((a, b) => a - b);
  return { src, srcset: widths.map((w) => `${at(w)} ${w}w`).join(', '), sizes };
}

export function getCloudflareImageUrlWithOptions(
  imageId: string,
  variant: string = 'public',
  options?: CloudflareImageOptions
): string {
  return cloudflareImageUrl(getCloudflareImageUrl(imageId, variant), options);
}
