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

/**
 * How deposit invoices (ACOMPTE) count in the turnover. A final invoice repeats the
 * whole job and only subtracts the deposit on its "amount to pay" line, so counting both
 * counts the deposit twice. Default: a deposit counts only while the same client has no
 * final invoice dated the same day or later. (Approximate when one client has several jobs.)
 */
export type ModeAcomptes = 'si-pas-de-finale' | 'tous' | 'aucun'
export const MODE_ACOMPTES: ModeAcomptes = 'si-pas-de-finale'

/** Split one `;`-separated line, honouring "double quotes" ("" is a quote). */
function decouperLigne(ligne: string): string[] {
  const out: string[] = []
  let cur = ''
  let guillemets = false
  for (let i = 0; i < ligne.length; i++) {
    const ch = ligne[i]
    if (guillemets) {
      if (ch === '"' && ligne[i + 1] === '"') { cur += '"'; i++ }
      else if (ch === '"') guillemets = false
      else cur += ch
    } else if (ch === '"') guillemets = true
    else if (ch === ';') { out.push(cur); cur = '' }
    else cur += ch
  }
  out.push(cur)
  return out
}

export type ImportCsv = {
  chantiers: Chantier[]
  ignorees: { ligne: number; raison: string }[]
  /** Rows imported with the amount of the "Montant" column (tax included) because no HT was given. */
  sansHt: number
}

/**
 * Invoices CSV "Client;Type;Ref;Montant;Fichier[;MontantHT;Date]" (scripts/factures-ht.py
 * adds the last two). Amounts are HT when the MontantHT column holds a value, otherwise the
 * "Montant" column is used as is and the row is counted in `sansHt`. The day is the Date
 * column, else the one inside the reference (FA20260607001 → 2026-06-07). Each row gets the
 * stable id `csv:<ref>`, so importing the same file twice adds nothing. Rows that cannot be
 * read are listed, never guessed.
 */
export function lireFacturesCsv(texte: string, mode: ModeAcomptes = MODE_ACOMPTES): ImportCsv {
  const lignes = texte.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim() !== '')
  const entete = decouperLigne(lignes[0] ?? '').map((h) => h.trim().toLowerCase())
  const colHt = entete.indexOf('montantht')
  const colDate = entete.indexOf('date')
  const lus: { c: Chantier; acompte: boolean; ligne: number }[] = []
  const ignorees: ImportCsv['ignorees'] = []
  const vus = new Set<string>()
  let sansHt = 0
  lignes.forEach((l, i) => {
    if (i === 0) return // header
    const cols = decouperLigne(l)
    const [client, type, ref, montant, fichier] = cols
    const n = i + 1
    const t = String(type ?? '').trim().toUpperCase()
    if (t !== 'FACTURE' && t !== 'ACOMPTE') return void ignorees.push({ ligne: n, raison: `type inconnu « ${nettoyer(type, 20)} »` })
    const iso = /^\d{4}-\d{2}-\d{2}$/
    const m = /(\d{4})(\d{2})(\d{2})/.exec(String(ref ?? ''))
    const dateCol = colDate >= 0 ? String(cols[colDate] ?? '').trim() : ''
    const date = iso.test(dateCol) ? dateCol : m ? `${m[1]}-${m[2]}-${m[3]}` : ''
    const d = date ? new Date(`${date}T00:00:00Z`) : null
    if (!d || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== date) return void ignorees.push({ ligne: n, raison: 'date illisible' })
    const clientNet = nettoyer(String(client ?? '').replace(/^\s*\d+\s*-\s*/, ''), 60)
    const refNet = nettoyer(ref, 40)
    const ttc = Number(String(montant ?? '').replace(',', '.'))
    const htTexte = colHt >= 0 ? String(cols[colHt] ?? '').trim() : ''
    const ht = htTexte === '' ? NaN : Number(htTexte.replace(',', '.'))
    const brut = Number.isFinite(ht) && ht >= 0 ? ht : ttc
    if (!clientNet || !refNet || !Number.isFinite(brut) || brut < 0) return void ignorees.push({ ligne: n, raison: 'client, référence ou montant illisible' })
    if (vus.has(refNet)) return void ignorees.push({ ligne: n, raison: `référence en double ${refNet}` })
    vus.add(refNet)
    if (!(Number.isFinite(ht) && ht >= 0)) sansHt++
    const objet = nettoyer(String(fichier ?? '').replace(/\.pdf$/i, ''), 70)
    lus.push({
      acompte: t === 'ACOMPTE',
      ligne: n,
      c: { id: `csv:${refNet}`, client: clientNet, objet: t === 'ACOMPTE' ? nettoyer(`Acompte · ${objet}`, 80) : objet, statut: 'facture', montant: lireMontant(brut), date },
    })
  })
  const chantiers: Chantier[] = []
  for (const { c, acompte, ligne } of lus) {
    if (acompte && mode === 'aucun') ignorees.push({ ligne, raison: 'acompte non compté' })
    else if (acompte && mode === 'si-pas-de-finale' && lus.some((x) => !x.acompte && x.c.client === c.client && x.c.date >= c.date))
      ignorees.push({ ligne, raison: `acompte couvert par la facture finale de ${c.client}` })
    else chantiers.push(c)
  }
  ignorees.sort((a, b) => a.ligne - b.ligne)
  return { chantiers, ignorees, sansHt }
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
