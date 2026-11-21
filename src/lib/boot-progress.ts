/**
 * The start-up percentage. It follows the clock, not the real work: the app waits DUREE_MS for the
 * screen, then for the voice and microphone, which can take a few seconds more. So the value eases up
 * to 97 %, then creeps toward 99 % for as long as the hand-over takes; 100 % is only ever shown on the
 * "ready" frame. No imports, so it runs in plain Node for tests.
 */

/** The wait App imposes before the live interface takes over (App.tsx, `waitBoot`). */
export const DUREE_MS = 9200

/** Progress, 0 to 1, `ms` after the start. `passe`: the wait was skipped, so the screen is nearly done. */
export function avancement(ms: number, passe = false): number {
  const r = Math.min(1, Math.max(0, ms / DUREE_MS))
  let p = 0.97 * (r * r * (3 - 2 * r)) // smoothstep: eases in and out
  if (ms > DUREE_MS) p = 0.97 + 0.02 * (1 - Math.exp(-(ms - DUREE_MS) / 3000))
  return passe ? Math.max(p, 0.99) : p
}
