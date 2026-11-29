/**
 * "Suivi — La vie en bois": the quotes/jobs list and the to-do list, kept in
 * this browser (localStorage, key `jarvis.suivi.v1`). Nothing is sent anywhere.
 * The Export button in the panel writes a JSON copy, because browser storage is
 * not a backup.
 */
import { useSyncExternalStore } from 'react'
import { BRIDGE_HTTP_URL } from '../config'
import {
  jourISO, lireChantiers, lireFacturesCsv, lireMontant, lireTaches, nettoyer,
  type Chantier, type Statut, type Tache,
} from './suivi-calc'

const KEY = 'jarvis.suivi.v1'
const MAX_CHANTIERS = 500
const MAX_TACHES = 200

export type Suivi = { chantiers: Chantier[]; taches: Tache[] }

const vide = (): Suivi => ({ chantiers: [], taches: [] })

function load(): Suivi {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return vide()
    const d = JSON.parse(raw)
    return { chantiers: lireChantiers(d?.chantiers), taches: lireTaches(d?.taches) }
  } catch {
    return vide() // storage blocked or damaged: start empty rather than break the screen
  }
}

let state: Suivi = load()
const listeners = new Set<() => void>()

function commit(next: Suivi) {
  state = next
  try {
    localStorage.setItem(KEY, JSON.stringify(state))
  } catch {
    /* quota or private mode: kept for this page only */
  }
  for (const l of listeners) l()
}

export function useSuivi(): Suivi {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => state,
  )
}

const newId = () =>
  globalThis.crypto?.randomUUID?.() ?? `id${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`

const aujourdhui = () => jourISO(new Date())

// ------------------------------------------------------------- chantiers

export function ajouterChantier(f: { client: string; objet: string; montant: string; statut: Statut }): boolean {
  const client = nettoyer(f.client, 60)
  if (!client || state.chantiers.length >= MAX_CHANTIERS) return false
  commit({
    ...state,
    chantiers: [
      ...state.chantiers,
      { id: newId(), client, objet: nettoyer(f.objet, 80), statut: f.statut, montant: lireMontant(f.montant), date: aujourdhui() },
    ],
  })
  return true
}

/** Adds imported rows whose id is not already there; the existing ones are left untouched. */
export function importerChantiers(rows: Chantier[]): { ajoutes: number; dejaLa: number; refuses: number } {
  const ids = new Set(state.chantiers.map((c) => c.id))
  const neufs = rows.filter((r) => !ids.has(r.id))
  const place = Math.max(0, MAX_CHANTIERS - state.chantiers.length)
  const pris = neufs.slice(0, place)
  if (pris.length) commit({ ...state, chantiers: [...state.chantiers, ...pris] })
  return { ajoutes: pris.length, dejaLa: rows.length - neufs.length, refuses: neufs.length - pris.length }
}

const KEY_CSV = 'jarvis.suivi.csv.v1'

/** Small, stable fingerprint of a text (not a security hash): tells "same file" from "file changed". */
function empreinte(t: string): string {
  let h = 5381
  for (let i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) | 0
  return `${t.length}:${h >>> 0}`
}

/**
 * At power-up: loads the invoices CSV the bridge is configured with (JARVIS_FACTURES_CSV).
 * Rows that came from that file (id `csv:…`) are replaced as a whole when the file's content
 * has changed since the last load, and left alone otherwise: a row you delete stays deleted
 * until the file changes. Rows you typed yourself are never touched.
 */
export async function chargerFacturesDuPont(): Promise<'inchange' | 'absent' | { ajoutes: number; retires: number }> {
  try {
    const r = await fetch(`${BRIDGE_HTTP_URL}/suivi/factures`, { cache: 'no-store' })
    if (!r.ok) return 'absent'
    const texte = await r.text()
    const sceau = empreinte(texte)
    let dernier: string | null = null
    try {
      dernier = localStorage.getItem(KEY_CSV)
    } catch {
      /* storage blocked: treated as "never loaded" */
    }
    if (dernier === sceau) return 'inchange'
    const { chantiers } = lireFacturesCsv(texte)
    const gardes = state.chantiers.filter((c) => !c.id.startsWith('csv:'))
    const retires = state.chantiers.length - gardes.length
    const pris = chantiers.slice(0, Math.max(0, MAX_CHANTIERS - gardes.length))
    commit({ ...state, chantiers: [...gardes, ...pris] })
    try {
      localStorage.setItem(KEY_CSV, sceau)
    } catch {
      /* quota or private mode: reloaded next time */
    }
    return { ajoutes: pris.length, retires }
  } catch {
    return 'absent'
  }
}

/** A status change restarts the clock: the "date" is the day it happened. */
export function changerStatut(id: string, statut: Statut) {
  commit({
    ...state,
    chantiers: state.chantiers.map((c) => {
      if (c.id !== id || c.statut === statut) return c
      const { relanceLe: _ancienne, ...reste } = c
      void _ancienne
      return { ...reste, statut, date: aujourdhui() }
    }),
  })
}

export function relancer(id: string) {
  commit({ ...state, chantiers: state.chantiers.map((c) => (c.id === id ? { ...c, relanceLe: aujourdhui() } : c)) })
}

export function supprimerChantier(id: string) {
  commit({ ...state, chantiers: state.chantiers.filter((c) => c.id !== id) })
}

// ---------------------------------------------------------------- tâches

export function ajouterTache(texte: string, echeance?: string): boolean {
  const t = nettoyer(texte, 120)
  if (!t || state.taches.length >= MAX_TACHES) return false
  commit({
    ...state,
    taches: [
      ...state.taches,
      { id: newId(), texte: t, fait: false, creeLe: aujourdhui(), ...(echeance && /^\d{4}-\d{2}-\d{2}$/.test(echeance) ? { echeance } : {}) },
    ],
  })
  return true
}

export function basculerTache(id: string) {
  commit({ ...state, taches: state.taches.map((t) => (t.id === id ? { ...t, fait: !t.fait } : t)) })
}

export function supprimerTache(id: string) {
  commit({ ...state, taches: state.taches.filter((t) => t.id !== id) })
}

/** JSON copy of everything, for the Export button. */
export function exporterSuivi(): string {
  return JSON.stringify({ exporteLe: new Date().toISOString(), ...state }, null, 2)
}
