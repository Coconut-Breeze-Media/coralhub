import assert from 'node:assert/strict';
import { parseOpenGraph, splitLinkCard, editablePostText } from '../lib/linkPreview.ts';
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

{
// In BuddyPress REST the entire Youzify card can be inside content.rendered.
// The inline thumbnail is not a photo, even when its URL differs or is broken.
const article = 'https://www.example.org/story';
const photo = '<img src="https://example.org/my-upload.jpg">';
const content = '<p>My trip</p>' + photo;
const wallCard = (src: string) => '<a class="youzify-wall-link-content" rel="nofollow" href="' + article + '">' +
  '<img loading="lazy" ' + src + ' alt="">' +
  '<div class="youzify-wall-link-data"><div class="youzify-wall-link-title">Coral</div></div></a>';
const metadata = { url: article, image: 'https://cdn.example.org/full.jpg' };
for (const thumbnail of ["src='https://site.example.org/crop.jpg'", 'src="data:image/gif;base64,AA"', 'src=""']) {
  const result = splitLinkCard(content + wallCard(thumbnail), metadata);
  assert.equal(result.body, content);
  assert.equal(result.preview?.image, metadata.image);
  assert.equal(result.preview?.title, 'Coral');
}
const legacy = splitLinkCard(wallCard('data-src="//cdn.example.org/reef.jpg" src="blank.gif"'));
assert.equal(legacy.body, '');
assert.equal(editablePostText(wallCard('')), article);
assert.equal(editablePostText('<p>' + article + '</p>' + wallCard('')), article);
assert.equal(legacy.preview?.image, 'https://cdn.example.org/reef.jpg');
assert.equal(legacy.preview?.url, article);
assert.equal(splitLinkCard('<a href="' + article + '">' + photo + '</a>').body.includes(photo), true);
assert.equal(splitLinkCard(wallCard('src="/photo.jpg"'), {url: article, title: 'Site'}).preview?.image,
  'https://www.example.org/photo.jpg');
assert.equal(parseOpenGraph('<meta property="og:image:url" content = "/reef.jpg?a=2&amp;b=3">', article)?.image,
  'https://www.example.org/reef.jpg?a=2&b=3');
assert.equal(parseOpenGraph("<link href='/fallback.jpg' rel='image_src'>", article)?.image,
  'https://www.example.org/fallback.jpg');
assert.equal(parseOpenGraph('<img itemprop="image" src="coral.jpg">', article)?.image,
  'https://www.example.org/coral.jpg');
assert.equal(parseOpenGraph('<meta property="og:image" content="javascript:void(0)">', article), null);

const originalFetch = globalThis.fetch;
const originalNow = Date.now;
try {
  let calls = 0;
  globalThis.fetch = async () => {
    if (++calls === 1) throw new Error('temporary timeout');
    return new Response(html, { headers: { 'content-type': 'text/html' } });
  };
  assert.equal(await fetchOpenGraphPreview(article), null);
  assert.equal(await fetchOpenGraphPreview(article), null);
  assert.equal(calls, 1);
  Date.now = () => originalNow() + 301_000;
  assert.equal((await fetchOpenGraphPreview(article))?.image, 'https://www.example.org/photos/reef.jpg');
  assert.equal(calls, 2);
} finally {
  Date.now = originalNow;
  globalThis.fetch = originalFetch;
}
console.log('ok - Youzify wall cards, preview images and retries');

// Both branches must retain their behavior when API metadata and HTML differ.
const enriched = splitLinkCard(wallCard('src="/reef.jpg"'), { url: article, title: 'API title' });
assert.equal(enriched.preview?.title, 'API title');
assert.equal(enriched.preview?.image, 'https://www.example.org/reef.jpg');
const different = splitLinkCard(wallCard('src="/reef.jpg"'), { url: 'https://other.example.org/story', title: 'Other article' });
assert.equal(different.preview?.url, 'https://other.example.org/story');
assert.equal(different.preview?.image, undefined);
assert.equal(different.body, '');
const blockedCard = wallCard('').replace('>Coral<', '>Just a moment...<');
assert.equal(splitLinkCard(blockedCard).preview, null);
assert.equal(editablePostText(blockedCard), article);
assert.equal(editablePostText(`<p>${article}-longer</p>` + wallCard('')), `${article}-longer\n\n${article}`);
assert.equal(editablePostText(`<p>${article}.</p>` + wallCard('')), `${article}.`);
assert.equal(splitLinkCard(wallCard('src="/reef.jpg"').replace('class="youzify-wall-link-content"', 'class=youzify-wall-link-content')).preview?.image,
  'https://www.example.org/reef.jpg');

const savedFetch = globalThis.fetch;
try {
  globalThis.fetch = async () => {
    const response = new Response('<meta property="og:image" content="images/reef.jpg">', {
      headers: { 'content-type': 'text/html' },
    });
    Object.defineProperty(response, 'url', { value: 'https://publisher.example.org/redirected/story/' });
    return response;
  };
  const redirectUrl = 'https://short.example.org/reef';
  const redirected = await fetchOpenGraphPreview(redirectUrl);
  assert.equal(redirected?.url, redirectUrl);
  assert.equal(redirected?.image, 'https://publisher.example.org/redirected/story/images/reef.jpg');
  globalThis.fetch = async () => new Response(html, { headers: { 'content-type': 'application/json' } });
  assert.equal(await fetchOpenGraphPreview('https://publisher.example.org/not-html'), null);
} finally {
  globalThis.fetch = savedFetch;
}

}
