import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { useStore } from '../store'
import { skipBoot } from '../lib/boot-skip'

/**
 * The start-up sequence, rebuilt to the Iron Man boot it is quoting.
 *
 * Four beats, in order, cyan on black:
 *   1. an angular status bar — "INITIALISATION SYSTÈME" — over a scrolling boot log,
 *      with a segmented bar filling left to right;
 *   2. concentric reticle rings assembling inward, then "J.A.R.V.I.S" resolving
 *      beneath them;
 *   3. the armour bust — a wireframe helmet and shoulders drawn line by line, a scan
 *      sweeping down it, the chest reactor lighting at the end;
 *   4. the triangular arc reactor lighting from a dim outline to full glow.
 *
 * When the live interface takes over, a burst of light leaves the centre and fades over
 * whatever is beneath (the welcome screen, which is already opaque), so the main screen
 * is never shown half-dressed.
 *
 * A click or Enter / Space / Escape skips to the last beat (the app then moves on at once).
 *
 * It is one full-frame overlay driven by a small stage clock rather than four
 * components, so the timing is legible in one place. Everything is SVG and CSS
 * — no images to load, nothing that can arrive late and stall the first beat.
 */

/** The stage boundaries, in milliseconds from power-on. App owns the actual hand-off
 *  (9.2 s); this is only for pacing. */
const T = { rings: 2400, suit: 4900, reactor: 7200 }
/** Skip requests are ignored this long after the sequence starts (a double-click on the start button). */
const SKIP_GUARD_MS = 800
/** How long the burst lasts after the hand-off. */
const BURST_MS = 1000

const LOG = [
  'ALIMENTATION PRINCIPALE ........ OK',
  'RÉACTEUR / STABILISATION',
  'LIAISON PONT LOCAL',
  'CHARGEMENT DES MODULES',
  'SOMME DE CONTRÔLE ............. OK',
  'INTERFACE PRÊTE',
]

type Stage = 'bar' | 'rings' | 'suit' | 'reactor'

