import assert from 'node:assert/strict';
import { countActivityComments, dedupeActivitiesById, normalizeActivityCommentCount, reconcileActivityComments } from '../lib/activityPresentation.ts';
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

// The feed may report two roots while the panel includes a third, nested reply.
const thread = [{ id: 10, comments: [{ id: 11 }] }, { id: 12 }];
assert.equal(normalizeActivityCommentCount({ ...base, comment_count: 2, comments: thread }).comment_count, 3);
assert.equal(normalizeActivityCommentCount({ ...base, comments_count: 2, comments: thread }).comment_count, 3);
assert.equal(normalizeActivityCommentCount({ ...base, comment_count: 10, comments: thread }).comment_count, 10);
assert.equal(normalizeActivityCommentCount({ ...base, comment_count: -1 }).comment_count, 0);
const keyed = { '10': { id: 10, comments: { '11': { id: 11, comments: [{ id: 13 }] } } }, '12': { id: 12 } };
assert.equal(countActivityComments(keyed), 4);
assert.equal(countActivityComments([{ comments: thread }]), 3);

// Loading or mutating a full thread repairs every cached form, including deletes.
const post = { ...base, comment_count: 2, comments_count: 2 };
const other = { ...base, id: 99, comment_count: 7 };
const page = { activities: [post, other], total: 2, pages: 1 };
const infinite = { pages: [page], pageParams: [1] };
const repaired = reconcileActivityComments(infinite, base.id, thread);
assert.equal(repaired.pages[0].activities[0].comment_count, 3);
assert.deepEqual(repaired.pageParams, [1]);
assert.equal(repaired.pages[0].total, 2);
assert.equal(repaired.pages[0].activities[1], other);
assert.equal(reconcileActivityComments(page, base.id, thread).activities[0].comment_count, 3);
assert.equal(reconcileActivityComments([post], base.id, thread)[0].comment_count, 3);
assert.equal(reconcileActivityComments(post, base.id, thread).comment_count, 3);
const deleted = reconcileActivityComments(repaired, base.id, []);
const afterDelete = deleted.pages[0].activities[0];
assert.equal(afterDelete.comments_count, 0);
assert.equal(normalizeActivityCommentCount(afterDelete).comment_count, 0);
assert.equal(reconcileActivityComments(undefined, base.id, thread), undefined);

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

const { formatActivityDate } = await import('../lib/activityPresentation.ts');
assert.equal(formatActivityDate('invalid'), 'Date unavailable');
assert.equal(formatActivityDate('2025-11-19T07:13:00'), '19 Nov 2025, 7:13 AM');
assert.equal(formatActivityDate('2026-11-19T19:13:00'), '19 Nov 2026, 7:13 PM');
