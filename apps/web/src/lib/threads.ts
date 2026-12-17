/**
 * Выбранный thread — только UI-состояние вкладки.
 *
 * Список диалогов и их история загружаются с сервера (listAssistantThreads /
 * listRagChatThreads и GET .../threads/{id}); sessionStorage хранит лишь id
 * последнего выбранного диалога, чтобы после перезагрузки вкладки открыть его
 * снова. Токен сюда не попадает.
 */
export type ThreadKind = 'assistant' | 'rag';

function currentKey(kind: ThreadKind, userId: string): string {
  return `reels.${kind}.current.${userId}`;
}

function storage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function loadCurrentThreadId(kind: ThreadKind, userId: string): string | null {
  const store = storage();
  if (!store) return null;
  const value = store.getItem(currentKey(kind, userId));
  return value && value.length > 0 ? value : null;
}

export function saveCurrentThreadId(
  kind: ThreadKind,
  userId: string,
  threadId: string | null,
): void {
  const store = storage();
  if (!store) return;
  try {
    if (threadId === null) store.removeItem(currentKey(kind, userId));
    else store.setItem(currentKey(kind, userId), threadId);
  } catch {
    // sessionStorage может быть недоступен.
  }
}

export function clearThreadState(userId: string): void {
  const store = storage();
  if (!store) return;
  for (const kind of ['assistant', 'rag'] as const) {
    try {
      store.removeItem(currentKey(kind, userId));
    } catch {
      // ignore
    }
  }
}
