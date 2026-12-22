// hooks/useActivity.ts
import { useMutation, useQuery, useQueryClient, useInfiniteQuery } from '@tanstack/react-query';
import type { QueryClient, InfiniteData } from '@tanstack/react-query';
import {
  getActivityFeed,
  getActivityById,
  createPost,
  createYouzifyPhotoPost,
  createYouzifyGroupPhotoPost,
  createGroupPost,
  updatePost,
  likePost,
  unlikePost,
  sharePost,
  deletePost,
  getPostComments,
  createComment,
  updateComment,
  deleteComment,
  searchUsers,
} from '../lib/api';
import type { UserSearchResult } from '../lib/api';
import { encodeEmojiEntities } from '../lib/postContent';
import { reconcileActivityComments } from '../lib/activityPresentation';
import type {
  BPActivity,
  CreateActivityPayload,
  ActivityFeedResponse,
} from '../types';

type ActivityInfiniteData = {
  pages: ActivityFeedResponse[];
  pageParams: unknown[];
};

function prependActivityToInfiniteData(
  previous: ActivityInfiniteData | undefined,
  activity: BPActivity
): ActivityInfiniteData | undefined {
  if (!previous?.pages?.length || !activity?.id) return previous;

  return {
    ...previous,
    pages: previous.pages.map((page, index) =>
      index === 0
        ? {
            ...page,
            total: page.total + (page.activities.some((item) => item.id === activity.id) ? 0 : 1),
            activities: [activity, ...page.activities.filter((item) => item.id !== activity.id)],
          }
        : page
    ),
  };
}

function prependActivityToGroupData(previous: any, activity: BPActivity) {
  if (!activity?.id) return previous;
  if (previous?.pages?.length) {
    return {
      ...previous,
      pages: previous.pages.map((page: ActivityFeedResponse, index: number) =>
        index === 0
          ? {
              ...page,
              total: typeof page.total === 'number'
                ? page.total + (page.activities.some((item) => item.id === activity.id) ? 0 : 1)
                : page.total,
              activities: [activity, ...page.activities.filter((item) => item.id !== activity.id)],
            }
          : page
      ),
    };
  }

  if (previous?.activities) {
    return {
      ...previous,
      total: typeof previous.total === 'number'
        ? previous.total + (previous.activities.some((item: BPActivity) => item.id === activity.id) ? 0 : 1)
        : previous.total,
      activities: [activity, ...previous.activities.filter((item: BPActivity) => item.id !== activity.id)],
    };
  }

  return previous;
}

/**
 * Hook to fetch activity feed with infinite scroll/pagination
 * @param token - JWT authentication token
 * @param scope - 'just-me' for user's posts, 'friends' for friends' posts, 'groups' for groups posts, or undefined for all
 * @param userId - Filter by specific user ID
 */
export function useActivityFeed(
  token: string | null,
  scope?: 'just-me' | 'friends' | 'groups',
  userId?: number,
  enabled: boolean = true
) {
  return useInfiniteQuery({
    queryKey: ['activity', 'feed', scope || 'all', userId || 'all'] as const,
    queryFn: async ({ pageParam = 1 }) => {
      if (!token) throw new Error('No authentication token');
      return getActivityFeed(token, { 
        scope, 
        user_id: userId, 
        page: pageParam,
        per_page: 20,
        component: 'activity' // Only fetch activities with component 'activity'
      });
    },
    enabled: !!token && enabled,
    // Activity changes both in the app and on the website, so never treat a
    // feed as fresh for minutes. Active screens poll lightly and also refresh
    // on return to the app, which keeps edits and emoji removals in sync.
    staleTime: 0,
    gcTime: 10 * 60 * 1000,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    refetchInterval: 30 * 1000,
    refetchIntervalInBackground: false,
    initialPageParam: 1,
    getNextPageParam: (lastPage, allPages) => {
      // Check if there are more pages
      const currentPage = allPages.length;
      if (currentPage < lastPage.pages) {
        return currentPage + 1;
      }
      return undefined; // No more pages
    },
  });
}


/**
 * Remove an activity from every cached feed after the server reports it no
 * longer exists (404). Covers the infinite News Feed / My Posts queries and the
 * per-group activity queries so the UI drops the post without a full refetch.
 */
