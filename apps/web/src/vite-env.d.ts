/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Базовый адрес API. По умолчанию — same-origin `/api`. */
  readonly VITE_API_BASE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
