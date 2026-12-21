import type { ActivityLinkPreview } from '../types';
import { decodeHtmlEntities, normalizeExternalUrl } from './postContent';

const cache = new Map<string, { preview: ActivityLinkPreview | null; expires: number }>();
const pending = new Map<string, Promise<ActivityLinkPreview | null>>();

function metaContent(html: string, key: string): string {
  for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
    const name = tag.match(/\b(?:property|name)\s*=\s*(["'])(.*?)\1/i)?.[2];
    if (name?.toLowerCase() !== key) continue;
    return tag.match(/\bcontent\s*=\s*(["'])(.*?)\1/i)?.[2]?.trim() || '';
  }
  return '';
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
  const image = imageValue ? normalizeExternalUrl(resolveUrl(imageValue, url)) || undefined : undefined;
  if (!title && !description && !image) return null;
  return { url, title, description, image, site_name: decode(preview.site_name) };
}

function resolveUrl(value: string, pageUrl: string): string {
  if (!value) return '';
  try {
    return new URL(value, pageUrl).toString();
  } catch {
    return value;
  }
}

/** Read Open Graph / Twitter card tags from an HTML document. */
export function parseOpenGraph(html: string, pageUrl: string): ActivityLinkPreview | null {
  const slice = html.slice(0, 200_000);
  if (/<(?:script|form)\b[^>]*(?:challenge-platform|challenge-form)|\b(?:cf-chl-|_cf_chl_opt)\b/i.test(slice)) return null;
  const title =
    metaContent(slice, 'og:title') ||
    metaContent(slice, 'twitter:title') ||
    (slice.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] || '').trim();
  const description =
    metaContent(slice, 'og:description') ||
    metaContent(slice, 'twitter:description') ||
    metaContent(slice, 'description');
  const image = resolveUrl(
    decodeHtmlEntities(
      decodeHtmlEntities(
        metaContent(slice, 'og:image:secure_url') ||
          metaContent(slice, 'og:image') ||
          metaContent(slice, 'twitter:image') ||
          metaContent(slice, 'twitter:image:src')
      )
    ),
    pageUrl
  );
  const siteName = metaContent(slice, 'og:site_name');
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
 * Results are cached for the session. Failures resolve to null.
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
      const preview = contentType && !/html/i.test(contentType)
        ? null : parseOpenGraph(await response.text(), url);
      cache.set(url, { preview, expires: Date.now() + (preview ? 3_600_000 : 60_000) });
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
