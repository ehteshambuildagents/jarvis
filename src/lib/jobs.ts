/**
 * Client of the bridge's read-only dashboard jobs (agenda, quote requests in
 * Gmail, Google visibility, site health) — see bridge/jobs.mjs.
 *
 * The bridge does the work and caches it (30 min for the agenda, 1 h for Gmail,
 * 6 h for Google, 1 min for the site), so asking again is cheap. Each result is
 * also kept in localStorage so the panels show the last known state instantly.
 * Nothing starts until `startJobs()` is called, at power-up: opening the page
 * must not, on its own, ask Claude anything.
 */
import { useSyncExternalStore } from 'react'
import { BRIDGE_HTTP_URL } from '../config'
import { chargerFacturesDuPont } from './suivi'

export type Agenda = {
  events: { start: string | null; end: string | null; allDay: boolean; title: string; location: string | null }[]
  /** The next seven days, tomorrow first. Absent in data stored before this existed. */
  upcoming?: { date: string; start: string | null; end: string | null; allDay: boolean; title: string; location: string | null }[]
}
export type Devis = { count: number; items: { from: string; subject: string; date: string | null }[] }
export type Visibilite =
  | { unavailable: true; reason: string }
  | {
      unavailable: false
      clicks: number
      impressions: number
      ctr: number
      position: number
      period: string
      previous: { clicks: number; impressions: number } | null
    }
export type Site = {
  up: boolean
  status: number
  firstByteMs?: number
  totalMs?: number
  bytes?: number
  url?: string
  error?: string
  checkedAt: number
}
export type JobData = { agenda: Agenda; devis: Devis; visibilite: Visibilite; site: Site }
export type JobName = keyof JobData

export type JobState<N extends JobName> = {
  data: JobData[N] | null
  /** When the data was produced (ms). */
  at: number | null
  loading: boolean
  /** Why the last attempt failed, if it did. `data` may still hold an older result. */
  error: string | null
}

const POLL_MS: Record<JobName, number> = { site: 120_000, agenda: 600_000, devis: 900_000, visibilite: 3_600_000 }
const TIMEOUT_MS: Record<JobName, number> = { site: 20_000, agenda: 120_000, devis: 120_000, visibilite: 180_000 }
const RETRY_MS = 25_000
const MAX_RETRIES = 3
const NAMES = Object.keys(POLL_MS) as JobName[]

// Light shape checks: stored or received data is only ever printed as text, but
// a damaged copy must not crash a panel.
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const CHECK: Record<JobName, (v: unknown) => boolean> = {
  agenda: (v) => isObj(v) && Array.isArray(v.events),
  devis: (v) => isObj(v) && Array.isArray(v.items) && typeof v.count === 'number',
  visibilite: (v) => isObj(v) && typeof v.unavailable === 'boolean',
  site: (v) => isObj(v) && typeof v.up === 'boolean',
}

const cacheKey = (n: JobName) => `jarvis.job.${n}.v1`

function loadCached<N extends JobName>(n: N): JobState<N> {
  const empty: JobState<N> = { data: null, at: null, loading: false, error: null }
  try {
    const raw = localStorage.getItem(cacheKey(n))
    if (!raw) return empty
    const d = JSON.parse(raw)
    if (isObj(d) && typeof d.at === 'number' && CHECK[n](d.data)) return { ...empty, data: d.data as JobData[N], at: d.at }
  } catch {
    /* ignore a damaged cache */
  }
  return empty
}

const states = Object.fromEntries(NAMES.map((n) => [n, loadCached(n)])) as { [N in JobName]: JobState<N> }
const listeners = new Set<() => void>()
const inFlight = new Set<JobName>()

function set<N extends JobName>(n: N, next: JobState<N>) {
  ;(states as Record<JobName, JobState<JobName>>)[n] = next as JobState<JobName>
  for (const l of listeners) l()
}

/** Ask the bridge for a job. `force` is the Refresh button (the bridge still rate-limits it). */
export async function refreshJob(name: JobName, force = false): Promise<void> {
  if (inFlight.has(name)) return
  inFlight.add(name)
  const before = states[name]
  set(name, { ...before, loading: true })
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS[name])
  try {
    const res = await fetch(`${BRIDGE_HTTP_URL}/job/${name}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refresh: force }),
      signal: ctl.signal,
    })
    if (!res.ok) throw new Error(`pont : erreur ${res.status}`)
    const body = (await res.json()) as { ok?: boolean; at?: number; data?: unknown; error?: string }
    if (body.ok && typeof body.at === 'number' && CHECK[name](body.data)) {
      try {
        localStorage.setItem(cacheKey(name), JSON.stringify({ at: body.at, data: body.data }))
      } catch {
        /* quota or private mode */
      }
      set(name, { data: body.data as JobData[typeof name], at: body.at, loading: false, error: body.error ?? null })
    } else {
      set(name, { ...states[name], loading: false, error: typeof body.error === 'string' ? body.error : 'réponse invalide' })
    }
  } catch (err) {
    const msg = ctl.signal.aborted ? 'délai dépassé' : err instanceof TypeError ? 'pont injoignable' : (err as Error).message
    set(name, { ...states[name], loading: false, error: msg })
  } finally {
    clearTimeout(timer)
    inFlight.delete(name)
  }
}

let started = false
/** Load everything once at power-up, retry the failures a few times, then keep polling. */
export function startJobs() {
  if (started) return
  started = true
  void chargerFacturesDuPont()
  for (const name of NAMES) {
    let retries = 0
    const attempt = async () => {
      await refreshJob(name, false)
      // The account's connectors finish connecting a little after the bridge starts.
      if (states[name].error && !states[name].data && retries < MAX_RETRIES) {
        retries++
        setTimeout(attempt, RETRY_MS)
      }
    }
    void attempt()
    setInterval(() => void refreshJob(name, false), POLL_MS[name])
  }
}

export function useJob<N extends JobName>(name: N): JobState<N> & { reload: () => void } {
  const state = useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => states[name],
  )
  return { ...state, reload: () => void refreshJob(name, true) }
}
