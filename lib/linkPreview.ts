import type { ActivityLinkPreview } from '../types';
import { decodeHtmlEntities, htmlToPlainText, normalizeExternalUrl } from './postContent';
import { splitActivityLinkContent } from './activityLinkContent';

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

/** Interstitial titles are not article metadata, even in a successful HTTP response. */
export function isUnavailablePreviewTitle(value: string): boolean {
  return /^(?:just a moment|attention required(?:\s*\|\s*cloudflare)?|access denied|checking your browser(?: before accessing .+)?|verify (?:you are|you're) human|security verification)[\s.!…]*$/i.test(value.trim());
}

/** Apply the same rules to API, website-embedded, and locally fetched previews. */
export function normalizeLinkPreview(preview: ActivityLinkPreview | null | undefined): ActivityLinkPreview | null {
  const url = preview?.url ? normalizeExternalUrl(preview.url) : null;
  if (!preview || !url) return null;
  const decode = (value?: string) => value ? decodeHtmlEntities(decodeHtmlEntities(value)).replace(/\s+/g, ' ').trim() : undefined;
  const title = decode(preview.title);
  const description = decode(preview.description);
  if (isUnavailablePreviewTitle(title || '') || isUnavailablePreviewTitle(description || '')) return null;
  const imageValue = decode(preview.image);
  const image = imageValue ? normalizeExternalUrl(resolveImage(imageValue, url) || '') || undefined : undefined;
  if (!title && !description && !image) return null;
  return { url, title, description, image, site_name: decode(preview.site_name) };
}

/** Merge API metadata with the generated card without mixing different links. */
export function splitLinkCard(html: string, metadata?: ActivityLinkPreview | null) {
  const split = splitActivityLinkContent(html);
  const embedded = normalizeLinkPreview(split.preview);
  const stored = normalizeLinkPreview(metadata);
  const preview = stored && embedded && stored.url === embedded.url
    ? {
        url: stored.url,
        title: stored.title || embedded.title,
        description: stored.description || embedded.description,
        image: stored.image || embedded.image,
        site_name: stored.site_name || embedded.site_name,
      }
    : stored || embedded;
  return { body: split.html, preview };
}

// Some website posts only include the URL inside the rendered card.
export function editablePostText(html: string): string {
  // A challenge card still contains an authored URL worth retaining on edit.
  const { html: body, preview } = splitActivityLinkContent(html);
  const text = htmlToPlainText(body);
  const urls = text.match(/(?:https?:\/\/|www\.)[^\s<>"{}|\\^`[\]]+/gi) || [];
  if (!preview || urls.some((url) => normalizeExternalUrl(url.replace(/[.,;:!?)}\]]+$/, '')) === preview.url)) return text;
  return [text, preview.url].filter(Boolean).join('\n\n');
}

/** Read Open Graph / Twitter card tags from an HTML document. */
export function parseOpenGraph(html: string, pageUrl: string): ActivityLinkPreview | null {
  const slice = html.slice(0, 512 * 1024);
  if (/<(?:script|form)\b[^>]*(?:challenge-platform|challenge-form)|\b(?:cf-chl-|_cf_chl_opt)\b/i.test(slice)) return null;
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
  return normalizeLinkPreview({
    url: pageUrl,
    title: title ? decodeMeta(title) : undefined,
    description: description ? decodeMeta(description) : undefined,
    image: image || undefined,
    site_name: siteName ? decodeMeta(siteName) : undefined,
  });
}

/**
 * Fetch a page and read its preview when the activity payload has none.
 * Images are cached for an hour; missing images expire after one minute.
 */
export function fetchOpenGraphPreview(url: string): Promise<ActivityLinkPreview | null> {
  const cached = cache.get(url);
  if (cached && cached.expires > Date.now()) return Promise.resolve(cached.preview);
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
        cache.set(url, { preview: null, expires: Date.now() + 60_000 });
        return null;
      }
      const contentType = response.headers.get('content-type');
      const parsed = contentType && !/html/i.test(contentType)
        ? null : parseOpenGraph(await response.text(), response.url || url);
      const preview = parsed ? { ...parsed, url } : null;
      cache.set(url, { preview, expires: Date.now() + (preview?.image ? 3_600_000 : 60_000) });
      return preview;
    } catch {
      cache.set(url, { preview: null, expires: Date.now() + 60_000 });
      return null;
    } finally {
      clearTimeout(timer);
      pending.delete(url);
    }
  })();

  pending.set(url, request);
  return request;
}
