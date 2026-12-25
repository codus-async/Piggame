/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Optional absolute (or path) origin of the Cloudflare Worker API. */
  readonly VITE_API_BASE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
