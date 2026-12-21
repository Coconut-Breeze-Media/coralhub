import type { BPActivity, BPActivityComment } from '../types';

/** Absolute dates keep old and shared activity unambiguous across years. */
export function formatActivityDate(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'Date unavailable';
  const day = date.getDate();
  const month = date.toLocaleDateString('en-GB', { month: 'short' });
  const time = date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return `${day} ${month} ${date.getFullYear()}, ${time}`;
}

function countCommentTree(comments: BPActivityComment[] | undefined): number {
  if (!Array.isArray(comments)) return 0;
  return comments.reduce(
    (total, comment) => total + 1 + countCommentTree(comment.comments),
    0
  );
}

/**
 * Normalize the comment total across BuddyPress core, the custom endpoint,
 * and responses that only contain a threaded comment tree.
 */
export function normalizeActivityCommentCount(activity: BPActivity): BPActivity {
  const preferred = activity.comment_count == null ? Number.NaN : Number(activity.comment_count);
  const legacy = activity.comments_count == null ? Number.NaN : Number(activity.comments_count);
  const count = Number.isFinite(preferred)
    ? preferred
    : Number.isFinite(legacy)
      ? legacy
      : countCommentTree(activity.comments);

  return activity.comment_count === count ? activity : { ...activity, comment_count: count };
}

/** Preserve server order while removing offset-pagination overlap. */
export function dedupeActivitiesById(activities: BPActivity[]): BPActivity[] {
  const seen = new Set<number>();
  return activities.filter((activity) => {
    if (seen.has(activity.id)) return false;
    seen.add(activity.id);
    return true;
  });
}
