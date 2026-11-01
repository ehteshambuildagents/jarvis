/**
 * Reading a spoken yes or no.
 *
 * The bridge asks before any N3 action (and any N2 one not yet remembered).
 * Only an explicit yes counts: anything unclear, mixed or off-topic is a no.
 * "Toujours" is returned separately and the bridge ignores it for N3.
 */

export type Answer = { ok: boolean; always: boolean; understood: boolean }

const strip = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z' ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

const NO =
  /\b(non|nan|nope|no|annule|annuler|stop|laisse|laisse tomber|surtout pas|pas maintenant|cancel|don't|do not|never|jamais|arrete)\b/
const YES =
  /\b(oui|ouais|yes|yep|yeah|ok|okay|d'accord|dac|vas y|allez|confirme|confirmed|go ahead|do it|affirmatif|fais le|envoie|go)\b/
const ALWAYS = /\b(toujours|a chaque fois|always)\b/

export function parseAnswer(text: string): Answer {
  const t = strip(text)
  if (!t) return { ok: false, always: false, understood: false }
  // A "no" anywhere wins over a "yes": "oui non attends" is not consent.
  if (NO.test(t)) return { ok: false, always: false, understood: true }
  if (YES.test(t)) return { ok: true, always: ALWAYS.test(t), understood: true }
  return { ok: false, always: false, understood: false }
}
