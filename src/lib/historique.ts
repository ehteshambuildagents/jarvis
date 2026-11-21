/**
 * Compact history of what was said, kept in this browser (localStorage) so the
 * dashboard and the galaxy still have something to show after a reload.
 *
 * What is stored: for each line, its role, a timestamp and the first 160
 * characters of its text. At most MAX_ENTRIES lines, oldest dropped first. Nothing
 * leaves the machine. `effacerHistorique()` wipes it; so does clearing site data.
 *
 * A "séance" is a run of lines with no gap longer than SESSION_GAP_MS.
 */
import { useSyncExternalStore } from 'react'
import { useStore } from '../store'
import type { Entry } from './seances'

export { groupSeances, SESSION_GAP_MS } from './seances'
export type { Entry, Seance } from './seances'

const KEY = 'jarvis.historique.v1'
const MAX_ENTRIES = 300
const MAX_TEXT = 160

let entries: Entry[] = load()
const listeners = new Set<() => void>()

function load(): Entry[] {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return []
    const data = JSON.parse(raw)
    if (!Array.isArray(data)) return []
    return data
      .filter(
        (e) =>
          e &&
          typeof e.id === 'string' &&
          typeof e.t === 'number' &&
          (e.role === 'user' || e.role === 'jarvis') &&
          typeof e.text === 'string',
      )
      .slice(-MAX_ENTRIES)
  } catch {
    return [] // storage blocked or damaged: start empty, never break the screen
  }
}

function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify(entries))
  } catch {
    /* quota or private mode: the history then lives for this page only */
  }
}

function emit() {
  for (const l of listeners) l()
}

/** Ids of lines wiped by effacerHistorique(). The live conversation still holds
 *  them in memory; without this, the next exchange would write them back. */
const erased = new Set<string>()

export function effacerHistorique() {
  for (const t of useStore.getState().turns) erased.add(t.id)
  entries = []
  persist()
  emit()
}

/** Snapshot-stable read for React. */
export function useHistorique(): Entry[] {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => entries,
  )
}

let started = false
const firstSeen = new Map<string, number>()

/**
 * Mirror the live conversation into the history. A line keeps growing while
 * JARVIS streams it, so writes are debounced and the stored text is whatever the
 * line holds when the stream settles.
 */
export function startRecording() {
  if (started) return
  started = true
  let timer: ReturnType<typeof setTimeout> | undefined

  const flush = () => {
    const turns = useStore.getState().turns
    let changed = false
    const next = entries.slice()
    for (const t of turns) {
      if (erased.has(t.id)) continue
      const text = t.text.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT)
      if (!text) continue
      const at = firstSeen.get(t.id) ?? Date.now()
      firstSeen.set(t.id, at)
      const i = next.findIndex((e) => e.id === t.id)
      if (i === -1) {
        next.push({ id: t.id, t: at, role: t.role, text })
        changed = true
      } else if (next[i].text !== text) {
        next[i] = { ...next[i], text }
        changed = true
      }
    }
    if (!changed) return
    entries = next.slice(-MAX_ENTRIES)
    persist()
    emit()
  }

  useStore.subscribe((s, prev) => {
    if (s.turns === prev.turns) return
    for (const t of s.turns) if (!firstSeen.has(t.id)) firstSeen.set(t.id, Date.now())
    clearTimeout(timer)
    timer = setTimeout(flush, 1200)
  })
}
