/** Pure grouping of history lines into séances, free of imports so it can be tested in plain Node. */

/** A run of lines with no gap longer than this is one séance. */
export const SESSION_GAP_MS = 30 * 60 * 1000

export type Entry = { id: string; t: number; role: 'user' | 'jarvis'; text: string }
export type Seance = { start: number; end: number; entries: Entry[] }

/** Group lines into séances (gap > 30 min starts a new one). */
export function groupSeances(list: Entry[]): Seance[] {
  const out: Seance[] = []
  for (const e of list) {
    const last = out[out.length - 1]
    if (last && e.t - last.end <= SESSION_GAP_MS) {
      last.entries.push(e)
      last.end = e.t
    } else {
      out.push({ start: e.t, end: e.t, entries: [e] })
    }
  }
  return out
}
