import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { useStore } from '../store'
import { skipBoot } from '../lib/boot-skip'
import { avancement, DUREE_MS } from '../lib/boot-progress'

/**
 * The start-up screen: one large percentage over a glowing progress bar, with the boot log
 * filling in underneath.
 *
 * The percentage follows the clock, not the real work: the app waits 9.2 s for the sequence and
 * then for the voice and microphone, which can take a few more seconds. So the bar eases up to
 * 97 %, then creeps toward 99 % for as long as the hand-over takes, and only reads 100 % on the
 * "ready" frame shown as the main screen takes over (see lib/boot-progress.ts).
 *
 * A click or Enter / Space / Escape skips the wait (the app moves on at once).
 *
 * Everything is CSS: nothing to load, nothing that can arrive late and stall the first frame.
 */

/** Skip requests are ignored this long after the sequence starts (a double-click on the start button). */
const SKIP_GUARD_MS = 800
/** The "ready" frame held at 100 %, then the burst of light over the welcome screen. */
const PRET_MS = 1200

const ETAPES = [
  'ALIMENTATION PRINCIPALE',
  'STABILISATION DU RÉACTEUR',
  'LIAISON AVEC LE PONT LOCAL',
  'CHARGEMENT DES MODULES',
  'SOMME DE CONTRÔLE',
  'INTERFACE PRÊTE',
]

export function Boot() {
  const phase = useStore((s) => s.phase)
  const bootStep = useStore((s) => s.bootStep)
  const reduced = useReducedMotion()
  const [t, setT] = useState(0)
  const [passe, setPasse] = useState(false)
  const [pret, setPret] = useState(false)
  const [phasePrec, setPhasePrec] = useState(phase)
  const debut = useRef(0)

  // One clock: elapsed milliseconds since the boot phase began, over wall-clock time (setInterval,
  // not requestAnimationFrame, which browsers pause in a background tab).
  useEffect(() => {
    if (phase !== 'boot') {
      setT(0)
      setPasse(false)
      return
    }
    const start = Date.now()
    debut.current = start
    setT(0)
    const id = setInterval(() => setT(Date.now() - start), 50)
    return () => clearInterval(id)
  }, [phase])

  // The "ready" frame: only on the way out of a real boot, never at page load or after a failed start.
  // Decided during the render that sees the phase change, not in an effect after it: an effect runs
  // one frame later, and for that frame the main screen would show between the two.
  if (phase !== phasePrec) {
    setPhasePrec(phase)
    if (phasePrec === 'boot' && phase !== 'boot' && phase !== 'offline') setPret(true)
    else if (phase === 'offline') setPret(false)
  }
  useEffect(() => {
    if (!pret) return
    const id = setTimeout(() => setPret(false), PRET_MS)
    return () => clearTimeout(id)
  }, [pret])

  // Skip: a click anywhere, or Enter / Space / Escape.
  useEffect(() => {
    if (phase !== 'boot') return
    const passer = () => {
      // The first moments are protected: a double-click on the start button must not skip the screen.
      if (Date.now() - debut.current < SKIP_GUARD_MS) return
      setPasse(true)
      skipBoot()
    }
    const touche = (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape') passer()
    }
    window.addEventListener('keydown', touche)
    window.addEventListener('pointerdown', passer)
    return () => {
      window.removeEventListener('keydown', touche)
      window.removeEventListener('pointerdown', passer)
    }
  }, [phase])

  if (phase !== 'boot') {
    return pret ? (
      <div className={`boot boot-pret${reduced ? ' boot-pret-court' : ''}`} aria-hidden="true">
        <Progression pct={100} lignes={ETAPES.length} etape="SYSTÈME PRÊT" />
        {!reduced && <div className="boot-burst" />}
      </div>
    ) : null
  }

  const p = avancement(t, passe)
  const pct = Math.min(99, Math.floor(p * 100))
  const lignes = Math.min(ETAPES.length, 1 + Math.floor(p * ETAPES.length))
  // Past the sequence's own length the screen is waiting on something real: say what, and for how long.
  const attente =
    bootStep && t > DUREE_MS ? `En attente : ${bootStep.label} · ${Math.max(0, Math.floor((Date.now() - bootStep.since) / 1000))} s` : undefined

  return (
    <AnimatePresence>
      <motion.div className="boot" initial={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.4 }}>
        <Progression
          pct={pct}
          lignes={lignes}
          etape={attente ?? ETAPES[lignes - 1]}
          attente={attente}
        />
        <div className="boot-skip">clic ou touche pour passer</div>
      </motion.div>
    </AnimatePresence>
  )
}

/** The screen itself: title, big percentage, bar, and the log under it. */
function Progression({ pct, lignes, etape, attente }: { pct: number; lignes: number; etape: string; attente?: string }) {
  return (
    <div className="boot-prog" style={{ ['--pct' as string]: pct }}>
      <span className="boot-coin boot-coin-hg" />
      <span className="boot-coin boot-coin-hd" />
      <span className="boot-coin boot-coin-bg" />
      <span className="boot-coin boot-coin-bd" />

      <div className="boot-prog-tete">
        <span className="boot-prog-titre">INITIALISATION SYSTÈME</span>
        <span className="boot-prog-etape">{etape}</span>
      </div>

      <div className="boot-pct" aria-label={`${pct} pour cent`}>
        <span className="boot-pct-n">{pct}</span>
        <span className="boot-pct-u">%</span>
      </div>

      <div className="boot-rail">
        <div className="boot-rail-plein" />
        {Array.from({ length: 9 }, (_, i) => (
          <span key={i} className="boot-rail-rep" style={{ left: `${(i + 1) * 10}%` }} />
        ))}
      </div>
      <div className="boot-rail-echelle">
        <span>0</span>
        <span>50</span>
        <span>100</span>
      </div>

      <ul className="boot-journal">
        {ETAPES.slice(0, lignes).map((l, i) => (
          <li key={l} className={i < lignes - 1 || pct === 100 ? 'ok' : ''}>
            {l}
          </li>
        ))}
        {attente && <li className="attente">{attente}</li>}
      </ul>
    </div>
  )
}
