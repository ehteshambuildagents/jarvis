import { useStore } from '../store'
import { PUSH_TO_TALK } from '../config'
import { pressSpace, ptt } from '../lib/actions'

/**
 * The MICRO button.
 *
 * Push-to-talk (the default): hold it to open the microphone, let go to close
 * it. Pointer capture means the release is still delivered if the pointer
 * slides off the button, and every other way a hold can end (window blur, tab
 * hidden, the key going up) is handled in App, so the microphone cannot be left
 * open by accident. Space does the same thing from the keyboard.
 *
 * With VITE_PUSH_TO_TALK=false it is a plain button that starts a turn.
 */
export function Micro() {
  const phase = useStore((s) => s.phase)
  const level = useStore((s) => s.level)

  if (phase === 'offline' || phase === 'boot') return null

  const on = phase === 'listening'
  const handlers = PUSH_TO_TALK
    ? {
        onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
          if (e.button !== 0) return
          e.preventDefault()
          try {
            e.currentTarget.setPointerCapture(e.pointerId)
          } catch {
            /* capture is a safety net, not a requirement */
          }
          ptt(true)
        },
        onPointerUp: () => ptt(false),
        onPointerCancel: () => ptt(false),
        onLostPointerCapture: () => ptt(false),
        onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
      }
    : { onClick: pressSpace }

  const hint = PUSH_TO_TALK
    ? on
      ? 'Parlez… relâchez pour envoyer'
      : 'Maintenez pour parler'
    : on
      ? 'À l’écoute'
      : 'Appuyez pour parler'

  return (
    <div className="micro-wrap">
      <button
        type="button"
        className={`micro${on ? ' on' : ''}`}
        style={{ ['--lvl' as string]: on ? Math.min(1, level * 1.4) : 0 }}
        aria-pressed={on}
        aria-label="Micro"
        title={PUSH_TO_TALK ? 'Maintenir pour parler (ou Espace, ou ⌘ gauche)' : 'Parler (Espace)'}
        {...handlers}
      >
        <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
          <rect x="9" y="3" width="6" height="11" rx="3" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3M8.5 21h7" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </button>
      <span className="micro-hint">{hint}</span>
    </div>
  )
}
