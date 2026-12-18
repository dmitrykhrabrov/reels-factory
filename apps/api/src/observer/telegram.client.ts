import type { ObserverConfig } from './observer-config';

export class TelegramUnavailableError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'TelegramUnavailableError';
  }
}

export interface TelegramSendResult {
  messageId: number | null;
}

/**
 * Telegram Bot API, только исходящие сообщения владельцу (Q-S3-2). Токен/chat id
 * не логируются и не возвращаются. Входящие webhook/polling не используются.
 */
export async function sendTelegramMessage(
  config: Pick<ObserverConfig, 'TELEGRAM_BOT_TOKEN' | 'TELEGRAM_CHAT_ID' | 'TELEGRAM_API_BASE_URL' | 'MONITORING_DELIVERY_TIMEOUT_MS'>,
  text: string,
  fetchImpl: typeof fetch = fetch,
): Promise<TelegramSendResult> {
  if (!config.TELEGRAM_BOT_TOKEN || !config.TELEGRAM_CHAT_ID) {
    throw new TelegramUnavailableError('TELEGRAM_NOT_CONFIGURED', 'TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID не заданы');
  }
  const url = `${config.TELEGRAM_API_BASE_URL.replace(/\/+$/, '')}/bot${config.TELEGRAM_BOT_TOKEN}/sendMessage`;
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        chat_id: config.TELEGRAM_CHAT_ID,
        text,
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(config.MONITORING_DELIVERY_TIMEOUT_MS),
    });
  } catch {
    throw new TelegramUnavailableError('TELEGRAM_UNAVAILABLE', 'Telegram Bot API недоступен');
  }
  if (!response.ok) {
    throw new TelegramUnavailableError(`TELEGRAM_HTTP_${response.status}`, `Telegram Bot API вернул HTTP ${response.status}`);
  }
  let messageId: number | null = null;
  try {
    const data = (await response.json()) as { ok?: unknown; result?: { message_id?: unknown } };
    if (data.ok === false) {
      throw new TelegramUnavailableError('TELEGRAM_API_ERROR', 'Telegram Bot API отклонил сообщение');
    }
    if (typeof data.result?.message_id === 'number') messageId = data.result.message_id;
  } catch (error) {
    if (error instanceof TelegramUnavailableError) throw error;
    // Тело ответа не критично: сообщение уже принято.
  }
  return { messageId };
}
