/**
 * Client of the bridge's bulb routes (bridge/lampe.mjs).
 *
 * Two states are kept on purpose. `allumee` is the last ORDER given (shown at once, and optimistic: the button
 * flips the instant it is pressed). `cloud` is what Aigostar itself reports, which on this bulb can stay wrong
 * for 40 s or more after a command that visibly worked: so it is shown beside the order, never as its proof,
 * and a disagreement is flagged rather than hidden.
 *
 * Nothing starts until `startLampe()` is called at power-up, like the dashboard jobs.
 */
import { useSyncExternalStore } from 'react'
import { BRIDGE_HTTP_URL } from '../config'

export type EtatLampe = {
  nom: string | null
  /** Last order given, or the cloud's reading when there has been no order. null = unknown. */
  allumee: boolean | null
  source: 'ordre' | 'cloud' | null
  cloud: { allumee: boolean; luminosite_pct: number | null; temperature_k?: number | null; at: number } | null
  divergence: boolean
  /** White temperature, in kelvins. null when the bulb has no such setting. `kelvin` is the last ORDER (or the cloud's reading). */
  temperature: { min: number; max: number; kelvin: number | null } | null
  /** Intensity, 1 to 100 %. null when the bulb has no such setting. `pct` is the last ORDER (or the cloud's reading). */
  intensite: { min: number; max: number; pct: number | null } | null
  /** False when the bridge runs read-only: the button is shown but cannot act. */
  ecritures: boolean
  /** A command is in flight. */
  occupe: boolean
  erreur: string | null
  /** The first answer has arrived (or failed): before that the card says it is connecting. */
  pret: boolean
}

const POLL_MS = 20_000
const TIMEOUT_MS = 15_000

let etat: EtatLampe = { nom: null, allumee: null, source: null, cloud: null, divergence: false, temperature: null, intensite: null, ecritures: false, occupe: false, erreur: null, pret: false }
const listeners = new Set<() => void>()
let minuteur: ReturnType<typeof setInterval> | null = null
let rafraichit = false

function maj(patch: Partial<EtatLampe>) {
  etat = { ...etat, ...patch }
  for (const l of listeners) l()
}

type Reponse = Partial<Pick<EtatLampe, 'nom' | 'allumee' | 'source' | 'cloud' | 'divergence' | 'temperature' | 'intensite' | 'ecritures'>> & { ok?: boolean; erreur?: string }

async function appeler(chemin: string, init?: RequestInit): Promise<{ http: number; corps: Reponse }> {
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(`${BRIDGE_HTTP_URL}${chemin}`, { ...init, signal: ctl.signal })
    let corps: Reponse = {}
    try {
      corps = (await res.json()) as Reponse
    } catch {
      /* an unreadable body is reported through the status */
    }
    return { http: res.status, corps }
  } finally {
    clearTimeout(t)
  }
}

const bool = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null)

const plageValide = <T extends { min: number; max: number }>(t: unknown): t is T =>
  !!t && typeof t === 'object' && typeof (t as { min?: unknown }).min === 'number' && typeof (t as { max?: unknown }).max === 'number'

type Canal = 'temperature' | 'intensite'
const CANAUX: Record<Canal, { chemin: string; corps: (v: number) => Record<string, number> }> = {
  temperature: { chemin: '/lampe/temperature', corps: (v) => ({ kelvin: v }) },
  intensite: { chemin: '/lampe/intensite', corps: (v) => ({ pct: v }) },
}
const CANAUX_NOMS = Object.keys(CANAUX) as Canal[]

// While a slider is being dragged, or a value is waiting to be sent, a reading must not move it under the finger.
let glisse = false
let enVol = false
const enAttente: Record<Canal, number | null> = { temperature: null, intensite: null }
let dernierEnvoi = 0
const INTERVALLE_MIN_MS = 250
const garder = (c: Canal) => glisse || enAttente[c] !== null || enVol

function appliquer(c: Reponse) {
  maj({
    nom: typeof c.nom === 'string' ? c.nom : etat.nom,
    allumee: bool(c.allumee),
    source: c.source === 'ordre' || c.source === 'cloud' ? c.source : null,
    cloud: c.cloud && typeof c.cloud.allumee === 'boolean' ? c.cloud : null,
    divergence: c.divergence === true,
    temperature: garder('temperature') && etat.temperature ? etat.temperature : plageValide<NonNullable<EtatLampe['temperature']>>(c.temperature) ? c.temperature : null,
    intensite: garder('intensite') && etat.intensite ? etat.intensite : plageValide<NonNullable<EtatLampe['intensite']>>(c.intensite) ? c.intensite : null,
    ecritures: c.ecritures === true,
    erreur: null,
    pret: true,
  })
}