export function removeActivityFromCache(queryClient: QueryClient, activityId: number) {
  queryClient.setQueriesData<InfiniteData<ActivityFeedResponse>>(
    { queryKey: ['activity', 'feed'] },
    (old) => {
      if (!old || !Array.isArray(old.pages)) return old;
      let changed = false;
      const pages = old.pages.map((page) => {
        if (!page || !Array.isArray(page.activities)) return page;
        const activities = page.activities.filter((a) => a.id !== activityId);
        if (activities.length !== page.activities.length) changed = true;
        return { ...page, activities };
      });
      return changed ? { ...old, pages } : old;
    }
  );

  queryClient.setQueriesData<ActivityFeedResponse>(
    { queryKey: ['groups', 'activity'] },
    (old) => {
      if (!old || !Array.isArray(old.activities)) return old;
      const activities = old.activities.filter((a) => a.id !== activityId);
      return activities.length === old.activities.length ? old : { ...old, activities };
    }
  );

  queryClient.removeQueries({ queryKey: ['activity', 'detail', activityId] });
}

/** True when an API error means the post was deleted on the server. */
function isNotFoundError(error: unknown): boolean {
  return (error as { status?: number } | null)?.status === 404;
}

/**
 * Hook to fetch a single activity by ID.
 * Used for shared posts so the app renders the original activity directly
 * instead of relying on BuddyPress' rendered share embed.
 */
export function useActivityById(token: string | null, activityId: number | null | undefined) {
  return useQuery<BPActivity>({
    queryKey: ['activity', 'detail', activityId] as const,
    queryFn: async () => {
      if (!token) throw new Error('No authentication token');
      if (!activityId) throw new Error('No activity ID provided');
      return getActivityById(activityId, token);
    },
    enabled: !!token && !!activityId,
    staleTime: 0,
    gcTime: 10 * 60 * 1000,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    refetchInterval: 30 * 1000,
    refetchIntervalInBackground: false,
  });
}

/**
 * Hook to create a new post
 * @param token - JWT authentication token
 */
export function useCreatePost(token: string | null) {
  const queryClient = useQueryClient();
  
  return useMutation({
    mutationFn: async (payload: CreateActivityPayload & { imageUris?: string[]; requestId?: string }) => {
      if (!token) throw new Error('No authentication token');
      if (payload.imageUris?.length) {
        if (!payload.requestId) throw new Error('Missing request ID');
        return createYouzifyPhotoPost(token, encodeEmojiEntities(payload.content), payload.imageUris, payload.requestId);
      }
      return createPost(token, { ...payload, content: encodeEmojiEntities(payload.content) });
    },
    onSuccess: (activity) => {
      if (!activity?.id) {
        // Unexpected response shape — never put it in the feed cache, just
        // reload the feeds from the server.
        queryClient.invalidateQueries({ queryKey: ['activity'], refetchType: 'active' });
        return;
      }

      // The server has accepted the post, so put that returned activity in all
      // relevant in-memory feeds immediately. This covers "My Posts" even if
      // that tab is currently inactive, rather than waiting for its cache TTL.
      const matchingFeedEntries = queryClient.getQueriesData<ActivityInfiniteData>({
        queryKey: ['activity', 'feed'],
      });
      let hasMyPostsCache = false;

      matchingFeedEntries.forEach(([key, previous]) => {
        const [, , scope, cachedUserId] = key as [string, string, string, string | number];
        const includesAuthor = cachedUserId === 'all' || Number(cachedUserId) === Number(activity.user_id);
        if (scope === 'groups' || !includesAuthor) return;
        if (Number(cachedUserId) === Number(activity.user_id)) hasMyPostsCache = true;
        queryClient.setQueryData(key, prependActivityToInfiniteData(previous, activity));
      });

      if (!hasMyPostsCache && activity.user_id) {
        queryClient.setQueryData<ActivityInfiniteData>(
          ['activity', 'feed', 'all', activity.user_id],
          {
            pages: [{ activities: [activity], total: 1, pages: 1 }],
            pageParams: [1],
          }
        );
      }

      // Reconcile active views with WordPress right away. The optimistic cache
      // insert above prevents any visual delay while that request is in flight.
      queryClient.invalidateQueries({ queryKey: ['activity'], refetchType: 'active' });
      queryClient.invalidateQueries({ queryKey: ['profile', 'activity'] });
    },
  });
}

