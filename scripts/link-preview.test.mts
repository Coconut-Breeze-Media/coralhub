import assert from 'node:assert/strict';
import { parseOpenGraph } from '../lib/linkPreview.ts';
import { activityPhotoUrls, canonicalImageUrlKey } from '../lib/postContent.ts';

const html = `
<html><head>
<title>Ignored when og:title exists</title>
<meta property="og:title" content="Coral connectivity">
<meta name="description" content="Plain description">
<meta property="og:description" content="How reef patches stay linked.">
<meta property="og:image" content="/photos/reef.jpg">
<meta property="og:site_name" content="The Kingfisher">
</head></html>
`;

const preview = parseOpenGraph(html, 'https://the-kingfisher.org/environment/oceans/global/coral_connectivity.html');
assert.equal(preview?.title, 'Coral connectivity');
assert.equal(preview?.description, 'How reef patches stay linked.');
assert.equal(preview?.image, 'https://the-kingfisher.org/photos/reef.jpg');
assert.equal(preview?.site_name, 'The Kingfisher');

const twitter = `
<meta name="twitter:title" content="Only twitter">
<meta name="twitter:image" content="https://cdn.example.com/card.png">
`;
const card = parseOpenGraph(twitter, 'https://example.com/post');
assert.equal(card?.title, 'Only twitter');
assert.equal(card?.image, 'https://cdn.example.com/card.png');

assert.equal(parseOpenGraph('<html></html>', 'https://example.com'), null);

const entities = parseOpenGraph(
  '<meta property="og:title" content="Global Search &amp;#8211; CoRR &amp;amp; Reef">' +
    '<meta property="og:description" content="Research &amp; conservation">',
  'https://example.com/search'
);
assert.equal(entities?.title, 'Global Search – CoRR & Reef');
assert.equal(entities?.description, 'Research & conservation');

assert.equal(
  canonicalImageUrlKey('https://cdn.example.com/reef.jpg?width=1200&amp;height=630'),
  canonicalImageUrlKey('https://cdn.example.com/reef.jpg?width=600')
);

const previews = ['https://example.com/reef-300x300.jpg', 'https://example.com/fish-300x300.jpg'];
const attachments = ['https://example.com/reef.jpg', 'https://example.com/fish.jpg'];
assert.deepEqual(activityPhotoUrls('activity_photo', previews, attachments), attachments);
assert.deepEqual(activityPhotoUrls('activity_photo', previews, []), previews);
assert.deepEqual(activityPhotoUrls('activity_update', previews, attachments), [...previews, ...attachments]);
assert.deepEqual(activityPhotoUrls('activity_photo', previews, [attachments[0], attachments[0]]), [attachments[0]]);

console.log('ok - open graph parser');

const { normalizeLinkPreview } = await import('../lib/linkPreview.ts');
assert.equal(parseOpenGraph('<title>Just a moment...</title>', 'https://example.com'), null);
assert.equal(parseOpenGraph('<title>Article</title><script src="/cdn-cgi/challenge-platform/check.js"></script>', 'https://example.com'), null);
assert.equal(normalizeLinkPreview({ url: 'https://example.com', title: 'Checking your browser...' }), null);
assert.equal(normalizeLinkPreview({ url: 'javascript:alert(1)', title: 'Article' }), null);
assert.equal(parseOpenGraph('<meta property = "og:title" content = "A researcher\'s reef">', 'https://example.com')?.title, "A researcher's reef");
assert.equal(parseOpenGraph('<title>Just a moment in reef history</title>', 'https://example.com')?.title, 'Just a moment in reef history');
assert.equal(parseOpenGraph('<meta name="description" content="Reef research without a photo">', 'https://example.com')?.description, 'Reef research without a photo');

