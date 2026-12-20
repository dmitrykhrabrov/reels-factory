import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { PendingActionConfirmResponseDto, ThreadSummaryDto } from '@reels/api-client';
import { getApi } from '../api';
import { CitationList } from '../components/CitationList';
import { ErrorNotice } from '../components/ErrorNotice';
import { SummaryView } from '../components/SummaryView';
import { toUiError, type UiError } from '../errors';
import {
  asNonEmptyString,
  formatCost,
  formatDateTime,
  noAnswerReasonLabel,
  pendingStatusLabel,
  toolArgLabel,
  toolNameLabel,
  toolStatusLabel,
} from '../format';
import { newIdempotencyKey } from '../idempotency';
import { colors, shared } from '../theme';
import type {
  AssistantMessage,
  AssistantPendingAction,
  AssistantToolCall,
  AssistantUsage,
} from '../types';

const THREADS_PAGE_SIZE = 20;

interface AssistantScreenProps {
  threadId: string | null;
  onThreadIdChange: (threadId: string | null) => void;
  onOpenJob: (jobId: string) => void;
}

function argValueText(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string') return value.length > 0 ? value : '—';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) {
    return value.length === 0 ? '—' : value.map((item) => argValueText(item)).join(' · ');
  }
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return '—';
  }
}

