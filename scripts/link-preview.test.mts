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
