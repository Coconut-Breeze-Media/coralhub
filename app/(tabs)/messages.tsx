import { useEffect, useMemo, useState } from 'react';
import {
  Text,
  FlatList,
  Pressable,
  View,
  ScrollView,
  RefreshControl,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';

import { useAuth } from '../../lib/auth';
import { useConversations, useDeleteConversation } from '../../hooks/useMessages';
import {
  dedupeConversationSummaries,
  extractConversationParticipantNames,
  formatConversationTitle,
  getConversationPreview,
  getMessageTextValue,
} from '../../lib/messagePresentation';
import type {
  BPConversationsResponse,
  BPConversationSummary,
  BPMessageText,
} from '../../types';
import { MessageNotice } from '../../components/MessageNotice';
import DeleteConversationModal from '../../components/DeleteConversationModal';
import { getCurrentUserUnreadCount } from '../../lib/messageNotifications';

function stripMarkdown(value: string): string {
  return value
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/(^|[\s(])\*([^*]+)\*(?=[\s).,!?:;]|$)/g, '$1$2')
    .replace(/(^|[\s(])_([^_]+)_(?=[\s).,!?:;]|$)/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim();
}

// Safety cap only — the visible truncation is done by `numberOfLines` on the
// <Text>, so the preview fills exactly the width the card already has.
function truncatePreview(value: string, maxLength = 140): string {
  if (value.length <= maxLength) return value;

  return `${value.slice(0, maxLength).trimEnd()}...`;
}

function getPreviewText(value?: string | BPMessageText): string {
  const normalizedText = getMessageTextValue(value);
  if (!normalizedText) return '';

  return truncatePreview(stripMarkdown(normalizedText));
}

function getConversationItems(
  data: BPConversationsResponse | undefined
): BPConversationSummary[] {
  const rawItems = Array.isArray(data)
    ? data
    : !data
      ? []
      : Array.isArray(data.threads)
        ? data.threads
        : Array.isArray(data.messages)
          ? data.messages
          : Array.isArray(data.items)
            ? data.items
            : [];

  return rawItems.filter(
    (item): item is BPConversationSummary =>
      !!item && typeof item === 'object' && !Array.isArray(item)
  );
}

function getInitial(value: string): string {
  const safeValue = value.trim();
  return safeValue ? safeValue[0].toUpperCase() : 'C';
}

function toNumberOrNull(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

function StateCard({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: React.ReactNode;
}) {
  return (
    <View
      style={{
        borderWidth: 1,
        borderColor: '#e2e8f0',
        borderRadius: 18,
        padding: 18,
        backgroundColor: '#ffffff',
        alignItems: 'center',
      }}
    >
      <View
        style={{
          width: 48,
          height: 48,
          borderRadius: 24,
          backgroundColor: '#e0f2fe',
          alignItems: 'center',
          justifyContent: 'center',
          marginBottom: 12,
        }}
      >
        <Text style={{ fontSize: 20, fontWeight: '700', color: '#0369a1' }}>M</Text>
      </View>

      <Text
        style={{
          fontSize: 18,
          fontWeight: '700',
          color: '#0f172a',
          marginBottom: 6,
          textAlign: 'center',
        }}
      >
        {title}
      </Text>

      <Text
        style={{
          color: '#64748b',
          textAlign: 'center',
          lineHeight: 20,
        }}
      >
        {description}
      </Text>

      {children}
    </View>
  );
}

export default function MessagesScreen() {
  const { sent, deleted } = useLocalSearchParams<{
    sent?: string | string[];
    deleted?: string | string[];
  }>();
  const { token, userId, profile } = useAuth();
  const { data, isLoading, isRefetching, error, refetch } = useConversations(token);
  const deleteConversationMutation = useDeleteConversation(token);
  const [showSentNotice, setShowSentNotice] = useState(false);
  const [showDeletedNotice, setShowDeletedNotice] = useState(false);
  const [deleteErrorMessage, setDeleteErrorMessage] = useState('');
  const [threadPendingDelete, setThreadPendingDelete] = useState<number | null>(null);

  const conversations = useMemo(() => dedupeConversationSummaries(getConversationItems(data), {
    excludeNames: [profile?.user_display_name],
    excludeUserIds: [userId],
  }), [data, profile?.user_display_name, userId]);
  const isRefreshing = isRefetching && !isLoading;
  const sentValue = Array.isArray(sent) ? sent[0] : sent;
  const deletedValue = Array.isArray(deleted) ? deleted[0] : deleted;
  const deletingThreadId = deleteConversationMutation.isPending
    ? deleteConversationMutation.variables ?? null
    : null;

  useEffect(() => {
    if (sentValue === '1') {
      setShowSentNotice(true);
    }
  }, [sentValue]);

  useEffect(() => {
    if (deletedValue === '1') {
      setShowDeletedNotice(true);
    }
  }, [deletedValue]);

  function handleDeleteConversation(threadId: number) {
    setDeleteErrorMessage('');
    setThreadPendingDelete(threadId);
  }

  function confirmDeleteConversation() {
    if (threadPendingDelete == null) return;

    deleteConversationMutation.mutate(threadPendingDelete, {
      onSuccess: () => {
        setThreadPendingDelete(null);
        setShowDeletedNotice(true);
        setDeleteErrorMessage('');
      },
      onError: (deleteError) => {
        setThreadPendingDelete(null);
        setDeleteErrorMessage(
          deleteError.message || 'Could not delete the conversation.'
        );
      },
    });
  }

  useEffect(() => {
    if (!data) return;
  }, [data, conversations]);

  return (
    <SafeAreaView style={{ flex: 1, padding: 16, backgroundColor: '#f8fafc' }}>
      <DeleteConversationModal
        visible={threadPendingDelete != null}
        isDeleting={deleteConversationMutation.isPending}
        onCancel={() => {
          if (!deleteConversationMutation.isPending) {
            setThreadPendingDelete(null);
          }
        }}
        onConfirm={confirmDeleteConversation}
      />

      <View
        style={{
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 16,
        }}
      >
        <Text style={{ fontSize: 24, fontWeight: '700' }}>My Messages</Text>

        <Pressable
          onPress={() => router.push({ pathname: '/messages/new', params: { composeSession: String(Date.now()) } })}
          style={{
            backgroundColor: '#0077b6',
            paddingHorizontal: 14,
            paddingVertical: 8,
            borderRadius: 999,
          }}
        >
          <Text style={{ color: 'white', fontWeight: '700' }}>New</Text>
        </Pressable>
      </View>

      {showSentNotice && (
        <MessageNotice
          tone="success"
          title="Message sent"
          description="Your conversation was created and your inbox has been refreshed."
          onDismiss={() => {
            setShowSentNotice(false);
            router.setParams({ sent: undefined });
          }}
        />
      )}

      {showDeletedNotice && (
        <MessageNotice
          tone="success"
          title="Conversation deleted"
          description="The conversation was removed from your inbox."
          onDismiss={() => {
            setShowDeletedNotice(false);
            router.setParams({ deleted: undefined });
          }}
        />
      )}

      {!!deleteErrorMessage && (
        <MessageNotice
          tone="error"
          title="Could not delete conversation"
          description={deleteErrorMessage}
          onDismiss={() => setDeleteErrorMessage('')}
        />
      )}

      {isLoading && (
        <View style={{ flex: 1, justifyContent: 'center' }}>
          <StateCard
            title="Loading conversations"
            description="Pulling in your latest private messages."
          >
            <ActivityIndicator
              size="small"
              color="#0284c7"
              style={{ marginTop: 14 }}
            />
          </StateCard>
        </View>
      )}

      {error && (
        <ScrollView
          contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={() => {
                void refetch();
              }}
            />
          }
        >
          <StateCard
            title="Could not load messages"
            description="Pull down to try again, or check your connection and come back in a moment."
          >
            <Pressable
              onPress={() => {
                void refetch();
              }}
              style={{
                marginTop: 14,
                backgroundColor: '#0077b6',
                paddingHorizontal: 16,
                paddingVertical: 10,
                borderRadius: 10,
              }}
            >
              <Text style={{ color: '#ffffff', fontWeight: '700' }}>Try Again</Text>
            </Pressable>
          </StateCard>
        </ScrollView>
      )}

      {!isLoading && !error && conversations.length === 0 && (
        <ScrollView
          contentContainerStyle={{
            flexGrow: 1,
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
          }}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={() => {
                void refetch();
              }}
            />
          }
        >
          <StateCard
            title="No conversations yet"
            description="Start a private message with another member when you're ready."
          >
            <Pressable
              onPress={() => router.push({ pathname: '/messages/new', params: { composeSession: String(Date.now()) } })}
              style={{
                backgroundColor: '#0077b6',
                paddingHorizontal: 16,
                paddingVertical: 10,
                borderRadius: 10,
                marginTop: 14,
              }}
            >
              <Text style={{ color: 'white', fontWeight: '700' }}>
                Start Message
              </Text>
            </Pressable>
          </StateCard>
        </ScrollView>
      )}

      {conversations.length > 0 && (
        <FlatList
          data={conversations}
          contentContainerStyle={{ paddingBottom: 8 }}
          refreshing={isRefreshing}
          onRefresh={() => {
            void refetch();
          }}
          keyExtractor={(item, index) =>
            String(item.id ?? item.thread_id ?? index)
          }
          renderItem={({ item, index }) => {
            const threadId = toNumberOrNull(item.id ?? item.thread_id);
            const participantNames = extractConversationParticipantNames(item, {
              excludeNames: [profile?.user_display_name],
              excludeUserIds: [userId],
            });
            const title = formatConversationTitle(
              participantNames,
              item.subject,
              'Conversation'
            );
            const lastMessage = getConversationPreview(item);
            const previewBody = getPreviewText(lastMessage.text);
            const isOwnLastMessage =
              userId != null &&
              lastMessage.senderId != null &&
              lastMessage.senderId === userId;
            const preview = previewBody
              ? isOwnLastMessage
                ? `You: ${previewBody}`
                : previewBody
              : 'Open conversation';
            const unreadCount = getCurrentUserUnreadCount(item, userId);
            const isDeleting = deletingThreadId === threadId;

            return (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  padding: 14,
                  borderWidth: 1,
                  borderColor: '#e2e8f0',
                  borderRadius: 16,
                  marginBottom: 12,
                  backgroundColor: '#ffffff',
                  shadowColor: '#0f172a',
                  shadowOpacity: 0.05,
                  shadowRadius: 8,
                  shadowOffset: { width: 0, height: 3 },
                  elevation: 1,
                }}
              >
                <Pressable
                  onPress={() => {
                    if (threadId != null) {
                      router.push(`/messages/${threadId}`);
                      return;
                    }

                    router.push(
                      `/messages/${String(item.id ?? item.thread_id ?? index)}`
                    );
                  }}
                  disabled={isDeleting}
                  style={{
                    flex: 1,
                    flexDirection: 'row',
                    alignItems: 'center',
                    minWidth: 0,
                    opacity: isDeleting ? 0.6 : 1,
                  }}
                >
                  <View
                    style={{
                      width: 44,
                      height: 44,
                      borderRadius: 22,
                      backgroundColor: '#e0f2fe',
                      alignItems: 'center',
                      justifyContent: 'center',
                      marginRight: 12,
                    }}
                  >
                    <Text style={{ fontSize: 18, fontWeight: '700', color: '#0369a1' }}>
                      {getInitial(title)}
                    </Text>
                  </View>

                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text
                      numberOfLines={1}
                      style={{
                        fontWeight: '700',
                        marginBottom: 4,
                        color: '#0f172a',
                      }}
                    >
                      {title}
                    </Text>

                    <Text
                      numberOfLines={1}
                      ellipsizeMode="tail"
                      style={{
                        color: '#64748b',
                        lineHeight: 19,
                      }}
                    >
                      {preview}
                    </Text>
                  </View>
                </Pressable>

                <View style={{ marginLeft: 12, alignItems: 'flex-end' }}>
                  {unreadCount > 0 && (
                    <View
                      style={{
                        minWidth: 22,
                        height: 22,
                        paddingHorizontal: 6,
                        borderRadius: 11,
                        backgroundColor: '#0284c7',
                        alignItems: 'center',
                        justifyContent: 'center',
                        marginBottom: threadId != null ? 10 : 0,
                      }}
                    >
                      <Text
                        style={{
                          color: '#ffffff',
                          fontSize: 12,
                          fontWeight: '700',
                        }}
                      >
                        {unreadCount}
                      </Text>
                    </View>
                  )}

                  {threadId != null && (
                    <Pressable
                      onPress={() => handleDeleteConversation(threadId)}
                      disabled={isDeleting}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel={`Delete conversation ${title}`}
                      style={{
                        width: 34,
                        height: 34,
                        borderRadius: 17,
                        borderWidth: 1,
                        borderColor: '#fecaca',
                        backgroundColor: isDeleting ? '#fef2f2' : '#fff5f5',
                        alignItems: 'center',
                        justifyContent: 'center',
                        opacity: isDeleting ? 0.65 : 1,
                      }}
                    >
                      <Ionicons
                        name={isDeleting ? 'hourglass-outline' : 'trash-outline'}
                        size={17}
                        color="#dc2626"
                      />
                    </Pressable>
                  )}
                </View>
              </View>
            );
          }}
        />
      )}
    </SafeAreaView>
  );
}
