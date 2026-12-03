#!/usr/bin/env node
/**
 * Makes public/images/default-og-1200x630.jpg from public/images/default-og.jpg
 * (1200×896). The artwork fills nearly the whole height, so it is scaled to
 * fit and padded with the paper colour rather than cropped.
 * Run by hand after changing default-og.jpg: node scripts/make-default-og.js
 */
import sharp from 'sharp';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'images');
const src = join(dir, 'default-og.jpg');

// Paper colour sampled from the source's top-left area.
const { dominant } = await sharp(src).extract({ left: 40, top: 40, width: 120, height: 120 }).stats();

await sharp(src)
  .resize(1200, 630, { fit: 'contain', background: { ...dominant, alpha: 1 } })
  .jpeg({ quality: 82, mozjpeg: true })
  .toFile(join(dir, 'default-og-1200x630.jpg'));
console.log('Created public/images/default-og-1200x630.jpg');
