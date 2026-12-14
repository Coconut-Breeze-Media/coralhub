import type { ActivityLinkPreview } from '../types';
import { decodeHtmlEntities, htmlToPlainText, normalizeExternalUrl } from './postContent';

const cache = new Map<string, { preview: ActivityLinkPreview | null; expires: number }>();
const pending = new Map<string, Promise<ActivityLinkPreview | null>>();

function attribute(tag: string, name: string): string {
  const match = tag.match(new RegExp('\\s' + name + '\\s*=\\s*(?:"([^"]*)"|\\x27([^\\x27]*)\\x27|([^\\s>]+))', 'i'));
  return (match?.[1] || match?.[2] || match?.[3] || '').trim();
}

function resolveImage(value: string, pageUrl: string): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(decodeHtmlEntities(decodeHtmlEntities(value)), pageUrl);
    return /^https?:$/.test(url.protocol) ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

/** Youzify embeds a whole link card in rendered HTML. Keep it out of the
 * photo gallery and text, even when the thumbnail is lazy, broken or resized. */
export function splitLinkCard(html: string, metadata?: ActivityLinkPreview | null) {
  const url = metadata?.url && normalizeExternalUrl(decodeHtmlEntities(metadata.url));
  let preview = metadata && url && (metadata.image || metadata.title || metadata.description)
    ? { ...metadata, url, image: resolveImage(metadata.image || '', url) }
    : null;

  const body = html.replace(/(<a\b[^>]*>)([\s\S]*?)<\/a\s*>/gi, (card, tag: string, inner: string) => {
    if (!attribute(tag, 'class').split(/\s+/).includes('youzify-wall-link-content')) return card;
    const href = normalizeExternalUrl(decodeHtmlEntities(attribute(tag, 'href')));
    if (!href || (preview && preview.url !== href)) return card;

    const img = inner.match(/<img\b[^>]*>/i)?.[0] || '';
    const field = (name: string) => {
      const pattern = new RegExp('<div\\b[^>]*class=["\\x27]youzify-wall-link-' + name + '["\\x27][^>]*>([\\s\\S]*?)</div>', 'i');
      return inner.match(pattern)?.[1]?.replace(/<[^>]+>/g, '').trim() || undefined;
    };
    preview = {
      url: href,
      image: preview?.image || resolveImage(attribute(img, 'data-src') || attribute(img, 'src'), href),
      title: preview?.title || field('title'),
      description: preview?.description || field('desc'),
      site_name: preview?.site_name || field('url'),
    };
    return '';
  });
  return { body, preview };
}

// Some website posts only include the URL inside the rendered card.
export function editablePostText(html: string): string {
  const { body, preview } = splitLinkCard(html);
  const text = htmlToPlainText(body);
  if (!preview || text.includes(preview.url.replace(/\/$/, ''))) return text;
  return [text, preview.url].filter(Boolean).join('\n\n');
}

/** Read Open Graph / Twitter card tags from an HTML document. */
export function parseOpenGraph(html: string, pageUrl: string): ActivityLinkPreview | null {
  const slice = html.slice(0, 512 * 1024);
  const meta = new Map<string, string>();
  for (const tag of slice.match(/<(?:meta|link|img)\b[^>]*>/gi) || []) {
    const key = (attribute(tag, 'property') || attribute(tag, 'name') || attribute(tag, 'rel') || attribute(tag, 'itemprop')).toLowerCase();
    if (!key) continue;
    const value = attribute(tag, key === 'image_src' ? 'href' : 'content') ||
      (key === 'image' && attribute(tag, 'src'));
    if (value && !meta.has(key)) meta.set(key, value);
  }
  const title = meta.get('og:title') || meta.get('twitter:title') ||
    slice.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]?.trim();
  const description = meta.get('og:description') || meta.get('twitter:description') || meta.get('description');
  const image = ['og:image:secure_url', 'og:image', 'og:image:url', 'twitter:image', 'twitter:image:src', 'image_src', 'image']
    .map((key) => resolveImage(meta.get(key) || '', pageUrl)).find(Boolean);
  const siteName = meta.get('og:site_name');
  if (!title && !description && !image) return null;
  const decodeMeta = (value: string) => decodeHtmlEntities(decodeHtmlEntities(value));
  return {
    url: pageUrl,
    title: title ? decodeMeta(title) : undefined,
    description: description ? decodeMeta(description) : undefined,
    image: image || undefined,
    site_name: siteName ? decodeMeta(siteName) : undefined,
  };
}

/**
 * Fetch a page and read its preview when the activity payload has none.
 * Retry missing images after five minutes. Failures resolve to null.
 */
export function fetchOpenGraphPreview(url: string): Promise<ActivityLinkPreview | null> {
  const cached = cache.get(url);
  if (cached && cached.expires > Date.now()) return Promise.resolve(cached.preview);
  function remember(preview: ActivityLinkPreview | null) {
    cache.set(url, { preview, expires: preview?.image ? Infinity : Date.now() + 300_000 });
    return preview;
  }
  const existing = pending.get(url);
  if (existing) return existing;

  const request = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: { Accept: 'text/html' },
      });
      if (!response.ok) {
        return remember(null);
      }
      const html = await response.text();
      const preview = parseOpenGraph(html, response.url || url);
      return remember(preview && { ...preview, url });
    } catch {
      return remember(null);
    } finally {
      clearTimeout(timer);
      pending.delete(url);
    }
  })();

  pending.set(url, request);
  return request;
}
