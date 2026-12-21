import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  BackHandler,
  Keyboard,
  KeyboardAvoidingView,
  NativeSyntheticEvent,
  Platform,
  ScrollView,
  Text,
  TextInput,
  TextInputKeyPressEventData,
  useWindowDimensions,
  FlatList,
  Pressable,
  View,
} from 'react-native';

import { SafeAreaView } from 'react-native-safe-area-context';
import { Tabs, useFocusEffect, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { ROUTES } from '../../../constants/navigation';
import { isMessageRecipient } from '../../../lib/messageRecipients';
import { goBackOrFallback, replaceTabRoute } from '../../../lib/tabNavigation';
import { useAuth } from '../../../lib/auth';
import { useMember, useMembersList } from '../../../hooks/useMembers';
import {
  useConversations,
  useReplyToThread,
  useSendMessage,
} from '../../../hooks/useMessages';
import type {
  BPMember,
  BPConversationSummary,
  BPConversationsResponse,
  BPMessageMutationResponse,
} from '../../../types';
import {
  applyComposerFormat,
  insertComposerText,
  MessageFormattingToolbar,
  type ComposerSelection,
} from '../../../components/MessageFormattingToolbar';
import { MessageEmojiPicker } from '../../../components/MessageEmojiPicker';
import { MessageNotice } from '../../../components/MessageNotice';
import {
  dedupeConversationSummaries,
  extractConversationParticipantNames,
  extractConversationParticipantUserIds,
  formatConversationTitle,
  getMessageTextValue,
} from '../../../lib/messagePresentation';

function getInitial(name: string): string {
  const safeName = name.trim();
  return safeName ? safeName[0].toUpperCase() : 'M';
}

function toNumberOrNull(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

function getCreatedThreadId(response: BPMessageMutationResponse): number | null {
  const payload: Record<string, unknown> | null = Array.isArray(response)
    ? response[0] && typeof response[0] === 'object'
      ? (response[0] as Record<string, unknown>)
      : null
    : response && typeof response === 'object'
      ? (response as Record<string, unknown>)
      : null;

  const threadId =
    toNumberOrNull(payload?.thread_id) ??
    toNumberOrNull(payload?.id);

  if (threadId != null) return threadId;

  const nestedThread = (payload as Record<string, unknown> | undefined)?.thread;
  if (!nestedThread || typeof nestedThread !== 'object') return null;

  const nestedRecord = nestedThread as Record<string, unknown>;
  return (
    toNumberOrNull(nestedRecord.thread_id) ??
    toNumberOrNull(nestedRecord.id)
  );
}

type ExistingDirectConversation = {
  threadId: number;
  title: string;
  participantName: string;
};

function normalizeLookupKey(value: string): string {
  return value.trim().toLocaleLowerCase();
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

function getMemberItems(data: unknown): BPMember[] {
  if (!Array.isArray(data)) return [];

  return data.filter(
    (item): item is BPMember =>
      !!item &&
      typeof item === 'object' &&
      !Array.isArray(item) &&
      typeof (item as BPMember).id === 'number' &&
      typeof (item as BPMember).name === 'string'
  );
}

type ComposerKeyPressEvent = NativeSyntheticEvent<
  TextInputKeyPressEventData & { shiftKey?: boolean }
>;

function shouldSendOnEnterPress(event: ComposerKeyPressEvent): boolean {
  if (event.nativeEvent.key !== 'Enter') return false;
  if (event.nativeEvent.shiftKey) return false;

  event.preventDefault();
  return true;
}

export default function NewMessageScreen() {
  const navigation = useNavigation();
  const router = useRouter();
  const { token, userId, profile } = useAuth();
  const { height: viewportHeight } = useWindowDimensions();
  // Optional recipient handed over from a member profile ("Message" button).
  const params = useLocalSearchParams<{ userId?: string; composeSession?: string }>();
  const initialEntryKey = useRef(`initial:${params.userId ?? ''}`);
  const lastEntry = useRef<{ key: string; accountId: number } | null>(null);
  const entryParamsRef = useRef(params);
  entryParamsRef.current = params;
  const [pendingRecipientId, setPendingRecipientId] = useState<number | null>(null);
  const [recipientNotice, setRecipientNotice] = useState<string | null>(null);
  const {
    data: preselectedMember,
    error: preselectedError,
    isLoading: isPreselecting,
    refetch: retryPreselection,
  } = useMember(token, pendingRecipientId);

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  useEffect(() => {
    const id = setTimeout(() => setDebouncedSearch(search.trim()), 350);
    return () => clearTimeout(id);
  }, [search]);
  const [selectedMember, setSelectedMember] = useState<BPMember | null>(null);
  const [message, setMessage] = useState('');
  const [selection, setSelection] = useState<ComposerSelection>({
    start: 0,
    end: 0,
  });
  const [requestedSelection, setRequestedSelection] = useState<ComposerSelection | undefined>();
  useEffect(() => {
    if (preselectedMember?.id === pendingRecipientId && isMessageRecipient(pendingRecipientId, userId)) {
      setSelectedMember(preselectedMember);
      setPendingRecipientId(null);
    }
  }, [preselectedMember, pendingRecipientId, userId]);
  const composerInputRef = useRef<TextInput | null>(null);
  const sendMessageMutation = useSendMessage(token);
  const replyToThreadMutation = useReplyToThread(token);
  const sendInFlight = useRef(false);
  const isSending =
    sendMessageMutation.isPending || replyToThreadMutation.isPending;
  const { data: conversationsData } = useConversations(token);
  const { data, isLoading, error, refetch } = useMembersList(token, {
    search: debouncedSearch,
    page: 1,
    perPage: 20,
    exclude: userId ? [userId] : [],
  });
  const members = getMemberItems(data).filter((member) => isMessageRecipient(member.id, userId));
  const conversations = dedupeConversationSummaries(
    getConversationItems(conversationsData),
    {
      excludeNames: [profile?.user_display_name],
      excludeUserIds: [userId],
    }
  );
  const canSend = isMessageRecipient(selectedMember?.id, userId) && !!message.trim() && !isSending;
  const trimmedSearch = search.trim();
  const isCompactHeight = viewportHeight < 820;
  const isVeryCompactHeight = viewportHeight < 700;
  const screenPadding = isCompactHeight ? 12 : 16;
  const sectionSpacing = isCompactHeight ? 12 : 16;
  const composerSpacing = isCompactHeight ? 10 : 12;
  const composerMinHeight = isVeryCompactHeight ? 72 : 96;
  const composerMaxHeight = isVeryCompactHeight ? 120 : 160;
  const existingConversationLookups = useMemo(() => {
    const byUserId = new Map<number, ExistingDirectConversation>();
    const byExactName = new Map<string, ExistingDirectConversation[]>();

    for (const conversation of conversations) {
      const threadId = toNumberOrNull(conversation.id ?? conversation.thread_id);
      if (threadId == null) continue;

      const participantIds = extractConversationParticipantUserIds(conversation, [userId]);
      const participantNames = extractConversationParticipantNames(conversation, {
        excludeNames: [profile?.user_display_name],
        excludeUserIds: [userId],
      });

      const hasSingleIdentifiableParticipant =
        participantIds.length === 1 || participantNames.length === 1;

      if (!hasSingleIdentifiableParticipant) {
        continue;
      }

      const title = formatConversationTitle(
        participantNames,
        conversation.subject,
        'Conversation'
      );
      const participantName =
        participantNames[0] || getMessageTextValue(conversation.subject) || title;
      const match: ExistingDirectConversation = {
        threadId,
        title,
        participantName,
      };

      if (participantIds.length === 1 && !byUserId.has(participantIds[0])) {
        byUserId.set(participantIds[0], match);
      }

      for (const candidate of [participantName, title]) {
        const key = normalizeLookupKey(candidate);
        if (!key) continue;

        const currentMatches = byExactName.get(key) ?? [];
        currentMatches.push(match);
        byExactName.set(key, currentMatches);
      }
    }

    return { byUserId, byExactName };
  }, [conversations, profile?.user_display_name, userId]);

  const findExistingConversationForMember = useMemo(
    () => (member: BPMember | null) => {
      if (!member) return null;
      if (!member.name?.trim()) return null;

      const byIdMatch = existingConversationLookups.byUserId.get(member.id);
      if (byIdMatch) return byIdMatch;

      const byNameMatches =
        existingConversationLookups.byExactName.get(
          normalizeLookupKey(member.name)
        ) ?? [];

      return byNameMatches.length === 1 ? byNameMatches[0] : null;
    },
    [existingConversationLookups]
  );

  const existingConversationForSelectedMember = useMemo(
    () => findExistingConversationForMember(selectedMember),
    [findExistingConversationForMember, selectedMember]
  );

  const emptyTitle = useMemo(
    () => (trimmedSearch ? 'No matching members' : 'No members to show'),
    [trimmedSearch]
  );
  const emptyDescription = useMemo(
    () =>
      trimmedSearch
        ? `We could not find anyone matching "${trimmedSearch}". Try another name or username.`
        : 'Start by searching for a member you want to message.',
    [trimmedSearch]
  );

  function resetComposerState() {
    setMessage('');
    setSelection({ start: 0, end: 0 });
    setRequestedSelection(undefined);
    setSelectedMember(null);
    setSearch('');
    setDebouncedSearch('');
    setPendingRecipientId(null);
  }

  // Hidden tabs stay mounted. Explicit launches carry a fresh session key;
  // incidental tab/history resumes preserve the current recipient and draft.
  useFocusEffect(useCallback(() => {
    if (!userId) {
      resetComposerState();
      lastEntry.current = null;
      return;
    }
    const entryKey = entryParamsRef.current.composeSession ?? initialEntryKey.current;
    if (lastEntry.current?.key === entryKey && lastEntry.current.accountId === userId) return;
    lastEntry.current = { key: entryKey, accountId: userId };
    resetComposerState();
    sendMessageMutation.reset();
    replyToThreadMutation.reset();
    const entryId = toNumberOrNull(entryParamsRef.current.userId);
    setRecipientNotice(entryId != null && !isMessageRecipient(entryId, userId)
      ? 'Choose another member. You cannot message your own account.' : null);
    setPendingRecipientId(isMessageRecipient(entryId, userId) ? entryId : null);
    router.setParams({ userId: undefined });
  }, [userId, router, params.composeSession]));

  function cancelComposition() {
    if (isSending || sendInFlight.current) return;
    const discard = () => {
      Keyboard.dismiss();
      resetComposerState();
      sendMessageMutation.reset();
      replyToThreadMutation.reset();
    };
    if (message.trim()) {
      Alert.alert('Discard message?', 'Your unsent message will be discarded.', [
        { text: 'Keep writing', style: 'cancel' },
        { text: 'Discard', style: 'destructive', onPress: discard },
      ]);
    } else {
      discard();
    }
  }

  function handleBack() {
    if (isSending || sendInFlight.current) return;
    if (selectedMember || pendingRecipientId) cancelComposition();
    else goBackOrFallback(navigation, ROUTES.MESSAGES);
  }

  useFocusEffect(useCallback(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      handleBack();
      return true;
    });
    return () => subscription.remove();
  }, [selectedMember, pendingRecipientId, message, isSending, navigation]));

  function applyComposerChange(nextText: string, nextSelection: ComposerSelection) {
    setMessage(nextText);
    setSelection(nextSelection);
    setRequestedSelection(nextSelection);

    requestAnimationFrame(() => {
      composerInputRef.current?.focus();
      requestAnimationFrame(() => {
        setRequestedSelection(undefined);
      });
    });
  }

  function handleFormatAction(action: Parameters<typeof applyComposerFormat>[2]) {
    if (sendMessageMutation.isError) sendMessageMutation.reset();
    if (replyToThreadMutation.isError) replyToThreadMutation.reset();

    const next = applyComposerFormat(message, selection, action);
    applyComposerChange(next.text, next.selection);
  }

  function handleEmojiPress(emoji: string) {
    if (sendMessageMutation.isError) sendMessageMutation.reset();
    if (replyToThreadMutation.isError) replyToThreadMutation.reset();

    const next = insertComposerText(message, selection, emoji);
    applyComposerChange(next.text, next.selection);
  }

  function handleSendMessage() {
    if (!selectedMember || !isMessageRecipient(selectedMember.id, userId) || !message.trim() || isSending || sendInFlight.current) return;
    sendInFlight.current = true;
    Keyboard.dismiss();
    const existingConversation = existingConversationForSelectedMember;

    if (existingConversation) {
      replyToThreadMutation.mutate(
        {
          threadId: existingConversation.threadId,
          message: message.trim(),
          recipients: [selectedMember.id],
        },
        {
          onSettled: () => { sendInFlight.current = false; },
          onSuccess: () => {
            resetComposerState();
            // Replace the composer so back from the thread returns to where
            // the user started (a member profile, the inbox, ...).
            replaceTabRoute(navigation, 'messages/[threadId]', {
              threadId: String(existingConversation.threadId),
            });
          },
        }
      );
      return;
    }

    sendMessageMutation.mutate(
      {
        recipients: [selectedMember.id],
        subject: selectedMember.name.trim() || 'Conversation',
        message: message.trim(),
      },
      {
        onSettled: () => { sendInFlight.current = false; },
        onSuccess: (response) => {
          const threadId = getCreatedThreadId(response);
          resetComposerState();

          if (threadId != null) {
            replaceTabRoute(navigation, 'messages/[threadId]', {
              threadId: String(threadId),
              sent: '1',
            });
            return;
          }

          replaceTabRoute(navigation, 'messages', { sent: '1' });
        },
      }
    );
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#f8fafc' }}>
      <Tabs.Screen options={{
        title: 'New Message',
        // Keep the composer focused and prevent notification navigation during send.
        headerRight: () => null,
        tabBarStyle: isSending ? { display: 'none' } : undefined,
        headerLeft: () => (
          <Pressable onPress={handleBack} disabled={isSending}
            accessibilityRole="button" accessibilityLabel={selectedMember ? 'Back to recipients' : 'Go back'}
            accessibilityState={{ disabled: isSending }}
            style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="chevron-back" size={24} color="#111827" />
          </Pressable>
        ),
      }} />
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 18 : 0}
      >
        <View
          style={{
            flex: 1,
            minHeight: 0,
            paddingHorizontal: screenPadding,
            paddingTop: screenPadding,
            paddingBottom: screenPadding,
          }}
        >
          <Text
            style={{
              fontSize: isCompactHeight ? 20 : 22,
              fontWeight: '700',
              marginBottom: sectionSpacing,
              color: '#0f172a',
            }}
          >
            New Message
          </Text>

          {!selectedMember && (
            <>
              {recipientNotice && (
                <MessageNotice tone="error" title="Choose a recipient" description={recipientNotice}
                  onDismiss={() => setRecipientNotice(null)} />
              )}
              {isPreselecting && <Text accessibilityLiveRegion="polite">Loading recipient...</Text>}
              {preselectedError && (
                <>
                  <MessageNotice tone="error" title="Recipient could not be loaded"
                    description="Try again or choose another member."
                    onDismiss={() => setPendingRecipientId(null)} />
                  <Pressable accessibilityRole="button" onPress={() => void retryPreselection()}
                    style={{ minHeight: 44, justifyContent: 'center' }}>
                    <Text style={{ color: '#0077b6' }}>Try recipient again</Text>
                  </Pressable>
                </>
              )}
              <TextInput
                accessibilityLabel="Search members"
                value={search}
                onChangeText={setSearch}
                placeholder="Search members..."
                style={{
                  borderWidth: 1,
                  borderColor: '#d1d5db',
                  borderRadius: 12,
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  marginBottom: sectionSpacing,
                  backgroundColor: '#ffffff',
                }}
              />

              <View style={{ flex: 1, minHeight: 0 }}>
                {isLoading && <Text>Loading members...</Text>}

                {error && (
                  <>
                    <MessageNotice tone="error" title="Members could not be loaded"
                      description="Check your connection and try again." />
                    <Pressable accessibilityRole="button" onPress={() => void refetch()}
                      style={{ minHeight: 44, justifyContent: 'center' }}>
                      <Text style={{ color: '#0077b6' }}>Try again</Text>
                    </Pressable>
                  </>
                )}

                <FlatList
                  data={members}
                  style={{ flex: 1, minHeight: 0 }}
                  keyExtractor={(item) => item.id.toString()}
                  keyboardShouldPersistTaps="handled"
                  keyboardDismissMode={Platform.OS === 'ios' ? 'on-drag' : 'none'}
                  contentContainerStyle={{
                    paddingBottom: 12,
                    flexGrow: members.length === 0 ? 1 : 0,
                  }}
                  ListEmptyComponent={
                    !isLoading && !error ? (
                      <View
                        style={{
                          borderWidth: 1,
                          borderColor: '#e2e8f0',
                          borderRadius: 14,
                          padding: 16,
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
                          <Text style={{ fontSize: 20, fontWeight: '700', color: '#0369a1' }}>
                            {trimmedSearch ? '?' : 'M'}
                          </Text>
                        </View>
                        <Text
                          style={{
                            fontWeight: '700',
                            color: '#0f172a',
                            marginBottom: 4,
                            fontSize: 17,
                            textAlign: 'center',
                          }}
                        >
                          {emptyTitle}
                        </Text>
                        <Text style={{ color: '#64748b', textAlign: 'center', lineHeight: 20 }}>
                          {emptyDescription}
                        </Text>
                      </View>
                    ) : null
                  }
                  renderItem={({ item }) => {
                    const existingConversation = findExistingConversationForMember(item);

                    return (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Message ${item.name}`}
                        onPress={() => {
                          if (sendMessageMutation.isError) sendMessageMutation.reset();
                          if (replyToThreadMutation.isError) replyToThreadMutation.reset();

                          if (!isMessageRecipient(item.id, userId)) return;
                          setPendingRecipientId(null);
                          Keyboard.dismiss();
                          setSelectedMember(item);
                        }}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          padding: 14,
                          borderWidth: 1,
                          borderColor: '#e5e7eb',
                          backgroundColor: '#ffffff',
                          borderRadius: 16,
                          marginBottom: 12,
                          shadowColor: '#0f172a',
                          shadowOpacity: 0.04,
                          shadowRadius: 8,
                          shadowOffset: { width: 0, height: 3 },
                          elevation: 1,
                        }}
                      >
                        <View
                          style={{
                            width: 46,
                            height: 46,
                            borderRadius: 23,
                            backgroundColor: '#e0f2fe',
                            alignItems: 'center',
                            justifyContent: 'center',
                            marginRight: 12,
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 18,
                              fontWeight: '700',
                              color: '#0369a1',
                            }}
                          >
                            {getInitial(item.name)}
                          </Text>
                        </View>

                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text
                            numberOfLines={1}
                            style={{
                              fontWeight: '700',
                              color: '#0f172a',
                              fontSize: 16,
                              marginBottom: 2,
                            }}
                          >
                            {item.name}
                          </Text>
                          <Text
                            numberOfLines={1}
                            style={{
                              color: '#64748b',
                              fontSize: 13,
                            }}
                          >
                            {existingConversation
                              ? 'Existing conversation will be reused'
                              : 'Tap to start a private message'}
                          </Text>
                        </View>
                      </Pressable>
                    );
                  }}
                />
              </View>
            </>
          )}

          {selectedMember && (
            <View
              style={{
                flex: 1,
                minHeight: 0,
              }}
            >
              <ScrollView
                style={{ flex: 1, minHeight: 0 }}
                contentContainerStyle={{ paddingBottom: 4 }}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
              >
                <View
                  style={{
                    borderWidth: 1,
                    borderColor: '#bae6fd',
                    backgroundColor: '#f0f9ff',
                    borderRadius: 14,
                    padding: isCompactHeight ? 12 : 14,
                    marginBottom: composerSpacing,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: '700',
                      color: '#0369a1',
                      marginBottom: 4,
                      textTransform: 'uppercase',
                    }}
                  >
                    To
                  </Text>
                  <Text style={{ fontSize: 16, fontWeight: '700', color: '#0f172a' }}>
                    {selectedMember.name}
                  </Text>
                  {!!existingConversationForSelectedMember && (
                    <Text style={{ marginTop: 6, color: '#0369a1', lineHeight: 20 }}>
                      Your message will be added to the existing conversation with this member.
                    </Text>
                  )}
                </View>

                <Pressable accessibilityRole="button" accessibilityLabel="Cancel message and return to recipients"
                  accessibilityState={{ disabled: isSending }} disabled={isSending} onPress={cancelComposition}
                  style={{ minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start', paddingHorizontal: 12, marginBottom: composerSpacing }}>
                  <Text style={{ color: '#0077b6', fontWeight: '600' }}>Cancel</Text>
                </Pressable>
                <Text style={{ color: '#0f172a', marginBottom: 8, fontWeight: '600' }}>Message</Text>
                <TextInput
                  accessibilityLabel="Message"
                  ref={composerInputRef}
                  value={message}
                  onChangeText={(value) => {
                    if (sendMessageMutation.isError) sendMessageMutation.reset();
                    if (replyToThreadMutation.isError) replyToThreadMutation.reset();

                    setMessage(value);
                  }}
                  onSelectionChange={(event) => {
                    setSelection(event.nativeEvent.selection);
                  }}
                  onKeyPress={(event) => {
                    if (!shouldSendOnEnterPress(event) || !canSend) return;
                    handleSendMessage();
                  }}
                  placeholder="Type your message..."
                  multiline
                  editable={!isSending}
                  selection={requestedSelection}
                  textAlignVertical="top"
                  style={{
                    borderWidth: 1,
                    borderColor: '#d1d5db',
                    borderRadius: 14,
                    paddingHorizontal: 12,
                    paddingVertical: 12,
                    minHeight: composerMinHeight,
                    maxHeight: composerMaxHeight,
                    backgroundColor: '#ffffff',
                  }}
                />

                <MessageFormattingToolbar
                  disabled={isSending}
                  onActionPress={handleFormatAction}
                />

                <MessageEmojiPicker
                  disabled={isSending}
                  onEmojiPress={handleEmojiPress}
                />

                {(sendMessageMutation.isError || replyToThreadMutation.isError) && (
                  <MessageNotice
                    tone="error"
                    title="Could not send message"
                    description={
                      sendMessageMutation.error?.message ||
                      replyToThreadMutation.error?.message ||
                      'Please try again in a moment.'
                    }
                    onDismiss={() => {
                      sendMessageMutation.reset();
                      replyToThreadMutation.reset();
                    }}
                  />
                )}
              </ScrollView>

              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: !canSend, busy: isSending }}
                disabled={!canSend}
                onPress={handleSendMessage}
                style={{
                  backgroundColor: canSend ? '#0077b6' : '#94a3b8',
                  padding: 12,
                  minHeight: 44,
                  borderRadius: 12,
                  marginTop: composerSpacing,
                  alignItems: 'center',
                }}
              >
                <Text style={{ color: 'white', fontWeight: '700' }}>
                  {isSending
                    ? 'Sending...'
                    : existingConversationForSelectedMember
                      ? 'Send Reply'
                      : 'Send Message'}
                </Text>
              </Pressable>
            </View>
          )}
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
