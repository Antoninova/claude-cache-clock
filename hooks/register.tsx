import { atom, read, update } from 'claude-code'
import type { EngineInterface, ModelUsage, Register } from 'claude-code'

import type { CacheTtl, Clock } from '../types'

// Prices relative to one uncached input token (Anthropic's published ratios).
const READ = 0.1
const WRITE: Record<CacheTtl, number> = { '5m': 1.25, '1h': 2 }
const OUTPUT = 5

const TTL_MS: Record<CacheTtl, number> = { '5m': 300_000, '1h': 3_600_000 }
// How long before expiry a keep-alive ping goes out.
const MARGIN_MS: Record<CacheTtl, number> = { '5m': 60_000, '1h': 6 * 60_000 }
const DEFAULT_HOURS = 4
const MAX_HOURS = 24

const EMPTY: Clock = {
  lastAt: 0,
  ttl: null,
  contextTokens: 0,
  warmUntil: null,
  pings: 0,
  pingCost: 0,
  note: null,
}

const clock = atom({ plugin: 'cache-clock', key: 'clock' } as const, EMPTY, {
  shape: 'clock-1',
})
const tick = atom({ plugin: 'cache-clock', key: 'tick' } as const, 0)

// True while a keep-alive ping is out, so its request is not taken for the chat's.
let pinging = false

const ttlOf = (s: Clock): CacheTtl => s.ttl ?? '1h'

const cost = (u: ModelUsage, ttl: CacheTtl) =>
  u.input_tokens +
  u.cache_read_input_tokens * READ +
  u.cache_creation_input_tokens * WRITE[ttl] +
  u.output_tokens * OUTPUT

const k = (n: number) =>
  n >= 1_000_000
    ? `${(n / 1_000_000).toFixed(1)}M`
    : n >= 1000
      ? `${Math.round(n / 1000)}k`
      : `${Math.round(n)}`

const span = (ms: number) => {
  const min = Math.max(0, Math.ceil(ms / 60_000))
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  const m = min % 60
  return m === 0 ? `${h} h` : `${h} h ${m} min`
}

/** Coming back to a cold cache, against a warm one plus the pings that kept it. */
const saving = (s: Clock) => {
  const cold = s.contextTokens * WRITE[ttlOf(s)]
  const warm = s.contextTokens * READ + s.pingCost
  return { cold, saved: cold - warm }
}

async function stopWarm($: EngineInterface, note: string | null) {
  await update($, clock, s => ({ ...s, warmUntil: null, note }))
}

async function ping($: EngineInterface) {
  pinging = true
  try {
    const at = await $.clock.now()
    const r = await $.model.fork({
      prompt:
        'Automatic cache keep-alive ping from the cache-clock mod. You have no tools. ' +
        'Do not think it over: answer only "ok" straight away.',
    })
    if (!r.isAnswered && r.reason === 'nothing-to-fork') {
      await stopWarm($, 'niente da mantenere: la chat non ha ancora una risposta')
      return
    }
    if (r.usage.cache_read_input_tokens === 0) {
      await stopWarm($, 'la cache era già scaduta, mantenimento fermato')
      $.ui.toast('Cache Clock: la cache era già scaduta, mantenimento fermato.')
      return
    }
    await update($, clock, c => ({
      ...c,
      lastAt: at,
      pings: c.pings + 1,
      pingCost: c.pingCost + cost(r.usage, ttlOf(c)),
    }))
  } finally {
    pinging = false
  }
}

async function check($: EngineInterface) {
  await update($, tick, n => (n + 1) % 1_000_000)
  const s = await read($, clock)
  if (s.warmUntil === null || s.lastAt === 0 || pinging) return
  const now = await $.clock.now()
  if (now >= s.warmUntil) {
    await stopWarm($, `mantenimento finito dopo ${s.pings} ping`)
    $.ui.toast('Cache Clock: tempo di mantenimento finito.')
    return
  }
  const ttl = ttlOf(s)
  const left = s.lastAt + TTL_MS[ttl] - now
  if (left <= 0) {
    await stopWarm($, 'la cache è scaduta prima del ping')
    return
  }
  if (left <= MARGIN_MS[ttl]) await ping($)
}

async function startWarm($: EngineInterface, hours: number) {
  const s = await read($, clock)
  if (s.lastAt === 0) return 'Nessuna cache ancora: aspetta la prima risposta di Claude.'
  const now = await $.clock.now()
  if (s.lastAt + TTL_MS[ttlOf(s)] <= now) return 'La cache è già scaduta: non c’è niente da mantenere.'
  const h = Math.min(MAX_HOURS, Math.max(0.5, hours))
  await update($, clock, c => ({
    ...c,
    warmUntil: now + h * 3_600_000,
    pings: 0,
    pingCost: 0,
    note: null,
  }))
  const warning =
    ttlOf(s) === '5m'
      ? ' Attenzione: questa chat ha la cache da 5 minuti, e un ping ogni 4 minuti costa più di quanto fa risparmiare.'
      : ''
  return `Cache mantenuta attiva per ${span(h * 3_600_000)}.${warning}`
}

