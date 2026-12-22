import type { ActivityLinkPreview } from '../types';
import { decodeHtmlEntities, htmlToPlainText, normalizeExternalUrl } from './postContent';

function attribute(tag: string, name: string): string {
  const match = tag.match(new RegExp('\\s' + name + '\\s*=\\s*(?:"([^"]*)"|\\x27([^\\x27]*)\\x27|([^\\s>]+))', 'i'));
  return (match?.[1] || match?.[2] || match?.[3] || '').trim();
}

function field(html: string, className: string): string {
  const pattern = new RegExp(`<[^>]+class=["'][^"']*\\b${className}\\b[^"']*["'][^>]*>([\\s\\S]*?)<\\/[^>]+>`, 'i');
  return htmlToPlainText(html.match(pattern)?.[1] || '');
}

/** Separate Youzify's generated attachment card from the author's actual text.
 * Contract: Youzify class-youzify-wall.php, get_url_preview().
 */
export function splitActivityLinkContent(html: string): {
  html: string;
  preview: ActivityLinkPreview | null;
} {
  let preview: ActivityLinkPreview | null = null;
  const content = html.replace(/<a\b[^>]*>[\s\S]*?<\/a\s*>/gi, (anchor) => {
    const opening = anchor.match(/^<a\b[^>]*>/i)?.[0] || '';
    if (!attribute(opening, 'class').split(/\s+/).includes('youzify-wall-link-content')) return anchor;
    const url = normalizeExternalUrl(decodeHtmlEntities(attribute(opening, 'href')));
    if (!url) return anchor;
    if (!preview) {
      const img = anchor.match(/<img\b[^>]*>/i)?.[0] || '';
      const src = decodeHtmlEntities(attribute(img, 'data-src') || attribute(img, 'src'));
      let image: string | undefined;
      try { image = src ? new URL(src, url).toString() : undefined; } catch { /* Keep the text card. */ }
      preview = {
        url,
        title: field(anchor, 'youzify-wall-link-title') || undefined,
        description: field(anchor, 'youzify-wall-link-desc') || undefined,
        image,
        site_name: field(anchor, 'youzify-wall-link-url') || undefined,
      };
    }
    return '';
  });
  return { html: content, preview };
}

/** A preview is an excerpt, with its domain rendered separately by the card. */
export function previewDescription(value: string): string {
  const text = value.replace(/\s+/g, ' ').trim();
  return text && !/[.!?…]$/.test(text) ? `${text}…` : text;
}
