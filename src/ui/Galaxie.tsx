import { useEffect, useMemo, useRef, useState } from 'react'
import { useReducedMotion } from 'framer-motion'
import { useStore } from '../store'
import { groupSeances, useHistorique, type Entry } from '../lib/historique'

/**
 * The galaxy: every line you exchanged with JARVIS is a star, grouped by séance
 * into constellations, and every linked system is a lit node on a ring around
 * the core. It is drawn on a plain 2D canvas with a hand-rolled projection — a
 * few hundred points do not justify a second WebGL context next to the reactor.
 *
 * Positions come from a hash of each line's id, so the sky is the same every
 * time it is opened and a new line only adds a star, it never reshuffles the rest.
 * Nothing here is invented: no history and no systems means an empty sky and a
 * sentence saying so.
 */

type Kind = 'systeme' | 'user' | 'jarvis'
type Star = { id: string; kind: Kind; x: number; y: number; z: number; label: string; meta: string; chain: number }

const hm = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

/** Deterministic 0..1 hash of a string and a salt. */
function h01(s: string, salt: number): number {
  let h = 2166136261 ^ salt
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  h ^= h >>> 13
  h = Math.imul(h, 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

function direction(key: string): [number, number, number] {
  const u = h01(key, 1) * 2 - 1
  const a = h01(key, 2) * Math.PI * 2
  const r = Math.sqrt(1 - u * u)
  return [r * Math.cos(a), u, r * Math.sin(a)]
}

function build(entries: Entry[], systemes: string[]): Star[] {
  const stars: Star[] = []
  systemes.forEach((name, i) => {
    const a = (i / Math.max(systemes.length, 1)) * Math.PI * 2
    stars.push({ id: `sys:${name}`, kind: 'systeme', x: Math.cos(a) * 0.5, y: (h01(name, 3) - 0.5) * 0.3, z: Math.sin(a) * 0.5, label: name, meta: 'système relié', chain: -1 })
  })
  groupSeances(entries).forEach((s, k) => {
    const [dx, dy, dz] = direction(`seance:${s.start}`)
    s.entries.forEach((e, i) => {
      const r = 0.72 + h01(e.id, 4) * 0.28
      const spread = 0.34
      const x = dx * r + (h01(e.id, 5) - 0.5) * spread
      const y = dy * r + (h01(e.id, 6) - 0.5) * spread
      const z = dz * r + (h01(e.id, 7) - 0.5) * spread
      const n = Math.hypot(x, y, z) || 1
      const rr = Math.min(1, Math.max(0.6, n))
      stars.push({
        id: e.id,
        kind: e.role,
        x: (x / n) * rr,
        y: (y / n) * rr,
        z: (z / n) * rr,
        label: e.text,
        meta: `${e.role === 'user' ? 'vous' : 'Jarvis'} · ${hm.format(e.t)}`,
        chain: k * 1000 + i,
      })
    })
  })
  return stars
}

export function Galaxie() {
  const entries = useHistorique()
  const connected = useStore((s) => s.connected)
  const reduced = useReducedMotion()
  const canvas = useRef<HTMLCanvasElement>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const [tip, setTip] = useState<{ x: number; y: number; label: string; meta: string } | null>(null)

  const systemes = useMemo(() => [...connected, 'Web'], [connected])
  const stars = useMemo(() => build(entries, systemes), [entries, systemes])
  const starsRef = useRef(stars)
  starsRef.current = stars
  // `hover` pauses the slow spin so a star can actually be aimed at.
  const view = useRef({ yaw: 0.6, pitch: -0.35, drag: false, hover: false, lx: 0, ly: 0 })
  const proj = useRef<{ sx: number; sy: number; s: Star }[]>([])

  useEffect(() => {
    const cv = canvas.current
    const box = wrap.current
    if (!cv || !box) return
    const ctx = cv.getContext('2d')
    if (!ctx) return
    let raf = 0
    let w = 0
    let hgt = 0

    const resize = () => {
      const r = box.getBoundingClientRect()
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      w = Math.max(1, Math.floor(r.width))
      hgt = Math.max(1, Math.floor(r.height))
      cv.width = w * dpr
      cv.height = hgt * dpr
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    const ro = new ResizeObserver(resize)
    ro.observe(box)
    resize()

    let last = performance.now()
    const frame = (now: number) => {
      const dt = Math.min(now - last, 100) / 1000
      last = now
      const v = view.current
      if (!reduced && !v.drag && !v.hover) v.yaw += dt * 0.08
      const color = getComputedStyle(cv).color || '#00e5ff'
      const R = Math.min(w, hgt) * 0.4
      const fov = R * 3
      const cx = w / 2
      const cy = hgt / 2
      const cyaw = Math.cos(v.yaw)
      const syaw = Math.sin(v.yaw)
      const cp = Math.cos(v.pitch)
      const sp = Math.sin(v.pitch)

      ctx.clearRect(0, 0, w, hgt)

      const project = (x: number, y: number, z: number) => {
        const x1 = x * cyaw + z * syaw
        const z1 = -x * syaw + z * cyaw
        const y2 = y * cp - z1 * sp
        const z2 = y * sp + z1 * cp
        const k = fov / (fov + z2 * R)
        return { sx: cx + x1 * R * k, sy: cy + y2 * R * k, k, depth: z2 }
      }

      const nSystemes = starsRef.current.filter((s) => s.kind === 'systeme').length
      const list = starsRef.current.map((s) => ({ s, p: project(s.x, s.y, s.z) }))
      proj.current = list.map(({ s, p }) => ({ sx: p.sx, sy: p.sy, s }))
      const core = project(0, 0, 0)

      // Orbit guide for the systems, then constellation lines, then stars on top.
      ctx.lineWidth = 1
      ctx.strokeStyle = color
      ctx.globalAlpha = 0.1
      ctx.beginPath()
      for (let i = 0; i <= 72; i++) {
        const a = (i / 72) * Math.PI * 2
        const o = project(Math.cos(a) * 0.5, 0, Math.sin(a) * 0.5)
        if (i === 0) ctx.moveTo(o.sx, o.sy)
        else ctx.lineTo(o.sx, o.sy)
      }
      ctx.stroke()
      ctx.globalAlpha = 0.14
      for (const { s, p } of list) {
        if (s.kind === 'systeme') {
          ctx.beginPath()
          ctx.moveTo(core.sx, core.sy)
          ctx.lineTo(p.sx, p.sy)
          ctx.stroke()
        }
      }
      let prev: (typeof list)[number] | null = null
      for (const o of list) {
        if (o.s.chain < 0) continue
        if (prev && Math.floor(prev.s.chain / 1000) === Math.floor(o.s.chain / 1000)) {
          ctx.globalAlpha = 0.18
          ctx.beginPath()
          ctx.moveTo(prev.p.sx, prev.p.sy)
          ctx.lineTo(o.p.sx, o.p.sy)
          ctx.stroke()
        }
        prev = o
      }

      // Core
      const g = ctx.createRadialGradient(core.sx, core.sy, 0, core.sx, core.sy, R * 0.22)
      g.addColorStop(0, color)
      g.addColorStop(1, 'transparent')
      ctx.globalAlpha = 0.55
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.arc(core.sx, core.sy, R * 0.22, 0, Math.PI * 2)
      ctx.fill()
      ctx.globalAlpha = 1
      ctx.fillStyle = '#fff'
      ctx.beginPath()
      ctx.arc(core.sx, core.sy, 3.2, 0, Math.PI * 2)
      ctx.fill()

      // Stars, far to near.
      list.sort((a, b) => b.p.depth - a.p.depth)
      ctx.font = "9px 'JetBrains Mono', monospace"
      ctx.textAlign = 'center'
      for (const { s, p } of list) {
        const near = 1 - (p.depth + 1) / 2 // 0 far .. 1 near
        const base = s.kind === 'systeme' ? (nSystemes > 6 ? 2.6 : 4) : s.kind === 'jarvis' ? 2.9 : 2.3
        if (s.kind !== 'systeme') {
          ctx.globalAlpha = (0.3 + 0.7 * near) * 0.18
          ctx.fillStyle = color
          ctx.beginPath()
          ctx.arc(p.sx, p.sy, base * p.k * 3, 0, Math.PI * 2)
          ctx.fill()
        }
        ctx.globalAlpha = 0.3 + 0.7 * near
        ctx.fillStyle = s.kind === 'user' ? '#d9fbff' : color
        ctx.beginPath()
        ctx.arc(p.sx, p.sy, base * p.k * (0.8 + near * 0.6), 0, Math.PI * 2)
        ctx.fill()
        // With many systems the labels pile up: name them only when there are few
        // (the rest show their name on hover).
        if (s.kind === 'systeme' && nSystemes <= 6) {
          ctx.globalAlpha = 0.6 + 0.4 * near
          ctx.fillStyle = color
          ctx.fillText(s.label.replace(/^claude\.ai\s+/i, '').slice(0, 14).toUpperCase(), p.sx, p.sy - 9)
        }
      }
      ctx.globalAlpha = 1
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
    }
  }, [reduced])

  const nearest = (x: number, y: number) => {
    let best: { sx: number; sy: number; s: Star } | null = null
    let d = 16
    for (const o of proj.current) {
      const dd = Math.hypot(o.sx - x, o.sy - y)
      if (dd < d) {
        d = dd
        best = o
      }
    }
    return best
  }

  const onMove = (e: React.PointerEvent) => {
    const box = wrap.current
    if (!box) return
    const r = box.getBoundingClientRect()
    const x = e.clientX - r.left
    const y = e.clientY - r.top
    const v = view.current
    v.hover = true
    if (v.drag) {
      v.yaw += (e.clientX - v.lx) * 0.006
      v.pitch = Math.max(-1.2, Math.min(1.2, v.pitch + (e.clientY - v.ly) * 0.006))
      v.lx = e.clientX
      v.ly = e.clientY
      setTip(null)
      return
    }
    const hit = nearest(x, y)
    setTip(hit ? { x: hit.sx, y: hit.sy, label: hit.s.label, meta: hit.s.meta } : null)
  }

  const vide = entries.length === 0

  return (
    <section className="galaxie" aria-label="Galaxie : vos échanges et vos systèmes en étoiles">
      <div
        ref={wrap}
        className="galaxie-stage"
        onPointerDown={(e) => {
          view.current.drag = true
          view.current.lx = e.clientX
          view.current.ly = e.clientY
          ;(e.target as HTMLElement).setPointerCapture?.(e.pointerId)
        }}
        onPointerUp={() => (view.current.drag = false)}
        onPointerCancel={() => (view.current.drag = false)}
        onPointerLeave={() => {
          view.current.hover = false
          setTip(null)
        }}
        onPointerMove={onMove}
      >
        <canvas ref={canvas} className="galaxie-canvas" />
        {tip && (
          <div className="galaxie-tip" style={{ left: tip.x, top: tip.y }}>
            <span className="galaxie-tip-meta">{tip.meta}</span>
            {tip.label}
          </div>
        )}
      </div>
      <p className="galaxie-legend">
        {vide
          ? 'Ciel vide : chaque échange avec Jarvis deviendra une étoile, groupée par séance.'
          : `${entries.length} étoiles · ${groupSeances(entries).length} séance(s) · ${systemes.length} système(s) · glissez pour tourner`}
      </p>
    </section>
  )
}
