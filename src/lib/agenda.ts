/**
 * "Agenda du jour": the card has no feed of its own. Asking for it makes JARVIS
 * read the calendar out loud like any other question, and this module keeps his
 * answer so it stays on screen afterwards (in this browser's localStorage, key
 * `jarvis.agenda.v1`, one answer, replaced at each refresh).
 *
 * Nothing is invented here: the card shows exactly what he answered, when.
 */
import { useSyncExternalStore } from 'react'
import { useStore } from '../store'
import { dayKey, reponseApres } from './agenda-reponse'

const KEY = 'jarvis.agenda.v1'
/** The answer counts as finished once nothing has changed for this long. */
const SETTLE_MS = 1800
/** Give up waiting for an answer that never comes (bridge down, interrupted). */
const GIVE_UP_MS = 90_000

export type Agenda = { day: string; at: number; text: string }

let current: Agenda | null = load()
const listeners = new Set<() => void>()

function load(): Agenda | null {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    const d = JSON.parse(raw)
    if (d && typeof d.text === 'string' && typeof d.at === 'number' && typeof d.day === 'string') return d
  } catch {
    /* storage blocked or damaged: show nothing rather than break the screen */
  }
  return null
}

function save(a: Agenda) {
  current = a
  try {
    localStorage.setItem(KEY, JSON.stringify(a))
  } catch {
    /* quota or private mode: kept for this page only */
  }
  for (const l of listeners) l()
}

export function useAgenda(): Agenda | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => current,
  )
}

let pending: { baseline: number; since: number } | null = null

/** Call right before asking for the agenda: remember where the answer will land. */
export function attendreAgenda() {
  pending = { baseline: useStore.getState().turns.length, since: Date.now() }
}

let started = false
export function startAgendaCapture() {
  if (started) return
  started = true
  let timer: ReturnType<typeof setTimeout> | undefined

  const check = () => {
    if (!pending) return
    if (Date.now() - pending.since > GIVE_UP_MS) {
      pending = null
      return
    }
    const s = useStore.getState()
    // Still working or speaking: look again shortly.
    if (s.phase === 'thinking' || s.phase === 'tooling' || s.phase === 'speaking') {
      timer = setTimeout(check, 700)
      return
    }
    const text = reponseApres(s.turns, pending.baseline)
    if (!text) {
      timer = setTimeout(check, 700)
      return
    }
    pending = null
    const now = Date.now()
    save({ day: dayKey(now), at: now, text })
  }

  useStore.subscribe((s, prev) => {
    if (!pending) return
    if (s.turns === prev.turns && s.phase === prev.phase) return
    clearTimeout(timer)
    timer = setTimeout(check, SETTLE_MS)
  })
}
