import assert from 'node:assert/strict';
import { parseOpenGraph, splitLinkCard, fetchOpenGraphPreview, editablePostText } from '../lib/linkPreview.ts';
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
    return new Response(html);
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