export function AssistantScreen({
  threadId,
  onThreadIdChange,
  onOpenJob,
}: AssistantScreenProps) {
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [threads, setThreads] = useState<ThreadSummaryDto[]>([]);
  const [threadsNextCursor, setThreadsNextCursor] = useState<string | null>(null);
  const [threadsLoading, setThreadsLoading] = useState(false);
  const [threadsLoadingMore, setThreadsLoadingMore] = useState(false);
  const [threadsError, setThreadsError] = useState<UiError | null>(null);
  const [threadsRefreshNonce, setThreadsRefreshNonce] = useState(0);
  const [toolCalls, setToolCalls] = useState<AssistantToolCall[]>([]);
  const [pendingActions, setPendingActions] = useState<AssistantPendingAction[]>([]);
  const [messageTrace, setMessageTrace] = useState<Record<string, string>>({});
  const [messageUsage, setMessageUsage] = useState<Record<string, AssistantUsage>>({});

  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<UiError | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<UiError | null>(null);

  const [decisionBusyId, setDecisionBusyId] = useState<string | null>(null);
  const [decisionError, setDecisionError] = useState<{ pendingId: string; error: UiError } | null>(
    null,
  );
  const [decisionResults, setDecisionResults] = useState<
    Record<string, PendingActionConfirmResponseDto>
  >({});

  const pendingSendRef = useRef<{ signature: string; key: string } | null>(null);
  const sendingRef = useRef(false);
  const decisionBusyRef = useRef<string | null>(null);
  const threadsSeqRef = useRef(0);

  useEffect(() => {
    const seq = ++threadsSeqRef.current;
    setThreadsLoading(true);
    setThreadsLoadingMore(false);
    setThreadsError(null);
    void getApi()
      .listAssistantThreads({ limit: THREADS_PAGE_SIZE })
      .then((page) => {
        if (threadsSeqRef.current !== seq) return;
        setThreads(page.items);
        setThreadsNextCursor(asNonEmptyString(page.next_cursor));
      })
      .catch((error: unknown) => {
        if (threadsSeqRef.current !== seq) return;
        setThreads([]);
        setThreadsNextCursor(null);
        setThreadsError(toUiError(error));
      })
      .finally(() => {
        if (threadsSeqRef.current === seq) setThreadsLoading(false);
      });
    return () => {
      threadsSeqRef.current += 1;
    };
  }, [threadsRefreshNonce]);

  useEffect(() => {
    let cancelled = false;
    if (threadId === null) {
      setMessages([]);
      setToolCalls([]);
      setPendingActions([]);
      setHistoryLoading(false);
      setHistoryError(null);
      return () => {
        cancelled = true;
      };
    }

    setHistoryLoading(true);
    setHistoryError(null);
    void getApi()
      .getAssistantThread(threadId)
      .then((history) => {
        if (cancelled) return;
        setMessages(history.messages);
        setToolCalls(history.tool_calls);
        setPendingActions(history.pending_actions);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setHistoryError(toUiError(error));
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [threadId, refreshNonce]);

  function startNewThread(): void {
    onThreadIdChange(null);
    setMessages([]);
    setToolCalls([]);
    setPendingActions([]);
    setMessageTrace({});
    setMessageUsage({});
    setInput('');
    setSendError(null);
    setHistoryError(null);
    setDecisionError(null);
    setDecisionResults({});
  }

  async function loadMoreThreads(): Promise<void> {
    if (threadsNextCursor === null || threadsLoadingMore) return;
    const seq = threadsSeqRef.current;
    setThreadsLoadingMore(true);
    setThreadsError(null);
    try {
      const page = await getApi().listAssistantThreads({
        limit: THREADS_PAGE_SIZE,
        cursor: threadsNextCursor,
      });
      if (threadsSeqRef.current !== seq) return;
      setThreads((previous) => [...previous, ...page.items]);
      setThreadsNextCursor(asNonEmptyString(page.next_cursor));
    } catch (error: unknown) {
      if (threadsSeqRef.current !== seq) return;
      setThreadsError(toUiError(error));
    } finally {
      if (threadsSeqRef.current === seq) setThreadsLoadingMore(false);
    }
  }

  function openThread(id: string): void {
    if (id === threadId) return;
    setSendError(null);
    setHistoryError(null);
    setDecisionError(null);
    setDecisionResults({});
    setInput('');
    onThreadIdChange(id);
  }

  function refreshAll(): void {
    setRefreshNonce((value) => value + 1);
    setThreadsRefreshNonce((value) => value + 1);
  }

  async function handleSend(): Promise<void> {
    const text = input.trim();
    if (text.length === 0 || sendingRef.current) return;
    sendingRef.current = true;
    setSendError(null);
    setHistoryError(null);
    setDecisionError(null);

    const signature = JSON.stringify({ threadId, message: text });
    const pending = pendingSendRef.current;
    const key = pending && pending.signature === signature ? pending.key : newIdempotencyKey();
    pendingSendRef.current = { signature, key };

    const localUserId = `local-user-${Date.now()}`;
    const optimistic: AssistantMessage = {
      id: localUserId,
      turn_id: 'local',
      role: 'user',
      content: text,
      citations: [],
      needs_clarification: null,
      no_answer_reason: null,
      grounding: null,
      fallback_message: null,
      created_at: new Date().toISOString(),
    };
    setMessages((previous) => [...previous, optimistic]);
    setInput('');
    setSending(true);

    try {
      const response = await getApi().assistantChat(
        threadId === null ? { message: text } : { message: text, thread_id: threadId },
        key,
      );
      pendingSendRef.current = null;
      onThreadIdChange(response.thread_id);

      const replyMessage: AssistantMessage = {
        id: response.message_id,
        turn_id: 'local',
        role: 'assistant',
        content: response.reply.answer,
        citations: response.reply.citations,
        needs_clarification: response.reply.needs_clarification,
        no_answer_reason: response.reply.no_answer_reason,
        grounding: response.reply.grounding,
        fallback_message: response.reply.fallback_message ?? null,
        created_at: new Date().toISOString(),
      };
      setMessages((previous) => [...previous, replyMessage]);
      setToolCalls((previous) => [...previous, ...response.tool_calls]);
      setPendingActions((previous) => [...previous, ...response.pending_actions]);
      setMessageTrace((previous) => ({
        ...previous,
        [response.message_id]: response.trace_id,
      }));
      setMessageUsage((previous) => ({
        ...previous,
        [response.message_id]: response.usage,
      }));
      setThreadsRefreshNonce((value) => value + 1);
    } catch (error: unknown) {
      const ui = toUiError(error);
      if (ui.status !== undefined) pendingSendRef.current = null;
      setMessages((previous) => previous.filter((message) => message.id !== localUserId));
      setInput(text);
      setSendError(ui);
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  async function handleDecision(
    pending: AssistantPendingAction,
    decision: 'confirm' | 'cancel',
  ): Promise<void> {
    if (decisionBusyRef.current !== null) return;
    decisionBusyRef.current = pending.id;
    setDecisionBusyId(pending.id);
    setDecisionError(null);
    try {
      const result = await getApi().decidePending(pending.id, decision);
      setDecisionResults((previous) => ({ ...previous, [pending.id]: result }));
      setPendingActions((previous) =>
        previous.map((item) =>
          item.id === pending.id
            ? {
                ...item,
                status: result.status,
                resulting_job_id: result.job_id ?? item.resulting_job_id,
                error_code: null,
              }
            : item,
        ),
      );
    } catch (error: unknown) {
      const ui = toUiError(error);
      setDecisionError({ pendingId: pending.id, error: ui });
      if (ui.status === 409 || ui.status === 404) {
        setRefreshNonce((value) => value + 1);
      }
    } finally {
      decisionBusyRef.current = null;
      setDecisionBusyId(null);
    }
  }

  const orphanDecisionError =
    decisionError && !pendingActions.some((item) => item.id === decisionError.pendingId)
      ? decisionError.error
      : null;

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
    >
      <View style={styles.titleRow}>
        <Text style={shared.sectionTitle}>AI-помощник</Text>
        <View style={styles.headerButtons}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: sending }}
            disabled={sending}
            onPress={startNewThread}
            style={[shared.secondaryButton, sending && shared.buttonDisabled]}
          >
            <Text style={shared.secondaryButtonText}>Новый диалог</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: threadsLoading || historyLoading }}
            disabled={threadsLoading || historyLoading}
            onPress={refreshAll}
            style={[
              shared.secondaryButton,
              (threadsLoading || historyLoading) && shared.buttonDisabled,
            ]}
          >
            <Text style={shared.secondaryButtonText}>
              {threadsLoading || historyLoading ? 'Обновление…' : 'Обновить'}
            </Text>
          </Pressable>
        </View>
      </View>

      <Text style={shared.muted}>
        Список и история диалогов, вызовы инструментов загружаются с сервера. Подтверждение
        изменений — только вашим отдельным действием; модель не может подтвердить заявку.
      </Text>
      {threadId ? (
        <Text style={shared.muted} selectable>
          thread_id: {threadId}
        </Text>
      ) : null}

      {threadsError ? (
        <ErrorNotice error={threadsError}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: threadsLoading }}
            disabled={threadsLoading}
            onPress={() => setThreadsRefreshNonce((value) => value + 1)}
            style={[shared.secondaryButton, threadsLoading && shared.buttonDisabled]}
          >
            <Text style={shared.secondaryButtonText}>Повторить</Text>
          </Pressable>
        </ErrorNotice>
      ) : null}

      <View style={shared.card}>
        <Text style={shared.subTitle}>Мои диалоги</Text>
        {threadsLoading && threads.length === 0 ? (
          <Text style={shared.muted}>Загрузка списка диалогов…</Text>
        ) : null}
        {!threadsLoading && threadsError === null && threads.length === 0 ? (
          <Text style={shared.muted}>Диалогов пока нет. Начните новый диалог.</Text>
        ) : null}
        {threads.map((item) => {
          const active = item.id === threadId;
          return (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              accessibilityState={{ selected: active, disabled: sending }}
              disabled={sending}
              onPress={() => openThread(item.id)}
              style={[
                styles.threadItem,
                active && styles.threadItemActive,
                sending && shared.buttonDisabled,
              ]}
            >
              <Text
                style={[styles.threadPreview, active && styles.threadPreviewActive]}
                numberOfLines={2}
              >
                {item.preview && item.preview.length > 0 ? item.preview : 'Без preview'}
              </Text>
              <Text style={shared.muted}>Обновлён: {formatDateTime(item.updated_at)}</Text>
            </Pressable>
          );
        })}
        {threadsNextCursor !== null ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: threadsLoadingMore }}
            disabled={threadsLoadingMore}
            onPress={() => void loadMoreThreads()}
            style={[shared.secondaryButton, threadsLoadingMore && shared.buttonDisabled]}
          >
            <Text style={shared.secondaryButtonText}>
              {threadsLoadingMore ? 'Загрузка…' : 'Показать ещё'}
            </Text>
          </Pressable>
        ) : null}
      </View>

      {historyError ? <ErrorNotice error={historyError} /> : null}
      {sendError ? <ErrorNotice error={sendError} /> : null}

      <View style={shared.card}>
        <Text style={shared.sectionTitle}>Диалог</Text>
        {historyLoading && messages.length === 0 ? (
          <Text style={shared.muted}>Загрузка истории…</Text>
        ) : messages.length === 0 ? (
          <Text style={shared.muted}>
            Задайте вопрос помощнику. Он сам выберет инструмент, а изменения выполнит только после
            вашего подтверждения.
          </Text>
        ) : (
          messages.map((message) => {
            const trace = messageTrace[message.id];
            const usage = messageUsage[message.id];
            return (
              <View
                key={message.id}
                style={[
                  styles.message,
                  message.role === 'user' ? styles.messageUser : styles.messageAssistant,
                ]}
              >
                <View style={styles.messageHead}>
                  <Text style={styles.role}>{message.role === 'user' ? 'Вы' : 'Помощник'}</Text>
                  {message.role === 'assistant' && message.needs_clarification ? (
                    <Text style={styles.tag}>нужно уточнение</Text>
                  ) : null}
                  {message.role === 'assistant' && message.no_answer_reason ? (
                    <Text style={styles.tag}>
                      {noAnswerReasonLabel(message.no_answer_reason) ?? message.no_answer_reason}
                    </Text>
                  ) : null}
                  {message.role === 'assistant' && message.grounding === 'documents' ? (
                    <Text style={styles.tag}>по документам</Text>
                  ) : null}
                </View>
                <Text style={styles.messageText} selectable>
                  {message.content}
                </Text>
                {message.role === 'assistant' && message.fallback_message ? (
                  <Text style={styles.infoNotice}>{message.fallback_message}</Text>
                ) : null}
                {message.role === 'assistant' && message.no_answer_reason === 'not_found' ? (
                  <Text style={styles.infoNotice}>В библиотеке не найдено.</Text>
                ) : null}
                {message.role === 'assistant' && message.no_answer_reason === 'tool_error' ? (
                  <Text style={styles.warnNotice}>
                    Инструмент вернул ошибку. Ответ не содержит выдуманных данных.
                  </Text>
                ) : null}
                {message.role === 'assistant' && message.needs_clarification ? (
                  <Text style={shared.muted}>
                    Изменения не выполнялись; помощник ждёт уточнения.
                  </Text>
                ) : null}
                {message.role === 'assistant' ? (
                  <CitationList citations={message.citations} />
                ) : null}
                {message.role === 'assistant' && trace ? (
                  <Text style={styles.meta} selectable>
                    trace_id: {trace}
                  </Text>
                ) : null}
                {message.role === 'assistant' && usage ? (
                  <Text style={styles.meta}>
                    LLM: {usage.prompt_tokens} / {usage.completion_tokens} токенов,{' '}
                    {formatCost(usage.cost_usd)}; embeddings: {usage.embedding_tokens} токенов,{' '}
                    {formatCost(usage.embedding_cost_usd)}; всего {formatCost(usage.total_cost_usd)}
                  </Text>
                ) : null}
              </View>
            );
          })
        )}
        {sending ? <Text style={shared.muted}>Помощник отвечает…</Text> : null}

        <Text style={shared.label}>Сообщение помощнику</Text>
        <TextInput
          value={input}
          onChangeText={setInput}
          style={[shared.input, shared.inputMultiline]}
          multiline
          editable={!sending}
          placeholder="Например: Найди шаблон «Миф и факт» и создай задачу на тему…"
          placeholderTextColor={colors.muted}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: sending || input.trim().length === 0 }}
          disabled={sending || input.trim().length === 0}
          onPress={() => void handleSend()}
          style={[
            shared.primaryButton,
            styles.sendButton,
            (sending || input.trim().length === 0) && shared.buttonDisabled,
          ]}
        >
          <Text style={shared.primaryButtonText}>
            {sending ? 'Отправка…' : 'Отправить'}
          </Text>
        </Pressable>
      </View>

      <View style={shared.card}>
        <Text style={shared.sectionTitle}>Вызовы инструментов</Text>
        <Text style={shared.muted}>
          Статусы, аргументы и ошибки приходят из ответа API; сырой ответ модели не показывается.
        </Text>
        {toolCalls.length === 0 ? (
          <Text style={shared.muted}>В этом диалоге вызовов инструментов нет.</Text>
        ) : (
          toolCalls.map((call, index) => (
            <View
              key={`${call.tool_call_id}-${call.step}-${index}`}
              style={styles.toolCard}
            >
              <View style={styles.rowWrap}>
                <Text style={styles.toolName}>{toolNameLabel(call.tool_name)}</Text>
                <Text
                  style={[
                    styles.statusText,
                    call.status === 'failed' ? styles.statusFailed : styles.statusOk,
                  ]}
                >
                  {toolStatusLabel(call.status)}
                </Text>
                <Text style={styles.meta}>шаг {call.step}</Text>
              </View>
              <Text style={styles.meta} selectable>
                tool: {call.tool_name}
              </Text>
              {call.error_code ? (
                <Text style={styles.meta} selectable>
                  Код ошибки: {call.error_code}
                </Text>
              ) : null}
              {call.latency_ms !== null ? (
                <Text style={styles.meta}>Задержка: {call.latency_ms} мс</Text>
              ) : null}
              {Object.entries(call.args).length === 0 ? (
                <Text style={styles.meta}>Аргументы не переданы.</Text>
              ) : (
                Object.entries(call.args).map(([key, value]) => (
                  <Text key={key} style={styles.argText} selectable>
                    {toolArgLabel(key)}: {argValueText(value)}
                  </Text>
                ))
              )}
            </View>
          ))
        )}
      </View>

      <View style={shared.card}>
        <Text style={shared.sectionTitle}>Подтверждения</Text>
        <Text style={shared.muted}>
          Изменения выполняются только после вашего подтверждения отдельным запросом. До
          подтверждения job не создаётся.
        </Text>
        {orphanDecisionError ? <ErrorNotice error={orphanDecisionError} /> : null}
        {pendingActions.length === 0 ? (
          <Text style={shared.muted}>Заявок на подтверждение нет.</Text>
        ) : (
          pendingActions.map((pending) => {
            const result = decisionResults[pending.id];
            const jobId = result?.job_id ?? pending.resulting_job_id;
            const errorForThis =
              decisionError && decisionError.pendingId === pending.id
                ? decisionError.error
                : null;
            return (
              <View key={pending.id} style={styles.pendingCard}>
                <View style={styles.rowWrap}>
                  <Text style={styles.toolName}>{toolNameLabel(pending.tool_name)}</Text>
                  <Text style={[styles.statusText, styles.statusPending]}>
                    {pendingStatusLabel(pending.status)}
                  </Text>
                </View>
                <Text style={styles.meta} selectable>
                  pending_action_id: {pending.id}
                </Text>
                <Text style={styles.meta}>
                  Создана: {formatDateTime(pending.created_at)} · действует до:{' '}
                  {formatDateTime(pending.expires_at)}
                </Text>
                <SummaryView summary={pending.summary} />
                {pending.error_code ? (
                  <Text style={styles.meta} selectable>
                    Код ошибки: {pending.error_code}
                  </Text>
                ) : null}
                {errorForThis ? <ErrorNotice error={errorForThis} /> : null}
                {result ? (
                  <Text style={styles.successText}>
                    {result.status === 'confirmed' ? 'Заявка подтверждена.' : 'Заявка отменена.'}
                    {result.job_id
                      ? ` job_id: ${result.job_id}${result.job_status ? ` · статус: ${result.job_status}` : ''}.`
                      : ''}{' '}
                    trace_id: {result.trace_id}
                    {result.job_trace_id ? ` · job trace_id: ${result.job_trace_id}` : ''}
                  </Text>
                ) : null}
                {pending.status === 'pending' ? (
                  <View style={styles.actionRow}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ disabled: decisionBusyId !== null }}
                      disabled={decisionBusyId !== null}
                      onPress={() => void handleDecision(pending, 'confirm')}
                      style={[
                        shared.primaryButton,
                        styles.actionButton,
                        decisionBusyId !== null && shared.buttonDisabled,
                      ]}
                    >
                      <Text style={shared.primaryButtonText}>
                        {decisionBusyId === pending.id ? 'Отправка…' : 'Подтвердить'}
                      </Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ disabled: decisionBusyId !== null }}
                      disabled={decisionBusyId !== null}
                      onPress={() => void handleDecision(pending, 'cancel')}
                      style={[
                        shared.secondaryButton,
                        decisionBusyId !== null && shared.buttonDisabled,
                      ]}
                    >
                      <Text style={shared.secondaryButtonText}>Отменить</Text>
                    </Pressable>
                  </View>
                ) : null}
                {jobId ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => onOpenJob(jobId)}
                    style={[shared.secondaryButton, styles.openJobButton]}
                  >
                    <Text style={shared.secondaryButtonText}>Открыть job</Text>
                  </Pressable>
                ) : null}
              </View>
            );
          })
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: 12,
    gap: 10,
    paddingBottom: 32,
  },
  titleRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  headerButtons: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  threadItem: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    paddingVertical: 7,
    paddingHorizontal: 10,
    backgroundColor: colors.card,
  },
  threadItemActive: {
    borderColor: colors.primary,
    backgroundColor: colors.selectedBackground,
  },
  threadPreview: {
    color: colors.text,
    fontSize: 13,
  },
  threadPreviewActive: {
    color: colors.primary,
    fontWeight: '700',
  },
  message: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    padding: 10,
    gap: 4,
    marginTop: 4,
  },
  messageUser: {
    backgroundColor: colors.selectedBackground,
    borderColor: '#c9d8f2',
  },
  messageAssistant: {
    backgroundColor: colors.card,
  },
  messageHead: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  role: {
    color: colors.text,
    fontWeight: '700',
    fontSize: 14,
  },
  tag: {
    color: colors.primary,
    fontSize: 12,
    fontWeight: '600',
  },
  messageText: {
    color: colors.text,
    fontSize: 14,
  },
  meta: {
    color: colors.muted,
    fontSize: 12,
  },
  infoNotice: {
    color: colors.primary,
    fontSize: 13,
  },
  warnNotice: {
    color: colors.danger,
    fontSize: 13,
  },
  argText: {
    color: colors.muted,
    fontSize: 12,
  },
  sendButton: {
    marginTop: 10,
  },
  toolCard: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    padding: 10,
    gap: 3,
    backgroundColor: colors.card,
  },
  pendingCard: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    padding: 10,
    gap: 4,
    backgroundColor: colors.card,
  },
  rowWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  toolName: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '700',
    flexShrink: 1,
  },
  statusText: {
    fontSize: 12,
    fontWeight: '700',
  },
  statusOk: {
    color: '#1a5c2e',
  },
  statusFailed: {
    color: colors.danger,
  },
  statusPending: {
    color: '#704a00',
  },
  successText: {
    color: '#1a5c2e',
    fontSize: 13,
  },
  actionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    marginTop: 6,
  },
  actionButton: {
    paddingVertical: 9,
  },
  openJobButton: {
    marginTop: 6,
  },
});
