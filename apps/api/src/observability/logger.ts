import pino from 'pino';

/** JSON-логи без секретов и тел запросов. Полные промпты/ответы сюда не попадают. */
export function createLogger(service: string) {
  return pino({
    name: service,
    level: process.env.LOG_LEVEL ?? 'info',
    base: { service },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'headers.authorization',
        'authorization',
        'password',
        '*.password',
        'access_token',
        '*.access_token',
        'apiKey',
        'LLM_API_KEY',
      ],
      censor: '[redacted]',
    },
  });
}
