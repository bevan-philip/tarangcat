/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** The Tarang origin, without a trailing slash; unset or '' means same-origin. */
  readonly TARANG_API_BASE?: string
}
