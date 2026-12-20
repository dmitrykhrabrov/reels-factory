import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { buildRagUploadForm } from '@reels/api-client';
import type {
  AssistantChatRequestDto,
  PendingActionConfirmResponseDto,
  RagDocumentDto,
  ThreadSummaryDto,
} from '@reels/api-client';
import { api } from '../lib/api';
import { toUiError, type UiError } from '../lib/errors';
import {
  asNonEmptyString,
  formatCost,
  formatDateTime,
  noAnswerReasonLabel,
  pendingStatusLabel,
  toolArgLabel,
  toolNameLabel,
  toolStatusLabel,
} from '../lib/format';
import { newIdempotencyKey } from '../lib/idempotency';
import { loadCurrentThreadId, saveCurrentThreadId } from '../lib/threads';
import type {
  AssistantMessage,
  AssistantPendingAction,
  AssistantToolCall,
  AssistantUsage,
  UserRole,
} from '../lib/types';
import { CitationList } from './CitationList';
import { ErrorNotice } from './ErrorNotice';
import { SummaryView } from './SummaryView';

interface AssistantChatProps {
  userId: string;
  role: UserRole;
  onOpenJob: (jobId: string) => void;
}

interface AttachedDocument {
  id: string;
  title: string;
  status: string;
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

function ArgsView({ args }: { args: AssistantToolCall['args'] }) {
  const entries = Object.entries(args);
  if (entries.length === 0) {
    return <p className="meta">Аргументы не переданы.</p>;
  }
  return (
    <dl className="kv compact args-list">
      {entries.map(([key, value]) => {
        const text = argValueText(value);
        return (
          <div key={key}>
            <dt>{toolArgLabel(key)}</dt>
            <dd>
              {text.length > 320 ? (
                <details>
                  <summary>{text.slice(0, 320)}…</summary>
                  <pre className="json-block">{text}</pre>
                </details>
              ) : (
                <span className="pre-line">{text}</span>
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

const PAGE_SIZE = 20;

export function AssistantChat({ userId, role, onOpenJob }: AssistantChatProps) {
  const [threadId, setThreadId] = useState<string | null>(null);
  const [threads, setThreads] = useState<ThreadSummaryDto[]>([]);
  const [threadsNextCursor, setThreadsNextCursor] = useState<string | null>(null);
  const [threadsLoading, setThreadsLoading] = useState(false);
  const [threadsLoadingMore, setThreadsLoadingMore] = useState(false);
  const [threadsError, setThreadsError] = useState<UiError | null>(null);
  const [threadsRefreshNonce, setThreadsRefreshNonce] = useState(0);
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [toolCalls, setToolCalls] = useState<AssistantToolCall[]>([]);
  const [pendingActions, setPendingActions] = useState<AssistantPendingAction[]>([]);
  const [messageTrace, setMessageTrace] = useState<Record<string, string>>({});
  const [messageUsage, setMessageUsage] = useState<Record<string, AssistantUsage>>({});

  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<UiError | null>(null);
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

  // F-15: вложения/статьи в библиотеку из чата — только owner.
  const [attachedDocs, setAttachedDocs] = useState<AttachedDocument[]>([]);
  const [selectedAttachments, setSelectedAttachments] = useState<string[]>([]);
  const [attachFile, setAttachFile] = useState<File | null>(null);
  const [attachTitle, setAttachTitle] = useState('');
  const [attachRights, setAttachRights] = useState(false);
  const [attachNoPersonalData, setAttachNoPersonalData] = useState(false);
  const [attachBusy, setAttachBusy] = useState(false);
  const [attachError, setAttachError] = useState<UiError | null>(null);

  const loadSeqRef = useRef(0);
  const threadsSeqRef = useRef(0);
  const pendingSendRef = useRef<{ signature: string; key: string } | null>(null);
  const sendingRef = useRef(false);
  const decisionBusyRef = useRef<string | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const seq = ++threadsSeqRef.current;
    setThreadsLoading(true);
    setThreadsLoadingMore(false);
    setThreadsError(null);
    void api
      .listAssistantThreads({ limit: PAGE_SIZE })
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
  }, [userId, threadsRefreshNonce]);

  const loadHistory = useCallback(
    async (id: string) => {
      const seq = ++loadSeqRef.current;
      setHistoryLoading(true);
      setHistoryError(null);
      try {
        const history = await api.getAssistantThread(id);
        if (loadSeqRef.current !== seq) return;
        setThreadId(id);
        setMessages(history.messages);
        setToolCalls(history.tool_calls);
        setPendingActions(history.pending_actions);
        saveCurrentThreadId('assistant', userId, id);
      } catch (error: unknown) {
        if (loadSeqRef.current !== seq) return;
        const ui = toUiError(error);
        if (ui.status === 404) {
          saveCurrentThreadId('assistant', userId, null);
          setThreadId(null);
          setMessages([]);
          setToolCalls([]);
          setPendingActions([]);
        }
        setHistoryError(ui);
      } finally {
        if (loadSeqRef.current === seq) setHistoryLoading(false);
      }
    },
    [userId],
  );

  useEffect(() => {
    const current = loadCurrentThreadId('assistant', userId);
    setSendError(null);
    setDecisionError(null);
    if (current) {
      setThreadId(current);
      void loadHistory(current);
    } else {
      setThreadId(null);
      setMessages([]);
      setToolCalls([]);
      setPendingActions([]);
      setMessageTrace({});
      setMessageUsage({});
    }
    return () => {
      loadSeqRef.current += 1;
      threadsSeqRef.current += 1;
    };
  }, [userId, loadHistory]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ block: 'nearest' });
  }, [messages.length, pendingActions.length]);

  function startNewThread(): void {
    loadSeqRef.current += 1;
    saveCurrentThreadId('assistant', userId, null);
    setThreadId(null);
    setMessages([]);
    setToolCalls([]);
    setPendingActions([]);
    setMessageTrace({});
    setMessageUsage({});
    setHistoryError(null);
    setHistoryLoading(false);
    setSendError(null);
    setDecisionError(null);
    setDecisionResults({});
    setInput('');
  }

  async function loadMoreThreads(): Promise<void> {
    if (threadsNextCursor === null || threadsLoadingMore) return;
    const seq = threadsSeqRef.current;
    setThreadsLoadingMore(true);
    setThreadsError(null);
    try {
      const page = await api.listAssistantThreads({
        limit: PAGE_SIZE,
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
    if (id !== threadId) {
      setSendError(null);
      setDecisionError(null);
      setDecisionResults({});
      setInput('');
    }
    void loadHistory(id);
  }

  function refreshAll(): void {
    setThreadsRefreshNonce((value) => value + 1);
    if (threadId !== null && !sendingRef.current) {
      void loadHistory(threadId);
    }
  }

  const syncThread = useCallback(async () => {
    if (!threadId) return;
    try {
      const history = await api.getAssistantThread(threadId);
      setMessages(history.messages);
      setToolCalls(history.tool_calls);
      setPendingActions(history.pending_actions);
    } catch {
      // Основная ошибка уже показана пользователю; обновление истории — вспомогательное.
    }
  }, [threadId]);

  async function waitForIndexed(documentId: string): Promise<void> {
    for (let attempt = 0; attempt < 30; attempt += 1) {
      try {
        const doc: RagDocumentDto = await api.getRagDocument(documentId);
        setAttachedDocs((previous) =>
          previous.map((item) => (item.id === documentId ? { ...item, status: doc.status } : item)),
        );
        if (doc.status === 'indexed' || doc.status === 'failed' || doc.status === 'archived') return;
      } catch {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }

  async function handleAttachmentUpload(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!attachFile || attachBusy) return;
    const title = attachTitle.trim();
    if (title.length === 0 || !attachRights || !attachNoPersonalData) return;
    setAttachBusy(true);
    setAttachError(null);
    try {
      const form = buildRagUploadForm({
        file: attachFile,
        title,
        author: 'Владелец (загрузка из чата)',
        language: 'ru',
        version: `chat-${Date.now()}`,
        rights_basis: 'Загрузка владельцем из чата; права подтверждены владельцем',
        rights_confirmed: 'true',
        no_personal_data: 'true',
      });
      const uploaded = await api.uploadAssistantAttachment(form, newIdempotencyKey());
      setAttachedDocs((previous) => [
        ...previous,
        { id: uploaded.document_id, title, status: uploaded.status },
      ]);
      setSelectedAttachments((previous) => [...previous, uploaded.document_id]);
      setAttachFile(null);
      setAttachTitle('');
      setAttachRights(false);
      setAttachNoPersonalData(false);
      void waitForIndexed(uploaded.document_id);
    } catch (error: unknown) {
      setAttachError(toUiError(error));
    } finally {
      setAttachBusy(false);
    }
  }

  function toggleAttachment(documentId: string, checked: boolean): void {
    setSelectedAttachments((previous) =>
      checked ? [...previous, documentId] : previous.filter((id) => id !== documentId),
    );
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const text = input.trim();
    if (text.length === 0 || sendingRef.current) return;
    sendingRef.current = true;

    setSendError(null);
    setDecisionError(null);
    setHistoryError(null);

    const signature = JSON.stringify({ threadId, message: text, attachments: selectedAttachments });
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
      const body: AssistantChatRequestDto = { message: text };
      if (threadId !== null) body.thread_id = threadId;
      if (selectedAttachments.length > 0) body.attachments = selectedAttachments;
      const response = await api.assistantChat(body, key);
      pendingSendRef.current = null;
      setSelectedAttachments([]);

      setThreadId(response.thread_id);
      saveCurrentThreadId('assistant', userId, response.thread_id);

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
      // Сервер уже принял/отклонил запрос: повтор с тем же ключом вернёт тот же
      // результат. Новый ключ нужен только для новой попытки после ответа сервера.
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
      const result = await api.decidePending(pending.id, decision);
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
        await syncThread();
      }
    } finally {
      decisionBusyRef.current = null;
      setDecisionBusyId(null);
    }
  }

  return (
    <>
      <div className="page-head">
        <div className="row">
          <h2>AI-помощник</h2>
        </div>
        <div className="row">
          <button
            type="button"
            className="secondary"
            disabled={sending}
            onClick={startNewThread}
          >
            Новый диалог
          </button>
          <button
            type="button"
            className="secondary"
            disabled={threadsLoading || historyLoading}
            onClick={refreshAll}
          >
            {threadsLoading || historyLoading ? 'Обновление…' : 'Обновить'}
          </button>
        </div>
      </div>

      <p className="meta">
        Список и история диалогов, вызовы инструментов и подтверждения загружаются с сервера.
        В этой вкладке запоминается только выбранный диалог.
      </p>

      {historyError ? <ErrorNotice error={historyError} /> : null}
      {sendError ? <ErrorNotice error={sendError} /> : null}

      <div className="chat-grid">
        <section className="panel chat-panel" aria-labelledby="assistant-chat-title">
          <h3 id="assistant-chat-title">Диалог</h3>
          {historyLoading && messages.length === 0 ? (
            <p className="meta">Загрузка истории…</p>
          ) : messages.length === 0 ? (
            <div className="empty-state">
              <p>
                Задайте вопрос помощнику: он отвечает по библиотеке с проверяемыми цитатами и
                сам выбирает инструмент.
              </p>
              <p className="meta">
                Например: «Что говорится в библиотеке о привязанности?» или «Найди шаблон «Миф и
                факт» и создай задачу на тему…». Если опоры в документах нет, ответ будет явно
                помечен. Изменения выполняются только после вашего подтверждения.
              </p>
            </div>
          ) : (
            <div className="chat-messages" aria-live="polite">
              {messages.map((message) => {
                const trace = messageTrace[message.id];
                const usage = messageUsage[message.id];
                return (
                  <article
                    key={message.id}
                    className={`chat-message chat-message-${message.role}`}
                  >
                    <div className="chat-message-head">
                      <span className="chat-role">
                        {message.role === 'user' ? 'Вы' : 'Помощник'}
                      </span>
                      {message.role === 'assistant' && message.needs_clarification ? (
                        <span className="tag">нужно уточнение</span>
                      ) : null}
                      {message.role === 'assistant' && message.no_answer_reason ? (
                        <span className="tag">
                          {noAnswerReasonLabel(message.no_answer_reason) ??
                            message.no_answer_reason}
                        </span>
                      ) : null}
                      {message.role === 'assistant' && message.grounding === 'documents' ? (
                        <span className="tag">по документам</span>
                      ) : null}
                    </div>
                    <p className="chat-text">{message.content}</p>
                    {message.role === 'assistant' && message.fallback_message ? (
                      <p className="notice notice-info inline-notice">{message.fallback_message}</p>
                    ) : null}
                    {message.role === 'assistant' && message.no_answer_reason === 'not_found' ? (
                      <p className="notice notice-info inline-notice">В библиотеке не найдено.</p>
                    ) : null}
                    {message.role === 'assistant' && message.no_answer_reason === 'tool_error' ? (
                      <p className="notice notice-warn inline-notice">
                        Инструмент вернул ошибку. Ответ не содержит выдуманных данных.
                      </p>
                    ) : null}
                    {message.role === 'assistant' && message.needs_clarification ? (
                      <p className="meta">Изменения не выполнялись; помощник ждёт уточнения.</p>
                    ) : null}
                    {message.role === 'assistant' ? (
                      <CitationList citations={message.citations} />
                    ) : null}
                    {message.role === 'assistant' && trace ? (
                      <p className="meta">
                        trace_id: <code>{trace}</code>
                      </p>
                    ) : null}
                    {message.role === 'assistant' && usage ? (
                      <p className="meta">
                        LLM: {usage.prompt_tokens} / {usage.completion_tokens} токенов,{' '}
                        {formatCost(usage.cost_usd)}; embeddings: {usage.embedding_tokens} токенов,{' '}
                        {formatCost(usage.embedding_cost_usd)}; всего{' '}
                        {formatCost(usage.total_cost_usd)}
                      </p>
                    ) : null}
                  </article>
                );
              })}
              <div ref={chatEndRef} />
            </div>
          )}
          {sending ? <p className="meta">Помощник отвечает…</p> : null}

          <form className="chat-form" onSubmit={handleSubmit}>
            <label htmlFor="assistant-message">Сообщение помощнику</label>
            <textarea
              id="assistant-message"
              rows={3}
              value={input}
              disabled={sending}
              onChange={(event) => setInput(event.target.value)}
              placeholder="Например: Найди шаблон «Миф и факт» и создай задачу на тему…"
            />
            <div className="form-actions">
              <button
                type="submit"
                className="primary"
                disabled={sending || input.trim().length === 0}
              >
                {sending ? 'Отправка…' : 'Отправить'}
              </button>
              <span className="meta">
                confirm/cancel — только вашим отдельным действием. Модель не может подтвердить
                заявку.
              </span>
            </div>
          </form>
        </section>

        <div className="stack">
          {role === 'owner' ? (
            <section className="panel" aria-labelledby="assistant-attachments-title">
              <h3 id="assistant-attachments-title">Статья в библиотеку из чата</h3>
              <p className="meta">
                Вложения доступны только owner. Файл уходит в приватную библиотеку и после
                индексации используется как опора для ответов; citations проверяются backend.
              </p>
              {attachError ? <ErrorNotice error={attachError} /> : null}
              <form className="chat-form" onSubmit={(event) => void handleAttachmentUpload(event)}>
                <label htmlFor="assistant-attach-file">PDF/DOCX/TXT</label>
                <input
                  id="assistant-attach-file"
                  type="file"
                  accept=".pdf,.docx,.txt"
                  disabled={attachBusy}
                  onChange={(event) => setAttachFile(event.target.files?.[0] ?? null)}
                />
                <label htmlFor="assistant-attach-title">Название статьи</label>
                <input
                  id="assistant-attach-title"
                  type="text"
                  value={attachTitle}
                  disabled={attachBusy}
                  onChange={(event) => setAttachTitle(event.target.value)}
                />
                <label className="meta">
                  <input
                    type="checkbox"
                    checked={attachRights}
                    disabled={attachBusy}
                    onChange={(event) => setAttachRights(event.target.checked)}
                  />{' '}
                  Права на использование подтверждены
                </label>
                <label className="meta">
                  <input
                    type="checkbox"
                    checked={attachNoPersonalData}
                    disabled={attachBusy}
                    onChange={(event) => setAttachNoPersonalData(event.target.checked)}
                  />{' '}
                  В документе нет персональных данных
                </label>
                <button
                  type="submit"
                  className="secondary"
                  disabled={
                    attachBusy ||
                    !attachFile ||
                    attachTitle.trim().length === 0 ||
                    !attachRights ||
                    !attachNoPersonalData
                  }
                >
                  {attachBusy ? 'Загрузка…' : 'Загрузить в библиотеку'}
                </button>
              </form>
              {attachedDocs.length > 0 ? (
                <div>
                  <h4>Вложения сообщения</h4>
                  <ul className="thread-list">
                    {attachedDocs.map((doc) => (
                      <li key={doc.id}>
                        <label className="meta">
                          <input
                            type="checkbox"
                            checked={selectedAttachments.includes(doc.id)}
                            onChange={(event) => toggleAttachment(doc.id, event.target.checked)}
                          />{' '}
                          {doc.title} · статус: {doc.status}
                        </label>
                      </li>
                    ))}
                  </ul>
                  <p className="meta">
                    Выбранные вложения прикрепляются к следующему сообщению и ограничивают поиск
                    этими документами.
                  </p>
                </div>
              ) : null}
            </section>
          ) : null}
          <section className="panel" aria-labelledby="assistant-threads-title">
            <h3 id="assistant-threads-title">Мои диалоги</h3>
            {threadsError ? (
              <ErrorNotice error={threadsError}>
                <button
                  type="button"
                  className="secondary"
                  disabled={threadsLoading}
                  onClick={() => setThreadsRefreshNonce((value) => value + 1)}
                >
                  Повторить
                </button>
              </ErrorNotice>
            ) : null}
            {threadsLoading && threads.length === 0 ? (
              <p className="meta">Загрузка списка диалогов…</p>
            ) : null}
            {!threadsLoading && threadsError === null && threads.length === 0 ? (
              <p className="meta">Диалогов пока нет. Начните новый диалог.</p>
            ) : null}
            {threads.length > 0 ? (
              <ol className="thread-list">
                {threads.map((item) => {
                  const active = item.id === threadId;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        className={`thread-card${active ? ' is-active' : ''}`}
                        disabled={sending}
                        onClick={() => openThread(item.id)}
                      >
                        <span className="thread-preview">
                          {item.preview && item.preview.length > 0 ? item.preview : 'Без preview'}
                        </span>
                        <span className="meta">
                          Обновлён: {formatDateTime(item.updated_at)}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            ) : null}
            {threadsNextCursor !== null ? (
              <button
                type="button"
                className="secondary"
                disabled={threadsLoadingMore}
                onClick={() => void loadMoreThreads()}
              >
                {threadsLoadingMore ? 'Загрузка…' : 'Показать ещё'}
              </button>
            ) : null}
          </section>

          <section className="panel" aria-labelledby="assistant-tools-title">
            <h3 id="assistant-tools-title">Вызовы инструментов</h3>
            <p className="meta">
              Статусы, аргументы и ошибки приходят из ответа API; сырой ответ модели не
              показывается.
            </p>
            {toolCalls.length === 0 ? (
              <p className="meta">В этом диалоге вызовов инструментов нет.</p>
            ) : (
              <ol className="tool-list">
                {toolCalls.map((call, index) => (
                  <li
                    key={`${call.tool_call_id}-${call.step}-${index}`}
                    className="tool-card"
                  >
                    <div className="tool-head">
                      <strong>{toolNameLabel(call.tool_name)}</strong>
                      <span
                        className={`status ${
                          call.status === 'failed' ? 'status-failed' : 'status-succeeded'
                        }`}
                      >
                        {toolStatusLabel(call.status)}
                      </span>
                      <span className="meta">шаг {call.step}</span>
                    </div>
                    <div className="meta">
                      tool: <code>{call.tool_name}</code>
                    </div>
                    {call.error_code ? (
                      <div className="meta">
                        Код ошибки: <code>{call.error_code}</code>
                      </div>
                    ) : null}
                    {call.latency_ms !== null ? (
                      <div className="meta">Задержка: {call.latency_ms} мс</div>
                    ) : null}
                    <ArgsView args={call.args} />
                  </li>
                ))}
              </ol>
            )}
          </section>

          <section className="panel" aria-labelledby="assistant-pending-title">
            <h3 id="assistant-pending-title">Подтверждения</h3>
            <p className="meta">
              Изменения выполняются только после вашего подтверждения отдельным запросом.
              До подтверждения job не создаётся.
            </p>
            {pendingActions.length === 0 ? (
              <p className="meta">Заявок на подтверждение нет.</p>
            ) : (
              <ol className="pending-list">
                {pendingActions.map((pending) => {
                  const result = decisionResults[pending.id];
                  const jobId = result?.job_id ?? pending.resulting_job_id;
                  const errorForThis =
                    decisionError && decisionError.pendingId === pending.id
                      ? decisionError.error
                      : null;
                  return (
                    <li key={pending.id} className="pending-card">
                      <div className="tool-head">
                        <strong>{toolNameLabel(pending.tool_name)}</strong>
                        <span className={`status pending-status-${pending.status}`}>
                          {pendingStatusLabel(pending.status)}
                        </span>
                      </div>
                      <div className="meta">
                        pending_action_id: <code>{pending.id}</code>
                      </div>
                      <div className="meta">
                        Создана: {formatDateTime(pending.created_at)} · действует до:{' '}
                        {formatDateTime(pending.expires_at)}
                      </div>
                      <SummaryView summary={pending.summary} />
                      {pending.error_code ? (
                        <div className="meta">
                          Код ошибки: <code>{pending.error_code}</code>
                        </div>
                      ) : null}
                      {errorForThis ? <ErrorNotice error={errorForThis} /> : null}
                      {result ? (
                        <div className="notice notice-success inline-notice">
                          {result.status === 'confirmed'
                            ? 'Заявка подтверждена.'
                            : 'Заявка отменена.'}{' '}
                          {result.job_id ? (
                            <>
                              job_id: <code>{result.job_id}</code>
                              {result.job_status ? ` · статус: ${result.job_status}` : ''} ·{' '}
                            </>
                          ) : null}
                          trace_id: <code>{result.trace_id}</code>
                          {result.job_trace_id ? (
                            <>
                              {' '}
                              · job trace_id: <code>{result.job_trace_id}</code>
                            </>
                          ) : null}
                        </div>
                      ) : null}
                      {pending.status === 'pending' ? (
                        <div className="pending-actions">
                          <button
                            type="button"
                            className="primary"
                            disabled={decisionBusyId !== null}
                            onClick={() => void handleDecision(pending, 'confirm')}
                          >
                            {decisionBusyId === pending.id ? 'Отправка…' : 'Подтвердить'}
                          </button>
                          <button
                            type="button"
                            className="secondary"
                            disabled={decisionBusyId !== null}
                            onClick={() => void handleDecision(pending, 'cancel')}
                          >
                            Отменить
                          </button>
                        </div>
                      ) : null}
                      {jobId ? (
                        <button
                          type="button"
                          className="secondary"
                          onClick={() => onOpenJob(jobId)}
                        >
                          Открыть job
                        </button>
                      ) : null}
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        </div>
      </div>
    </>
  );
}