/** Reads the state. Quiet when a command is running (its own answer is fresher). */
export async function rafraichirLampe(): Promise<void> {
  if (rafraichit || etat.occupe) return
  rafraichit = true
  try {
    const { http, corps } = await appeler('/lampe/etat')
    if (http === 200 && corps.ok) appliquer(corps)
    else maj({ erreur: corps.erreur ?? `pont : erreur ${http}`, pret: true, ecritures: corps.ecritures === true ? true : etat.ecritures })
  } catch {
    maj({ erreur: 'pont injoignable', pret: true })
  } finally {
    rafraichit = false
  }
}

/** Flips the bulb. The button changes at once; a refusal puts it back and says why. */
export async function basculerLampe(): Promise<void> {
  if (etat.occupe || !etat.ecritures || etat.allumee === null) return
  const avant = etat.allumee
  const voulu = !avant
  maj({ allumee: voulu, source: 'ordre', occupe: true, erreur: null })
  try {
    const { http, corps } = await appeler('/lampe/allumee', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ allumee: voulu }),
    })
    if (http === 200 && corps.ok) appliquer(corps)
    else maj({ allumee: avant, erreur: corps.erreur ?? `pont : erreur ${http}` })
  } catch {
    maj({ allumee: avant, erreur: 'pont injoignable' })
  } finally {
    maj({ occupe: false })
  }
}

export const debutGlisse = () => {
  glisse = true
}
export const finGlisse = () => {
  glisse = false
}

const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Live settings (white temperature, intensity): called on every movement of a slider. The slider follows the
 * finger at once; the bridge gets at most one request at a time and at most 4 per second, and when the finger
 * moves faster only the LAST value of each slider is sent (the ones in between are dropped, not queued): the bulb
 * catches up with where the slider ends, and Aigostar's account is not flooded.
 */
function regler(canal: Canal, valeur: number): void {
  if (!etat.ecritures || etat.allumee !== true) return
  if (canal === 'temperature' && etat.temperature) maj({ temperature: { ...etat.temperature, kelvin: valeur }, erreur: null })
  else if (canal === 'intensite' && etat.intensite) maj({ intensite: { ...etat.intensite, pct: valeur }, erreur: null })
  else return
  enAttente[canal] = valeur
  void pomper()
}
export const reglerTemperature = (kelvin: number) => regler('temperature', kelvin)
export const reglerIntensite = (pct: number) => regler('intensite', pct)

async function pomper(): Promise<void> {
  if (enVol) return
  enVol = true
  try {
    while (CANAUX_NOMS.some((c) => enAttente[c] !== null)) {
      const attente = dernierEnvoi + INTERVALLE_MIN_MS - Date.now()
      if (attente > 0) await dormir(attente)
      for (const canal of CANAUX_NOMS) {
        const v = enAttente[canal]
        if (v === null) continue
        enAttente[canal] = null
        dernierEnvoi = Date.now()
        try {
          const { http, corps } = await appeler(CANAUX[canal].chemin, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(CANAUX[canal].corps(v)),
          })
          if (http === 409) {
            // A command from somewhere else is in progress: try again, unless a newer value is already waiting.
            if (enAttente[canal] === null) enAttente[canal] = v
          } else if (!(http === 200 && corps.ok)) {
            maj({ erreur: corps.erreur ?? `pont : erreur ${http}` })
          }
        } catch {
          maj({ erreur: 'pont injoignable' })
        }
        break // one request per round: the interval above is respected between the two sliders too
      }
    }
  } finally {
    enVol = false
    // Nothing more to send: take the bridge's view (the values it holds, the cloud's reading) back.
    if (CANAUX_NOMS.every((c) => enAttente[c] === null) && !glisse) void rafraichirLampe()
  }
}

/** Starts the periodic reading. Called once, at power-up. */
export function startLampe(): void {
  if (minuteur) return
  void rafraichirLampe()
  minuteur = setInterval(() => void rafraichirLampe(), POLL_MS)
}

export function useLampe(): EtatLampe {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => etat,
  )
}