async function status($: EngineInterface) {
  const s = await read($, clock)
  if (s.lastAt === 0) return 'Cache Clock: nessuna risposta ancora in questa chat.'
  const now = await $.clock.now()
  const ttl = ttlOf(s)
  const left = s.lastAt + TTL_MS[ttl] - now
  const { cold, saved } = saving(s)
  const pingCost = s.contextTokens * READ
  const lines = [
    `Cache (${s.ttl ?? '1h, stimata'}): ${left > 0 ? `scade tra ${span(left)}` : `scaduta da ${span(-left)}`}.`,
    `Contesto della chat: ${k(s.contextTokens)} token.`,
    `Se torni con la cache scaduta: ≈ ${k(cold)} token-equivalenti (riscrittura a ×${WRITE[ttl]}).`,
    `Se la cache è ancora attiva: ≈ ${k(s.contextTokens * READ)} (lettura a ×${READ}).`,
    `Ogni ping di mantenimento costa ≈ ${k(pingCost)}: ${
      ttl === '1h'
        ? `conviene finché i ping sono meno di ${Math.floor((WRITE['1h'] - READ) / READ)}, cioè circa ${Math.floor((WRITE['1h'] - READ) / READ)} ore.`
        : 'con la cache da 5 minuti non conviene.'
    }`,
  ]
  if (s.warmUntil !== null || s.pings > 0) {
    lines.push(
      `Mantenimento: ${s.pings} ping, costo ≈ ${k(s.pingCost)}; risparmio stimato ≈ ${k(saved)} (${
        cold > 0 ? Math.round((saved / cold) * 100) : 0
      }%).`,
    )
  }
  lines.push('Stime fatte con i rapporti di prezzo ufficiali: un token letto dalla cache vale 0,1 di un token normale.')
  return lines.join('\n')
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'cache',
      description:
        'Cache Clock: stato della cache; "/cache warm 6" la tiene attiva 6 ore; "/cache stop" ferma',
    })
    $.clock.every(15_000, () => void check($))
    return next(e)
  })

  on('command.run', { command: 'cache' }, async ($, e) => {
    const [word, num] = e.args.trim().split(/\s+/)
    if (word === 'warm' || word === 'on' || word === 'mantieni') {
      const hours = Number(num)
      return {
        text: await startWarm($, Number.isFinite(hours) && hours > 0 ? hours : DEFAULT_HOURS),
      }
    }
    if (word === 'stop' || word === 'off') {
      const s = await read($, clock)
      await stopWarm($, null)
      return { text: `Mantenimento fermato dopo ${s.pings} ping.` }
    }
    return { text: await status($) }
  })

  // The main thread's requests are what the cache holds: note when each went out.
  on('turn.step', async function* ($, e, next) {
    if (e.agentId !== undefined || pinging) return yield* next(e)
    const at = await $.clock.now()
    const r = yield* next(e)
    const u = r.usage
    if (u && (u.cache_read_input_tokens > 0 || u.cache_creation_input_tokens > 0)) {
      const ttl: CacheTtl | null =
        (u.ephemeral_1h_input_tokens ?? 0) > 0
          ? '1h'
          : (u.ephemeral_5m_input_tokens ?? 0) > 0
            ? '5m'
            : null
      await update($, clock, s => ({
        ...s,
        lastAt: at,
        ttl: ttl ?? s.ttl,
        contextTokens:
          u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens + u.output_tokens,
      }))
    }
    return r
  })

  // A real message renews the cache itself: keep-warm has done its job.
  on('prompt.submit', async ($, e, next) => {
    try {
      const s = await read($, clock)
      if (s.warmUntil !== null) {
        const { saved } = saving(s)
        await stopWarm(
          $,
          s.pings > 0 ? `bentornato: ${s.pings} ping, risparmio stimato ≈ ${k(saved)} token-equivalenti` : null,
        )
      }
    } catch {
      // Never hold up a message over the clock's own bookkeeping.
    }
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    await read($, tick)
    const s = await read($, clock)
    if (e.props.hasSurvey || s.lastAt === 0) return next(e)

    const { Box, Button, Text } = $.ui.resolve(e)
    const now = await $.clock.now()
    const left = s.lastAt + TTL_MS[ttlOf(s)] - now
    const isWarm = s.warmUntil !== null
    const label = left > 0 ? `⏱ Cache ${span(left)}` : `❄ Cache scaduta da ${span(-left)}`
    const extra = isWarm
      ? ` · 🔥 attiva ancora ${span((s.warmUntil ?? now) - now)} · ${s.pings} ping`
      : s.note
        ? ` · ${s.note}`
        : ''

    return (
      <Box>
        <Text dimColor>
          {label} · {k(s.contextTokens)} token{s.ttl === null ? ' (durata stimata)' : ''}
          {extra}{' '}
        </Text>
        {isWarm ? (
          <Button key="stop" label="Ferma" onPress={() => stopWarm($, null)} />
        ) : left > 0 ? (
          <Button
            key="warm"
            label={`Mantieni attiva ${DEFAULT_HOURS} h`}
            onPress={async () => {
              $.ui.toast(await startWarm($, DEFAULT_HOURS))
            }}
          />
        ) : null}
      </Box>
    )
  })
}
