import { createApiClient } from '@reels/api-client';

function resolveBaseUrl(): string {
  const configured = import.meta.env.VITE_API_BASE_URL;
  if (typeof configured === 'string' && configured.trim().length > 0) {
    return configured.trim();
  }
  return '/api';
}

export const api = createApiClient({ baseUrl: resolveBaseUrl() });

const TOKEN_STORAGE_KEY = 'reels.access_token';

/** Токен живёт только в памяти и sessionStorage вкладки; в логи и URL не попадает. */
export function restoreAccessToken(): string | null {
  let token: string | null = null;
  try {
    token = window.sessionStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    token = null;
  }
  api.setToken(token);
  return token;
}

export function setAccessToken(token: string | null): void {
  api.setToken(token);
  try {
    if (token === null) {
      window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    } else {
      window.sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
    }
  } catch {
    // sessionStorage может быть недоступен (приватный режим/политика браузера).
  }
}