/**
 * Hook to like/unlike a post
 * @param token - JWT authentication token
 */
export function useLikePost(token: string | null) {
  const queryClient = useQueryClient();

  const toggleActivity = (activity: BPActivity, activityId: number, nextFavorited: boolean): BPActivity => {
    if (activity.id !== activityId) return activity;
    const currentCount = activity.favorite_count || 0;
    return {
      ...activity,
      favorited: nextFavorited,
      favorite_count: Math.max(0, currentCount + (nextFavorited ? 1 : -1)),
    };
  };

  return useMutation({
    mutationFn: async ({ activityId, isLiked }: { activityId: number; isLiked: boolean }) => {
      if (!token) throw new Error('No authentication token');

      if (isLiked) {
        return unlikePost(activityId, token);
      } else {
        return likePost(activityId, token);
      }
    },
    onMutate: async ({ activityId, isLiked }) => {
      const nextFavorited = !isLiked;
      await queryClient.cancelQueries({ queryKey: ['activity'] });
      await queryClient.cancelQueries({ queryKey: ['groups', 'activity'] });

      const previousQueries = [
        ...queryClient.getQueriesData<unknown>({ queryKey: ['activity'] }),
        ...queryClient.getQueriesData<unknown>({ queryKey: ['groups', 'activity'] }),
      ];

      // Main feed / "My Posts" (infinite query: { pages: [...] })
      queryClient.setQueriesData<{ pages: ActivityFeedResponse[] } | undefined>(
        { queryKey: ['activity', 'feed'] },
        (old) => {
          if (!old?.pages) return old;
          return {
            ...old,
            pages: old.pages.map((page) => ({
              ...page,
              activities: page.activities.map((activity) =>
                toggleActivity(activity, activityId, nextFavorited)
              ),
            })),
          };
        }
      );

      queryClient.setQueriesData<BPActivity | undefined>(
        { queryKey: ['activity', 'detail', activityId] },
        (old) => (old ? toggleActivity(old, activityId, nextFavorited) : old)
      );

      // Groups tab: both the single-page ({ activities: [...] }) and the
      // infinite-scroll group-detail feed ({ pages: [{ activities: [...] }] })
      // share the ['groups', 'activity'] key prefix.
      queryClient.setQueriesData<any>({ queryKey: ['groups', 'activity'] }, (old: any) => {
        if (old?.pages) {
          return {
            ...old,
            pages: old.pages.map((page: ActivityFeedResponse) => ({
              ...page,
              activities: page.activities.map((activity) =>
                toggleActivity(activity, activityId, nextFavorited)
              ),
            })),
          };
        }
        if (old?.activities) {
          return {
            ...old,
            activities: old.activities.map((activity: BPActivity) =>
              toggleActivity(activity, activityId, nextFavorited)
            ),
          };
        }
        return old;
      });

      return { previousQueries };
    },
    onError: (err, { activityId }, context) => {
      if (isNotFoundError(err)) {
        // Post was removed on the website — drop it locally instead of rolling back.
        removeActivityFromCache(queryClient, activityId);
        queryClient.invalidateQueries({ queryKey: ['activity'] });
        return;
      }
      // Roll back the optimistic update if the request failed
      context?.previousQueries?.forEach(([key, data]) => {
        queryClient.setQueryData(key, data);
      });
    },
    onSettled: () => {
      // Mark stale without forcing an immediate refetch of the whole feed;
      // the optimistic value already reflects the change.
      queryClient.invalidateQueries({ queryKey: ['activity'], refetchType: 'none' });
      queryClient.invalidateQueries({ queryKey: ['groups', 'activity'], refetchType: 'none' });
    },
  });
}

/**
 * Hook to share a post
 * @param token - JWT authentication token
 */
