/**
 * Pure business logic for "Suivi — La vie en bois": turnover, quotes to chase,
 * to-dos. No imports, so it runs in plain Node for tests.
 *
 * Dates are ISO days (AAAA-MM-JJ) in local time, amounts are whole euros.
 */

export type Statut = 'devis' | 'envoye' | 'accepte' | 'en_cours' | 'termine' | 'facture' | 'perdu'

export const STATUTS: { id: Statut; label: string }[] = [
  { id: 'devis', label: 'Devis à faire' },
  { id: 'envoye', label: 'Devis envoyé' },
  { id: 'accepte', label: 'Accepté' },
  { id: 'en_cours', label: 'En cours' },
  { id: 'termine', label: 'Terminé' },
  { id: 'facture', label: 'Facturé' },
  { id: 'perdu', label: 'Perdu' },
]

export type Chantier = {
  id: string
  client: string
  objet: string
  statut: Statut
  /** Whole euros, tax excluded. */
  montant: number
  /** Day of the last status change: the day the quote left, the invoice was issued… */
  date: string
  /** Day of the last follow-up, if any. */
  relanceLe?: string
}

export type Tache = {
  id: string
  texte: string
  fait: boolean
  /** Optional due day. */
  echeance?: string
  creeLe: string
}

/** Days after which a quote that got no answer is worth a follow-up. */
export const DELAI_RELANCE_JOURS = 7

export const jourISO = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** Whole days from `a` to `b` (both ISO days); negative when b is before a. */
export function joursEntre(a: string, b: string): number {
  const pa = a.split('-').map(Number)
  const pb = b.split('-').map(Number)
  const da = Date.UTC(pa[0], pa[1] - 1, pa[2])
  const db = Date.UTC(pb[0], pb[1] - 1, pb[2])
  return Math.round((db - da) / 86_400_000)
}

export type Chiffres = {
  /** Invoiced this month. */
  caMois: number
  /** Invoiced this year. */
  caAnnee: number
  /** Work won and not yet invoiced: accepted, in progress, finished. */
  carnet: number
  /** Quotes sent and waiting for an answer. */
  devisEnAttente: { nombre: number; montant: number }
}

export function chiffres(chantiers: Chantier[], aujourdhui: string): Chiffres {
  const mois = aujourdhui.slice(0, 7)
  const annee = aujourdhui.slice(0, 4)
  const out: Chiffres = { caMois: 0, caAnnee: 0, carnet: 0, devisEnAttente: { nombre: 0, montant: 0 } }
  for (const c of chantiers) {
    if (c.statut === 'facture') {
      if (c.date.startsWith(annee)) out.caAnnee += c.montant
      if (c.date.startsWith(mois)) out.caMois += c.montant
    } else if (c.statut === 'accepte' || c.statut === 'en_cours' || c.statut === 'termine') {
      out.carnet += c.montant
    } else if (c.statut === 'envoye') {
      out.devisEnAttente.nombre += 1
      out.devisEnAttente.montant += c.montant
    }
  }
  return out
}

export type Relance = { chantier: Chantier; joursSansNouvelles: number }

/**
 * Quotes sent with no answer for `delai` days. The clock restarts at the last
 * follow-up. Oldest first.
 */
export function relances(chantiers: Chantier[], aujourdhui: string, delai = DELAI_RELANCE_JOURS): Relance[] {
  return chantiers
    .filter((c) => c.statut === 'envoye')
    .map((c) => ({ chantier: c, joursSansNouvelles: joursEntre(c.relanceLe && c.relanceLe > c.date ? c.relanceLe : c.date, aujourdhui) }))
    .filter((r) => r.joursSansNouvelles >= delai)
    .sort((a, b) => b.joursSansNouvelles - a.joursSansNouvelles)
}

/** Open to-dos first, overdue ones at the top, then by due day, then oldest. */
export function tachesTriees(taches: Tache[], aujourdhui: string): (Tache & { enRetard: boolean })[] {
  return taches
    .map((t) => ({ ...t, enRetard: !t.fait && !!t.echeance && t.echeance < aujourdhui }))
    .sort((a, b) => {
      if (a.fait !== b.fait) return a.fait ? 1 : -1
      if (a.enRetard !== b.enRetard) return a.enRetard ? -1 : 1
      const ea = a.echeance ?? '9999-99-99'
      const eb = b.echeance ?? '9999-99-99'
      if (ea !== eb) return ea < eb ? -1 : 1
      return a.creeLe < b.creeLe ? -1 : a.creeLe > b.creeLe ? 1 : 0
    })
}

/** 12 450 € — with a narrow no-break space, as fr-FR writes it. */
export const euros = (n: number): string =>
  new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(Math.round(n))

/** One line of plain text, bounded: what the forms may store. */
export const nettoyer = (s: unknown, max: number): string =>
  String(s ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)

/** A user-typed amount ("12 500", "12500,50 €") in whole euros, 0 when unreadable. */
export function lireMontant(s: unknown): number {
  const t = String(s ?? '').replace(/[\s  €]/g, '').replace(',', '.')
  const n = Number(t)
  return Number.isFinite(n) && n >= 0 ? Math.min(Math.round(n), 10_000_000) : 0
}

/** Greeting that fits the hour. */
export function salutation(heure: number): string {
  if (heure < 5) return 'Bonne nuit'
  if (heure < 18) return 'Bonjour'
  return 'Bonsoir'
}

/** Keep only well-formed rows from stored data: a damaged store must not break the screen. */
export function lireChantiers(raw: unknown): Chantier[] {
  if (!Array.isArray(raw)) return []
  const ids = new Set(STATUTS.map((s) => s.id))
  const ok: Chantier[] = []
  for (const c of raw) {
    if (!c || typeof c.id !== 'string' || !ids.has(c.statut) || typeof c.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(c.date)) continue
    ok.push({
      id: c.id,
      client: nettoyer(c.client, 60),
      objet: nettoyer(c.objet, 80),
      statut: c.statut,
      montant: lireMontant(c.montant),
      date: c.date,
      ...(typeof c.relanceLe === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(c.relanceLe) ? { relanceLe: c.relanceLe } : {}),
    })
  }
  return ok
}

export function lireTaches(raw: unknown): Tache[] {
  if (!Array.isArray(raw)) return []
  const ok: Tache[] = []
  for (const t of raw) {
    if (!t || typeof t.id !== 'string' || typeof t.creeLe !== 'string') continue
    const texte = nettoyer(t.texte, 120)
    if (!texte) continue
    ok.push({
      id: t.id,
      texte,
      fait: t.fait === true,
      creeLe: t.creeLe,
      ...(typeof t.echeance === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(t.echeance) ? { echeance: t.echeance } : {}),
    })
  }
  return ok
}
