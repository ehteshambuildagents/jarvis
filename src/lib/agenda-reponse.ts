/** Pure helpers for the agenda card, kept free of imports so they can be tested in plain Node. */

/** Longest answer kept. */
export const MAX_CHARS = 1500

export type TurnLike = { role: 'user' | 'jarvis'; text: string }

export const dayKey = (t: number) => {
  const d = new Date(t)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/**
 * JARVIS's answer to the question asked at `baseline` (the index the user's
 * line takes in `turns`): his lines that follow, up to the next user line.
 * Pure, so it can be tested without a browser.
 */
export function reponseApres(turns: TurnLike[], baseline: number): string {
  const first = turns[baseline]
  if (!first || first.role !== 'user') return ''
  const parts: string[] = []
  for (let i = baseline + 1; i < turns.length; i++) {
    if (turns[i].role === 'user') break
    parts.push(turns[i].text)
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim().slice(0, MAX_CHARS)
}
