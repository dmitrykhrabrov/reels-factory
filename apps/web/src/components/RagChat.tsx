import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { RagChatRequestDto, ThreadSummaryDto } from '@reels/api-client';
import { api } from '../lib/api';
import { toUiError, type UiError } from '../lib/errors';
import { asNonEmptyString, formatCost, formatDateTime } from '../lib/format';
import { newIdempotencyKey } from '../lib/idempotency';
import { loadCurrentThreadId, saveCurrentThreadId } from '../lib/threads';
import type { RagChatMessage, RagChatUsage } from '../lib/types';
import { CitationList } from './CitationList';
import { ErrorNotice } from './ErrorNotice';

interface RagChatProps {
  userId: string;
}

const PAGE_SIZE = 20;

export function RagChat({ userId }: RagChatProps) {
  const [threadId, setThreadId] = useState<string | null>(null);
  const [threads, setThreads] = useState<ThreadSummaryDto[]>([]);
  const [threadsNextCursor, setThreadsNextCursor] = useState<string | null>(null);
  const [threadsLoading, setThreadsLoading] = useState(false);
  const [threadsLoadingMore, setThreadsLoadingMore] = useState(false);
  const [threadsError, setThreadsError] = useState<UiError | null>(null);
  const [threadsRefreshNonce, setThreadsRefreshNonce] = useState(0);
  const [messages, setMessages] = useState<RagChatMessage[]>([]);
  const [messageUsage, setMessageUsage] = useState<Record<string, RagChatUsage>>({});
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<UiError | null>(null);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<UiError | null>(null);

  const loadSeqRef = useRef(0);
  const threadsSeqRef = useRef(0);
  const pendingSendRef = useRef<{ signature: string; key: string } | null>(null);
  const sendingRef = useRef(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const seq = ++threadsSeqRef.current;
    setThreadsLoading(true);
    setThreadsLoadingMore(false);
    setThreadsError(null);
    void api
      .listRagChatThreads({ limit: PAGE_SIZE })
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
        const history = await api.getRagChatThread(id);
        if (loadSeqRef.current !== seq) return;
        setThreadId(id);
        setMessages(history.messages);
        saveCurrentThreadId('rag', userId, id);
      } catch (error: unknown) {
        if (loadSeqRef.current !== seq) return;
        const ui = toUiError(error);
        if (ui.status === 404) {
          saveCurrentThreadId('rag', userId, null);
          setThreadId(null);
          setMessages([]);
        }
        setHistoryError(ui);
      } finally {
        if (loadSeqRef.current === seq) setHistoryLoading(false);
      }
    },
    [userId],
  );

  useEffect(() => {
    const current = loadCurrentThreadId('rag', userId);
    setSendError(null);
    if (current) {
      setThreadId(current);
      void loadHistory(current);
    } else {
      setThreadId(null);
      setMessages([]);
      setMessageUsage({});
    }
    return () => {
      loadSeqRef.current += 1;
      threadsSeqRef.current += 1;
    };
  }, [userId, loadHistory]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ block: 'nearest' });
  }, [messages.length]);

  function startNewThread(): void {
    loadSeqRef.current += 1;
    saveCurrentThreadId('rag', userId, null);
    setThreadId(null);
    setMessages([]);
    setMessageUsage({});
    setHistoryError(null);
    setHistoryLoading(false);
    setSendError(null);
    setInput('');
  }

  async function loadMoreThreads(): Promise<void> {
    if (threadsNextCursor === null || threadsLoadingMore) return;
    const seq = threadsSeqRef.current;
    setThreadsLoadingMore(true);
    setThreadsError(null);
    try {
      const page = await api.listRagChatThreads({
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

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const question = input.trim();
    if (question.length === 0 || sendingRef.current) return;
    sendingRef.current = true;

    setSendError(null);
    setHistoryError(null);
    const signature = JSON.stringify({ threadId, question });
    const pending = pendingSendRef.current;
    const key = pending && pending.signature === signature ? pending.key : newIdempotencyKey();
    pendingSendRef.current = { signature, key };

    const localUserId = `local-user-${Date.now()}`;
    const optimistic: RagChatMessage = {
      id: localUserId,
      turn_id: 'local',
      role: 'user',
      content: question,
      found: null,
      citations: [],
      trace_id: '',
      created_at: new Date().toISOString(),
    };
    setMessages((previous) => [...previous, optimistic]);
    setInput('');
    setSending(true);

    try {
      const body: RagChatRequestDto = { question };
      if (threadId !== null) body.thread_id = threadId;
      const response = await api.ragChat(body, key);
      pendingSendRef.current = null;

      setThreadId(response.thread_id);
      saveCurrentThreadId('rag', userId, response.thread_id);
      const replyMessage: RagChatMessage = {
        id: response.message_id,
        turn_id: 'local',
        role: 'assistant',
        content: response.answer,
        found: response.found,
        citations: response.citations,
        trace_id: response.trace_id,
        created_at: new Date().toISOString(),
      };
      setMessages((previous) => [...previous, replyMessage]);
      setMessageUsage((previous) => ({
        ...previous,
        [response.message_id]: response.usage,
      }));

      setThreadsRefreshNonce((value) => value + 1);
    } catch (error: unknown) {
      const ui = toUiError(error);
      if (ui.status !== undefined) pendingSendRef.current = null;
      setMessages((previous) => previous.filter((message) => message.id !== localUserId));
      setInput(question);
      setSendError(ui);
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  return (
    <>
      <div className="page-head">
        <div className="row">
          <h2>RAG-чат</h2>
          <span className="tag">только по вашей библиотеке</span>
        </div>
        <div className="row">
          <button type="button" className="secondary" disabled={sending} onClick={startNewThread}>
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
        Ответ строится только по найденным фрагментам библиотеки. Если опоры нет, API вернёт
        «не найдено». Список и история диалогов загружаются с сервера; в этой вкладке
        запоминается только выбранный диалог.
      </p>

      {historyError ? <ErrorNotice error={historyError} /> : null}
      {sendError ? <ErrorNotice error={sendError} /> : null}

      <div className="chat-grid">
      <section className="panel chat-panel" aria-labelledby="rag-chat-title">
        <h3 id="rag-chat-title">Вопросы по библиотеке</h3>
        {historyLoading && messages.length === 0 ? (
          <p className="meta">Загрузка истории…</p>
        ) : messages.length === 0 ? (
          <div className="empty-state">
            <p>Задайте вопрос по загруженным документам.</p>
            <p className="meta">
              Например: «Что говорится в документах о привязанности?». Цитаты приходят только из
              ответа API.
            </p>
          </div>
        ) : (
          <div className="chat-messages" aria-live="polite">
            {messages.map((message) => {
              const usage = messageUsage[message.id];
              return (
                <article
                  key={message.id}
                  className={`chat-message chat-message-${message.role}`}
                >
                  <div className="chat-message-head">
                    <span className="chat-role">
                      {message.role === 'user' ? 'Вы' : 'RAG-чат'}
                    </span>
                    {message.role === 'assistant' && message.found === false ? (
                      <span className="tag">не найдено</span>
                    ) : null}
                  </div>
                  <p className="chat-text">{message.content}</p>
                  {message.role === 'assistant' && message.found === false ? (
                    <p className="notice notice-info inline-notice">В библиотеке не найдено.</p>
                  ) : null}
                  {message.role === 'assistant' ? (
                    <CitationList citations={message.citations} />
                  ) : null}
                  {message.role === 'assistant' && message.trace_id ? (
                    <p className="meta">
                      trace_id: <code>{message.trace_id}</code>
                    </p>
                  ) : null}
                  {message.role === 'assistant' && usage ? (
                    <p className="meta">
                      LLM: {usage.prompt_tokens} / {usage.completion_tokens} токенов,{' '}
                      {formatCost(usage.cost_usd)}; embeddings: {usage.embedding_tokens} токенов,{' '}
                      {formatCost(usage.embedding_cost_usd)}; всего {formatCost(usage.total_cost_usd)}
                    </p>
                  ) : null}
                </article>
              );
            })}
            <div ref={chatEndRef} />
          </div>
        )}
        {sending ? <p className="meta">Идёт поиск и подготовка ответа…</p> : null}

        <form className="chat-form" onSubmit={handleSubmit}>
          <label htmlFor="rag-question">Вопрос по библиотеке</label>
          <textarea
            id="rag-question"
            rows={3}
            value={input}
            disabled={sending}
            onChange={(event) => setInput(event.target.value)}
            placeholder="Например: Что говорится в документах о привязанности?"
          />
          <div className="form-actions">
            <button
              type="submit"
              className="primary"
              disabled={sending || input.trim().length === 0}
            >
              {sending ? 'Отправка…' : 'Отправить'}
            </button>
            <span className="meta">Без источника API возвращает «В библиотеке не найдено».</span>
          </div>
        </form>
      </section>

      <section className="panel" aria-labelledby="rag-threads-title">
        <h3 id="rag-threads-title">Мои диалоги</h3>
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
      </div>
    </>
  );
}
