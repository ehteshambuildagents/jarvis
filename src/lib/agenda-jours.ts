/**
 * Upcoming appointments, grouped by day for display. No imports, so it runs in plain Node for tests.
 * Days are ISO dates (AAAA-MM-JJ) in local time.
 */

export type RdvAVenir = {
  date: string
  start: string | null
  end: string | null
  allDay: boolean
  title: string
  location: string | null
}

export const JOURS_A_VENIR = 7

const ajouter = (iso: string, jours: number): string => {
  const [a, m, j] = iso.split('-').map(Number)
  return new Date(Date.UTC(a, m - 1, j + jours)).toISOString().slice(0, 10)
}

const FORMAT = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })

/** "Demain" for the next day, otherwise "jeu. 26 nov.". */
export function libelleJour(date: string, aujourdhui: string): string {
  if (date === ajouter(aujourdhui, 1)) return 'Demain'
  return FORMAT.format(new Date(`${date}T12:00:00Z`))
}

export type GroupeJour = { date: string; libelle: string; items: RdvAVenir[] }

/**
 * Keeps the days after `aujourdhui` (up to JOURS_A_VENIR ahead: stored data can be a day old),
 * sorted, grouped by day, at most `max` appointments shown; `reste` is how many were left out.
 */
export function grouperParJour(rdv: RdvAVenir[], aujourdhui: string, max = 8): { groupes: GroupeJour[]; reste: number; total: number } {
  const limite = ajouter(aujourdhui, JOURS_A_VENIR)
  const bons = rdv
    .filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.date) && r.date > aujourdhui && r.date <= limite)
    .sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : (x.start ?? '') < (y.start ?? '') ? -1 : (x.start ?? '') > (y.start ?? '') ? 1 : 0))
  const groupes: GroupeJour[] = []
  for (const r of bons.slice(0, max)) {
    let g = groupes[groupes.length - 1]
    if (!g || g.date !== r.date) {
      g = { date: r.date, libelle: libelleJour(r.date, aujourdhui), items: [] }
      groupes.push(g)
    }
    g.items.push(r)
  }
  return { groupes, reste: Math.max(0, bons.length - max), total: bons.length }
}