export function useSharePost(token: string | null) {
  const queryClient = useQueryClient();
  
  return useMutation({
    mutationFn: async ({
      activityId,
      postUrl,
      content,
      groupId,
    }: {
      activityId: number;
      postUrl: string;
      content?: string;
      groupId?: number;
    }) => {
      if (!token) throw new Error('No authentication token');
      return sharePost(
        activityId,
        postUrl,
        token,
        content ? encodeEmojiEntities(content) : content,
        groupId
      );
    },
    onSuccess: (activity, { groupId }) => {
      if (activity?.id && groupId) {
        queryClient.getQueriesData<any>({ queryKey: ['groups', 'activity'] }).forEach(([key, previous]) => {
          const keyParts = key as Array<string | number>;
          const isSpecificGroup = Number(keyParts[2]) === groupId || Number(keyParts[3]) === groupId;
          const isAllGroupsFeed = keyParts[2] === 'all' && String(keyParts[3]).split(',').includes(String(groupId));
          if (isSpecificGroup || isAllGroupsFeed) {
            queryClient.setQueryData(key, prependActivityToGroupData(previous, activity));
          }
        });
      } else if (activity?.id) {
        queryClient.setQueriesData<ActivityInfiniteData | undefined>(
          { queryKey: ['activity', 'feed'] },
          (previous) => prependActivityToInfiniteData(previous, activity)
        );
      }
      // Reconcile the open feed only. The prepend above is what the user sees.
      queryClient.invalidateQueries({ queryKey: ['activity'], refetchType: 'active' });
      queryClient.invalidateQueries({ queryKey: ['profile', 'activity'] });
      if (groupId) {
        queryClient.invalidateQueries({ queryKey: ['groups', 'activity'], refetchType: 'active' });
        queryClient.invalidateQueries({ queryKey: ['groups', 'detail', groupId] });
      }
    },
    onError: (error, { activityId }) => {
      if (isNotFoundError(error)) {
        removeActivityFromCache(queryClient, activityId);
        queryClient.invalidateQueries({ queryKey: ['activity'] });
      }
    },
  });
}

/**
 * Hook to delete a post
 * @param token - JWT authentication token
 */
export function useDeletePost(token: string | null) {
  const queryClient = useQueryClient();

  const removeActivity = (list: BPActivity[], activityId: number) =>
    list.filter((activity) => activity.id !== activityId);

  return useMutation({
    mutationFn: async (activityId: number) => {
      if (!token) throw new Error('No authentication token');
      // Delete all comments for this post first, then delete the post itself
      try {
        const comments = await getPostComments(activityId, token);
        if (comments.length > 0) {
          await Promise.all(comments.map((c) => deleteComment(c.id, token)));
        }
      } catch {
        // If comment cleanup fails (no comments, permissions, etc.) still delete the post
      }
      return deletePost(activityId, token);
    },
    onMutate: async (activityId) => {
      await queryClient.cancelQueries({ queryKey: ['activity'] });
      await queryClient.cancelQueries({ queryKey: ['groups', 'activity'] });

      const previousQueries = [
        ...queryClient.getQueriesData<unknown>({ queryKey: ['activity'] }),
        ...queryClient.getQueriesData<unknown>({ queryKey: ['groups', 'activity'] }),
      ];

      // Main feed / "My Posts" (infinite query: { pages: [...] })
      queryClient.setQueriesData<{ pages: ActivityFeedResponse[] } | undefined>(
        { queryKey: ['activity', 'feed'] },
        (old) => {
          if (!old?.pages) return old;
          return {
            ...old,
            pages: old.pages.map((page) => ({
              ...page,
              activities: removeActivity(page.activities, activityId),
            })),
          };
        }
      );

      // Groups tab: single-page ({ activities: [...] }) and the infinite-scroll
      // group-detail feed ({ pages: [{ activities: [...] }] }) share this prefix.
      queryClient.setQueriesData<any>({ queryKey: ['groups', 'activity'] }, (old: any) => {
        if (old?.pages) {
          return {
            ...old,
            pages: old.pages.map((page: ActivityFeedResponse) => ({
              ...page,
              activities: removeActivity(page.activities, activityId),
            })),
          };
        }
        if (old?.activities) {
          return { ...old, activities: removeActivity(old.activities, activityId) };
        }
        return old;
      });

      return { previousQueries };
    },
    onError: (err, activityId, context) => {
      if (isNotFoundError(err)) {
        // Already gone on the server — drop it locally too instead of restoring it.
        removeActivityFromCache(queryClient, activityId);
        queryClient.removeQueries({ queryKey: ['comments', activityId] });
        queryClient.invalidateQueries({ queryKey: ['activity'] });
        return;
      }
      context?.previousQueries?.forEach(([key, data]) => {
        queryClient.setQueryData(key, data);
      });
    },
    onSuccess: (_data, activityId) => {
      queryClient.removeQueries({ queryKey: ['comments', activityId] });
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['activity'], refetchType: 'none' });
      queryClient.invalidateQueries({ queryKey: ['groups', 'activity'], refetchType: 'none' });
    },
  });
}