const { splitActivityLinkContent, previewDescription } = await import('../lib/activityLinkContent.ts');
const embedded = `<p>My link and notes</p><p>https://example.com/story</p>
<div class="youzify-post-attachments"><a target="_blank" class="youzify-wall-link-content" href="https://example.com/story">
<img src="/reef.jpg"><div class="youzify-wall-link-data"><div class="youzify-wall-link-title">Research &amp; reefs</div>
<div class="youzify-wall-link-desc"> A marine science excerpt </div><div class="youzify-wall-link-url">example.com</div></div></a></div>`;
const split = splitActivityLinkContent(embedded);
assert.ok(split.html.includes('My link and notes'));
assert.ok(split.html.includes('https://example.com/story'));
assert.ok(!split.html.includes('marine science excerpt'));
assert.equal(split.preview?.title, 'Research & reefs');
assert.equal(split.preview?.description, 'A marine science excerpt');
assert.equal(split.preview?.image, 'https://example.com/reef.jpg');
assert.equal(previewDescription(split.preview?.description || ''), 'A marine science excerpt…');
assert.equal(previewDescription('Already complete.'), 'Already complete.');
const authorLink = '<a href="https://example.com">My own link text</a><p>Just a moment...</p>';
assert.equal(splitActivityLinkContent(authorLink).html, authorLink);
assert.equal(splitActivityLinkContent('<a class="youzify-wall-link-content" href="javascript:alert(1)">Keep malformed content</a>').preview, null);
const challengeEmbed = splitActivityLinkContent(embedded.replace('Research &amp; reefs', 'Just a moment...'));
assert.equal(normalizeLinkPreview(challengeEmbed.preview), null);
assert.ok(!challengeEmbed.html.includes('Just a moment'));

// Failed previews remain cached briefly without exposing a manual retry action.
const { fetchOpenGraphPreview } = await import('../lib/linkPreview.ts');
const originalFetch = globalThis.fetch;
const originalNow = Date.now;
let now = originalNow();
Date.now = () => now;
let requests = 0;
globalThis.fetch = async () => {
  requests++;
  return new Response(requests === 1 ? '<title>Just a moment...</title>' : '<title>Recovered article</title>', {
    headers: { 'content-type': 'text/html' },
  });
};
try {
  const target = 'https://example.com/retry-fixture';
  assert.equal(await fetchOpenGraphPreview(target), null);
  assert.equal(await fetchOpenGraphPreview(target), null);
  assert.equal(requests, 1);
  now += 60_001;
  assert.equal((await fetchOpenGraphPreview(target))?.title, 'Recovered article');
  assert.equal(requests, 2);
} finally {
  globalThis.fetch = originalFetch;
  Date.now = originalNow;
}

// The reported Kingfisher article uses a relative og:image and an absolute
// Twitter image. API/embedded metadata must resolve against the article URL too.
const kingfisherUrl = 'https://the-kingfisher.org/environment/oceans/global/coral_connectivity.html';
const kingfisherImage = 'images/CoralConnectivity_CoverImage_HannesKlostermann_OceanImageBank.jpg';
const kingfisherExpected = new URL(kingfisherImage, kingfisherUrl).toString();
const kingfisherHtml = `<meta name="twitter:image" content="${kingfisherExpected}">
<meta property='og:title' content='The importance of coral reef connectivity under climate change '>
<meta property='og:image' content='${kingfisherImage}' />`;
assert.equal(parseOpenGraph(kingfisherHtml, kingfisherUrl)?.image, kingfisherExpected);
assert.equal(normalizeLinkPreview({ url: kingfisherUrl, title: 'Reef connectivity', image: kingfisherImage })?.image, kingfisherExpected);
assert.equal(normalizeLinkPreview({ url: kingfisherUrl, image: '//cdn.example.com/reef.jpg' })?.image, 'https://cdn.example.com/reef.jpg');
assert.equal(normalizeLinkPreview({ url: kingfisherUrl, title: 'Reef connectivity', image: 'javascript:alert(1)' })?.image, undefined);
