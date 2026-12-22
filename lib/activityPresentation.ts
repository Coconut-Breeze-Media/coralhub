import type { BPActivity, BPActivityComments } from '../types';

/** Absolute dates keep old and shared activity unambiguous across years. */
export function formatActivityDate(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'Date unavailable';
  const day = date.getDate();
  const month = date.toLocaleDateString('en-GB', { month: 'short' });
  const time = date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return `${day} ${month} ${date.getFullYear()}, ${time}`;
}

export function countActivityComments(comments: BPActivityComments | undefined): number {
  if (!comments || typeof comments !== 'object') return 0;
  const items = Array.isArray(comments) ? comments : Object.values(comments);
  return items.reduce(
    (total, comment) => total + (comment.id ? 1 : 0) + countActivityComments(comment.comments),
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
  const reported = Number.isFinite(preferred)
    ? preferred
    : Number.isFinite(legacy)
      ? legacy
      : 0;
  // Some servers report only root comments even with a complete threaded tree.
  // A partial tree must not reduce a larger server total, either.
  const count = Math.max(0, reported, countActivityComments(activity.comments));

  return activity.comment_count === count ? activity : { ...activity, comment_count: count };
}

/** Apply a freshly loaded thread to all supported activity cache shapes. */
export function reconcileActivityComments<T>(data: T, postId: number, comments: BPActivityComments): T {
  if (Array.isArray(data)) {
    return data.map((item) => reconcileActivityComments(item, postId, comments)) as T;
  }
  if (!data || typeof data !== 'object') return data;
  const record = data as Record<string, unknown>;
  if (record.id === postId) {
    const count = countActivityComments(comments);
    return { ...data, comments, comment_count: count, comments_count: count };
  }
  if (Array.isArray(record.pages)) {
    return { ...data, pages: reconcileActivityComments(record.pages, postId, comments) };
  }
  if (Array.isArray(record.activities)) {
    return { ...data, activities: reconcileActivityComments(record.activities, postId, comments) };
  }
  return data;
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
