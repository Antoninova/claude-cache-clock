export type CacheTtl = '5m' | '1h'

export type Clock = {
  /** Start of the last main-thread request that read or wrote the cache (ms). */
  lastAt: number
  /** Cache lifetime the API reported; null until a write names one. */
  ttl: CacheTtl | null
  /** Tokens of the conversation the next request re-sends. */
  contextTokens: number
  /** Keep-warm is on until this moment (ms); null when off. */
  warmUntil: number | null
  /** Keep-alive pings sent in the current keep-warm run. */
  pings: number
  /** What those pings cost, in input-token equivalents. */
  pingCost: number
  /** Last thing worth telling the person about keep-warm. */
  note: string | null
}

declare module 'claude-code' {
  interface PluginState {
    'cache-clock': { clock: Shaped<Clock>; tick: number }
  }
}
