import { createApiClient, type ApiClient } from '@reels/api-client';

function resolveBaseUrl(): string {
  const configured = process.env.EXPO_PUBLIC_API_BASE_URL;
  return typeof configured === 'string' ? configured.trim() : '';
}

/** Публичный адрес API из EXPO_PUBLIC_API_BASE_URL. Никаких захардкоженных localhost/прод-адресов. */
export const apiBaseUrl = resolveBaseUrl();

let accessToken: string | null = null;
let cachedClient: ApiClient | null = null;

/**
 * Клиент создаётся лениво: без настроенного base URL приложение показывает
 * понятную ошибку конфигурации и не делает сетевых вызовов.
 */
export function getApi(): ApiClient {
  if (apiBaseUrl.length === 0) {
    throw new Error('Не задан EXPO_PUBLIC_API_BASE_URL');
  }
  if (cachedClient === null) {
    cachedClient = createApiClient({ baseUrl: apiBaseUrl, token: accessToken });
  }
  return cachedClient;
}

/** JWT хранится только в памяти процесса; на диск не пишется. */
export function setAccessToken(token: string | null): void {
  accessToken = token;
  if (cachedClient !== null) cachedClient.setToken(token);
}