/**
 * Hook to update/edit a post
 * @param token - JWT authentication token
 */
export function useUpdatePost(token: string | null) {
  const queryClient = useQueryClient();
  
  return useMutation({
    mutationFn: async ({ 
      activityId, 
      content, 
      component, 
      primary_item_id 
    }: { 
      activityId: number; 
      content: string;
      component?: string;
      primary_item_id?: number;
    }) => {
      if (!token) throw new Error('No authentication token');
      return updatePost(activityId, encodeEmojiEntities(content), token, { component, primary_item_id });
    },
    onMutate: async ({ activityId, content }) => {
      await queryClient.cancelQueries({ queryKey: ['activity'] });
      await queryClient.cancelQueries({ queryKey: ['groups', 'activity'] });

      const previousQueries = [
        ...queryClient.getQueriesData<unknown>({ queryKey: ['activity'] }),
        ...queryClient.getQueriesData<unknown>({ queryKey: ['groups', 'activity'] }),
      ];

      const patch = (activity: BPActivity): BPActivity => {
        if (activity.id !== activityId) return activity;
        if (typeof activity.content === 'string') return { ...activity, content };
        return {
          ...activity,
          content: { ...activity.content, rendered: content, raw: content },
        };
      };

      queryClient.setQueriesData<{ pages: ActivityFeedResponse[] } | undefined>(
        { queryKey: ['activity', 'feed'] },
        (old) => {
          if (!old?.pages) return old;
          return {
            ...old,
            pages: old.pages.map((page) => ({
              ...page,
              activities: page.activities.map(patch),
            })),
          };
        }
      );

      queryClient.setQueriesData<BPActivity | undefined>(
        { queryKey: ['activity', 'detail', activityId] },
        (old) => (old ? patch(old) : old)
      );

      queryClient.setQueriesData<any>({ queryKey: ['groups', 'activity'] }, (old: any) => {
        if (old?.pages) {
          return {
            ...old,
            pages: old.pages.map((page: ActivityFeedResponse) => ({
              ...page,
              activities: page.activities.map(patch),
            })),
          };
        }
        if (old?.activities) {
          return { ...old, activities: old.activities.map(patch) };
        }
        return old;
      });

      return { previousQueries };
    },
    onError: (error, { activityId }, context) => {
      if (isNotFoundError(error)) {
        removeActivityFromCache(queryClient, activityId);
        queryClient.invalidateQueries({ queryKey: ['activity'] });
        return;
      }
      context?.previousQueries?.forEach(([key, data]) => {
        queryClient.setQueryData(key, data);
      });
    },
    onSuccess: () => {
      // Group post lists live under a separate query key prefix
      // (['groups','activity',...]) — invalidate those too so an edit made
      // from group-detail.tsx or the "All Groups" view is reflected there,
      // not just in the News Feed. Active views reconcile; the optimistic
      // patch above is what the user sees immediately.
      queryClient.invalidateQueries({ queryKey: ['activity'], refetchType: 'active' });
      queryClient.invalidateQueries({ queryKey: ['profile', 'activity'] });
      queryClient.invalidateQueries({ queryKey: ['groups', 'activity'], refetchType: 'active' });
    },
  });
}

/**
 * Hook to fetch comments for a post
 * @param token  - JWT authentication token
 * @param postId - Post/activity ID to fetch comments for (null = disabled)
 */
