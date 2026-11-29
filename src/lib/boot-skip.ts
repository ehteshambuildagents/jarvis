/**
 * The start-up sequence waits a fixed time before the live interface takes over.
 * A click or a key may cut that wait short: `waitBoot` resolves after `ms` or as soon as
 * `skipBoot` is called, whichever comes first. No imports, so it runs in plain Node for tests.
 */
let pending: (() => void) | null = null

export function waitBoot(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const end = () => {
      clearTimeout(timer)
      if (pending === end) pending = null
      resolve()
    }
    const timer = setTimeout(end, ms)
    pending = end
  })
}

/** Cuts the current wait short. Returns false when nothing was waiting (already skipped, or not booting). */
export function skipBoot(): boolean {
  if (!pending) return false
  const fin = pending
  pending = null
  fin()
  return true
}
