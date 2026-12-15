/**
 * Ключ идемпотентности для create/select.
 * Тот же ключ повторно используется только для повтора того же пользовательского действия.
 */
export function newIdempotencyKey(): string {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') {
    try {
      return cryptoApi.randomUUID();
    } catch {
      // В некоторых окружениях Hermes randomUUID недоступен.
    }
  }
  const partA = Math.random().toString(36).slice(2);
  const partB = Math.random().toString(36).slice(2);
  return `idem-${Date.now().toString(36)}-${partA}${partB}`;
}