export function Boot() {
  const phase = useStore((s) => s.phase)
  const reduced = useReducedMotion()
  const [t, setT] = useState(0)
  const [passe, setPasse] = useState(false)
  const [rafale, setRafale] = useState(false)
  const [phasePrec, setPhasePrec] = useState(phase)
  const debut = useRef(0)

  // A single clock: elapsed milliseconds since the boot phase began. Every
  // stage reads from it, so nothing can drift out of step with anything else.
  //
  // Driven by setInterval over wall-clock time, NOT requestAnimationFrame —
  // rAF is throttled to a crawl (and paused outright) whenever the tab is not
  // the focused one, which froze the sequence on its first beat. An interval
  // reading Date.now advances by real elapsed time whatever the browser does
  // with its frame budget: throttling can cost smoothness, never correctness.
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

  // The burst: only on the way out of a real boot, never at page load or after a failed start.
  // Decided during the render that sees the phase change, not in an effect after it: an effect
  // runs one frame later, and for that frame the main screen would show between the two.
  if (phase !== phasePrec) {
    setPhasePrec(phase)
    if (phasePrec === 'boot' && phase !== 'boot' && phase !== 'offline') setRafale(true)
    else if (phase === 'offline') setRafale(false)
  }
  useEffect(() => {
    if (!rafale) return
    const id = setTimeout(() => setRafale(false), BURST_MS)
    return () => clearTimeout(id)
  }, [rafale])

  // Skip: a click anywhere, or Enter / Space / Escape.
  useEffect(() => {
    if (phase !== 'boot') return
    const passer = () => {
      // The first moments are protected: a double-click on the start button must not skip the show.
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

  if (phase !== 'boot') return rafale && !reduced ? <div className="boot-burst" aria-hidden="true" /> : null

  // Skipped: land on the last beat, fully lit, until the app hands over.
  const e = passe ? Math.max(t, T.reactor + 1500) : t

  const stage: Stage = e >= T.reactor ? 'reactor' : e >= T.suit ? 'suit' : e >= T.rings ? 'rings' : 'bar'

  const logShown = passe ? LOG.length : Math.min(LOG.length, Math.floor((e / T.rings) * (LOG.length + 1)))
  const barPct = passe ? 1 : Math.min(1, e / (T.rings - 300))

  return (
    <AnimatePresence>
      <motion.div
        className="boot"
        initial={{ opacity: 1 }}
        exit={{ opacity: 0, filter: 'blur(10px)' }}
        transition={{ duration: 0.8 }}
      >
        {/* ---- beat 1: the status bar, dimming once its work is done ---- */}
        <div className={`boot-bar ${stage !== 'bar' ? 'boot-bar-dim' : ''}`}>
          <div className="boot-bar-frame">
            <span className="boot-bar-title">
              INITIALISATION SYSTÈME<span className="boot-dots">…</span>
              <span className="boot-cursor" />
            </span>
            <div className="boot-seg">
              {Array.from({ length: 22 }, (_, i) => (
                <span
                  key={i}
                  className="boot-seg-cell"
                  data-on={i / 22 < barPct ? '1' : '0'}
                />
              ))}
            </div>
          </div>
          <div className="boot-log">
            {LOG.slice(0, logShown).map((l) => (
              <div key={l} className="boot-log-line">
                {l}
              </div>
            ))}
          </div>
        </div>

        {/* ---- beats 2-4: the centre stage ---- */}
        <div className="boot-stage">
          {stage === 'rings' && <Rings reduced={!!reduced} />}
          {stage === 'suit' && <Suit reduced={!!reduced} />}
          {stage === 'reactor' && <Reactor reduced={!!reduced} t={e - T.reactor} />}
        </div>

        <div className="boot-skip">clic ou touche pour passer</div>
      </motion.div>
    </AnimatePresence>
  )
}

/* ------------------------------------------------------------------ beat 2 */

/** Concentric reticle rings drawing inward, with the name resolving beneath them. */
function Rings({ reduced }: { reduced: boolean }) {
  const ease = 'easeOut'
  const ring = (r: number, delay: number, dash: string, w = 1) => (
    <motion.circle
      cx="0"
      cy="0"
      r={r}
      className="boot-ring"
      strokeDasharray={dash}
      strokeWidth={w}
      initial={reduced ? { opacity: 1 } : { opacity: 0, rotate: -40, scale: 1.15 }}
      animate={{ opacity: 1, rotate: 0, scale: 1 }}
      transition={{ duration: 0.7, delay, ease }}
    />
  )
  return (
    <svg className="boot-rings" viewBox="-160 -160 320 350">
      <g>
        {ring(150, 0.0, '3 6')}
        {ring(128, 0.08, '40 8 12 8', 1.4)}
        {ring(104, 0.16, '2 4')}
        {ring(84, 0.24, '30 6 6 6', 1.6)}
        {ring(60, 0.34, '1 3')}
      </g>
      {/* Beneath the rings: written across them, the letters touched the circles. */}
      <motion.text
        x="0"
        y="178"
        className="boot-name"
        initial={reduced ? { opacity: 1 } : { opacity: 0, letterSpacing: '1.4em' }}
        animate={{ opacity: 1, letterSpacing: '0.42em' }}
        transition={{ duration: 0.7, delay: 0.5, ease }}
      >
        J.A.R.V.I.S
      </motion.text>
    </svg>
  )
}

/* ------------------------------------------------------------------ beat 3 */

/**
 * The right half of the armour bust. Drawn once and mirrored, so both sides are
 * exactly alike. x = 0 is the centre line; y runs from the crown (-132) to the base (120).
 */
function Moitie({ reduced, miroir }: { reduced: boolean; miroir: boolean }) {
  const trace = (d: string, delay: number, dim = false, dur = 1.1) => (
    <motion.path
      className={dim ? 'boot-wire boot-wire-dim' : 'boot-wire'}
      d={d}
      initial={reduced ? { pathLength: 1, opacity: 1 } : { pathLength: 0, opacity: 0 }}
      animate={{ pathLength: 1, opacity: dim ? 0.45 : 0.95 }}
      transition={{ duration: dur, delay, ease: 'easeInOut' }}
    />
  )
  return (
    <g transform={miroir ? 'scale(-1 1)' : undefined}>
      {/* helmet: crown, temple, cheek, jaw, chin */}
      {trace('M0,-132 C27,-132 51,-113 55,-86 L59,-54 C59,-34 51,-16 38,-4 L24,12 L10,21 L0,23', 0)}
      {/* inner edge of the helmet */}
      {trace('M0,-120 C22,-120 42,-105 46,-84 L50,-54 C50,-36 43,-20 32,-9 L20,6 L8,13 L0,15', 0.25, true)}
      {/* brow ridge and forehead line */}
      {trace('M5,-84 L47,-96', 0.4, true, 0.7)}
      {trace('M0,-132 L0,-84', 0.35, true, 0.7)}
      {/* the eye: an angled slit, lit */}
      <motion.path
        className="boot-eye"
        d="M9,-62 L43,-71 L45,-60 L14,-49 Z"
        initial={reduced ? { opacity: 1 } : { opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.6, delay: 1.3 }}
      />
      {/* cheek plate and the mouth grille */}
      {trace('M47,-48 C47,-31 40,-16 30,-4', 0.6, true, 0.8)}
      {trace('M0,-30 L21,-23 L26,-9', 0.7, true, 0.8)}
      {trace('M7,-19 L7,-9 M13,-17 L13,-7 M19,-15 L19,-7', 0.9, true, 0.6)}
      {/* neck, shoulder and pauldron */}
      {trace('M25,15 L28,36 L74,46 L110,54 L118,76 L109,94 L90,98 L66,82 L44,72 L31,67', 0.5)}
      {trace('M74,46 L80,74 M96,56 L99,86 M31,67 L26,100', 0.9, true, 0.8)}
      {/* chest plate */}
      {trace('M44,72 L40,104 M18,74 L14,104', 1.0, true, 0.7)}
    </g>
  )
}

/**
 * The armour bust — a lit wireframe helmet and shoulders, a scan sweeping down it, the
 * chest reactor igniting at the end, with call-outs either side. Not the actual Mark VII
 * geometry, but the same read.
 */
function Suit({ reduced }: { reduced: boolean }) {
  return (
    <svg className="boot-suit" viewBox="-175 -150 350 262">
      <g className="boot-suit-fig">
        <Moitie reduced={reduced} miroir={false} />
        <Moitie reduced={reduced} miroir />
      </g>

      {/* the chest reactor, igniting once the outline is drawn */}
      <motion.g
        initial={reduced ? { opacity: 1 } : { opacity: 0, scale: 0.6 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.5, delay: 1.6 }}
        style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
      >
        <circle className="boot-wire boot-wire-dim" cx="0" cy="84" r="23" strokeDasharray="4 5" />
        <circle className="boot-wire" cx="0" cy="84" r="15" />
        <path className="boot-core" d="M0,73 L10,91 L-10,91 Z" />
      </motion.g>

      {/* the scan sweeping down the figure */}
      {!reduced && (
        <motion.rect
          className="boot-scan"
          x="-120"
          width="240"
          height="2"
          initial={{ y: -134, opacity: 0 }}
          animate={{ y: [-134, 104], opacity: [0, 0.9, 0.9, 0] }}
          transition={{ duration: 1.7, delay: 1.2, ease: 'easeInOut' }}
        />
      )}

      {[-1, 1].map((side, i) => (
        <motion.g
          key={side}
          className="boot-callout"
          initial={reduced ? { opacity: 1 } : { opacity: 0, x: side * 20 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.5, delay: 0.5 + i * 0.15 }}
        >
          <circle className="boot-wire" cx={side * 132} cy="-50" r="20" strokeDasharray="24 6 6 6" />
          <circle className="boot-wire boot-wire-dim" cx={side * 132} cy="-50" r="11" />
          <circle className="boot-wire" cx={side * 132} cy="-50" r="2.5" />
          <path className="boot-wire boot-wire-dim" d={`M${side * 112},-50 L${side * 88},-50 L${side * 56},-62`} />
          <text x={side * 132} y="-16" className="boot-tag">
            {side < 0 ? 'RT / PWR' : 'HUD / MK'}
          </text>
        </motion.g>
      ))}
    </svg>
  )
}

/* ------------------------------------------------------------------ beat 4 */

/** The triangular chest reactor, lighting from a dim outline to full glow. */
function Reactor({ reduced, t }: { reduced: boolean; t: number }) {
  const glow = reduced ? 1 : Math.min(1, Math.max(0, t / 1400))
  const seg = Array.from({ length: 16 }, (_, i) => i)
  return (
    <svg
      className="boot-reactor"
      viewBox="-120 -120 240 240"
      style={{ ['--glow' as string]: glow }}
    >
      {seg.map((i) => {
        const a = (i / seg.length) * Math.PI * 2 - Math.PI / 2
        const on = i / seg.length < glow * 1.05
        return (
          <line
            key={i}
            x1={Math.cos(a) * 70}
            y1={Math.sin(a) * 70}
            x2={Math.cos(a) * 100}
            y2={Math.sin(a) * 100}
            className={on ? 'boot-r-seg boot-r-on' : 'boot-r-seg'}
          />
        )
      })}
      <circle className="boot-r-ring" cx="0" cy="0" r="102" />
      <circle className="boot-r-ring boot-r-ring-in" cx="0" cy="0" r="66" />
      <path className="boot-r-tri" d="M0,-52 L46,30 L-46,30 Z" />
      <path className="boot-r-tri boot-r-tri-in" d="M0,-30 L28,20 L-28,20 Z" />
      <path className="boot-r-v" d="M-11,-4 L0,14 L11,-4" />
    </svg>
  )
}
