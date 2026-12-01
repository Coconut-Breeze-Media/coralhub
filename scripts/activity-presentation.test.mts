import assert from 'node:assert/strict';
import { dedupeActivitiesById, normalizeActivityCommentCount } from '../lib/activityPresentation.ts';
import type { BPActivity } from '../types/index.ts';

const base = {
  id: 1,
  primary_item_id: 0,
  secondary_item_id: 0,
  user_id: 2,
  link: 'https://example.com/activity/1',
  component: 'groups',
  type: 'activity_update',
  title: '',
  content: '',
  date: '2026-12-01T12:00:00',
  date_gmt: '2026-12-01T17:00:00',
} satisfies BPActivity;

assert.equal(normalizeActivityCommentCount({ ...base, comment_count: 3 }).comment_count, 3);
assert.equal(normalizeActivityCommentCount({ ...base, comments_count: 2 }).comment_count, 2);
assert.equal(
  normalizeActivityCommentCount({
    ...base,
    comments: [{ id: 10, comments: [{ id: 11 }] }, { id: 12 }],
  }).comment_count,
  3
);
assert.equal(normalizeActivityCommentCount(base).comment_count, 0);

assert.deepEqual(
  dedupeActivitiesById([
    { ...base, id: 3 },
    { ...base, id: 2 },
    { ...base, id: 2 },
    { ...base, id: 1 },
  ]).map((activity) => activity.id),
  [3, 2, 1]
);

console.log('ok - activity presentation');