export function usePostComments(token: string | null, postId: number | null) {
  const queryClient = useQueryClient();
  return useQuery<BPActivity[]>({
    queryKey: ['comments', postId],
    queryFn: async () => {
      if (!token || !postId) throw new Error('Missing token or postId');
      const comments = await getPostComments(postId, token);
      // The panel's complete thread is also the source for visible post totals.
      // Store the tree, not only its size, so later normalization stays consistent.
      for (const queryKey of [['activity'], ['groups', 'activity'], ['profile', 'activity']]) {
        queryClient.setQueriesData({ queryKey }, (data: unknown) =>
          reconcileActivityComments(data, postId, comments)
        );
      }
      return comments;
    },
    enabled: !!token && !!postId,
    staleTime: 60 * 1000,
    gcTime: 5 * 60 * 1000,
    // A 404 means the post was removed on the website — no point retrying.
    retry: (count, error: any) => {
      if (error?.status === 404) return false;
      return count < 1;
    },
  });
}

/**
 * Hook to create a comment on a post
 * @param token - JWT authentication token
 */
export function useCreateComment(token: string | null) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      postId,
      content,
      parentCommentId,
    }: {
      postId: number;
      content: string;
      parentCommentId?: number;
    }) => {
      if (!token) throw new Error('No authentication token');
      return createComment(postId, encodeEmojiEntities(content), token, parentCommentId);
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['comments', variables.postId] });
    },
  });
}

/**
 * Hook to edit an existing comment — user must be author or admin
 * @param token - JWT authentication token
 */
export function useUpdateComment(token: string | null) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      commentId,
      content,
      postId,
      primaryItemId,
      secondaryItemId,
    }: {
      commentId: number;
      content: string;
      postId: number;
      primaryItemId?: number;
      secondaryItemId?: number;
    }) => {
      if (!token) throw new Error('No authentication token');
      return updateComment(commentId, encodeEmojiEntities(content), token, primaryItemId, secondaryItemId);
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['comments', variables.postId] });
    },
  });
}

/**
 * Hook to permanently delete a comment — user must be author or admin
 * @param token - JWT authentication token
 */
export function useDeleteComment(token: string | null) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ commentId, postId: _postId }: { commentId: number; postId: number }) => {
      if (!token) throw new Error('No authentication token');
      return deleteComment(commentId, token);
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['comments', variables.postId] });
    },
  });
}

/**
 * Hook to create a post in a group
 * @param token - JWT authentication token
 */
export function useCreateGroupPost(token: string | null) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ groupId, content, imageUris, requestId }: { groupId: number; content: string; imageUris?: string[]; requestId?: string }) => {
      if (!token) throw new Error('No authentication token');
      if (imageUris?.length) {
        if (!requestId) throw new Error('Missing request ID');
        return createYouzifyGroupPhotoPost(token, groupId, encodeEmojiEntities(content), imageUris, requestId);
      }
      return createGroupPost(groupId, encodeEmojiEntities(content), token);
    },
    onSuccess: (activity, { groupId }) => {
      queryClient.getQueriesData<any>({ queryKey: ['groups', 'activity'] }).forEach(([key, previous]) => {
        const keyParts = key as Array<string | number>;
        const isSpecificGroup = Number(keyParts[2]) === groupId || Number(keyParts[3]) === groupId;
        const isAllGroupsFeed = keyParts[2] === 'all' && String(keyParts[3]).split(',').includes(String(groupId));
        if (isSpecificGroup || isAllGroupsFeed) {
          queryClient.setQueryData(key, prependActivityToGroupData(previous, activity));
        }
      });
      queryClient.invalidateQueries({ queryKey: ['activity'], refetchType: 'active' });
      queryClient.invalidateQueries({ queryKey: ['profile', 'activity'] });
      queryClient.invalidateQueries({ queryKey: ['groups', 'activity'], refetchType: 'active' });
      queryClient.invalidateQueries({ queryKey: ['groups'] });
    },
  });
}

/**
 * Hook to search users by partial name for @mention autocomplete
 * @param token - JWT authentication token
 * @param query - Partial name/username to search (null = disabled)
 */
export function useSearchUsers(token: string | null, query: string | null) {
  return useQuery<UserSearchResult[]>({
    queryKey: ['users', 'search', query],
    queryFn: async () => {
      if (!token || !query) return [];
      return searchUsers(query, token);
    },
    enabled: !!token && !!query && query.length >= 1,
    staleTime: 2 * 60 * 1000,
    gcTime: 5 * 60 * 1000,
  });
}
