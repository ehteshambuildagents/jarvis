/**
 * « Vérifier un client » : read-only lookups of a company in two public French registers.
 *
 *   - recherche-entreprises.api.gouv.fr (INSEE / RNE): identity, address, state, directors;
 *   - BODACC (DILA, official gazette): insolvency proceedings, conciliations, strike-offs…
 *
 * Two limits the page must never hide:
 *   - some BODACC notices carry NO register number, so a search by SIREN misses them: "no alert" means "no alert
 *     attached to this SIREN", never "this company is sound";
 *   - when BODACC cannot be read, the level is `inconnu`, never `ok`.
 *
 * The register also publishes directors' birth dates and nationality: they are dropped here and never reach the page.
 * Only two fixed hosts are ever contacted; what the user types goes only into a query string.
 */

const RECHERCHE = 'https://recherche-entreprises.api.gouv.fr/search'
const BODACC = 'https://bodacc-datadila.opendatasoft.com/api/explore/v2.1/catalog/datasets/annonces-commerciales/records'

/** Families that raise the level. `ventes` and `dpc` (filed accounts) are facts, not alerts. */
const ROUGE = ['collective', 'radiation', 'retablissement_professionnel']
const ORANGE = ['conciliation']

const TIMEOUT_MS = 10_000
const MAX_OCTETS = 2_000_000
const CACHE_MS = 5 * 60_000

export class ErreurEntreprise extends Error {
  constructor(message, status = 502) {
    super(message)
    this.name = 'ErreurEntreprise'
    this.status = status
  }
}

const texte = (v, max = 160) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')
const date = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null)

function lireJson(v) {
  if (v && typeof v === 'object') return v
  try {
    return JSON.parse(v)
  } catch {
    return null
  }
}

/** A SIREN (9 digits) or SIRET (14) typed with spaces or dots, or null when the input is a name. */
export function sirenDe(saisie) {
  const n = String(saisie ?? '').replace(/[\s.]/g, '')
  return /^(\d{9}|\d{14})$/.test(n) ? n.slice(0, 9) : null
}

function resume(r) {
  return {
    siren: String(r.siren ?? ''),
    nom: texte(r.nom_complet) || texte(r.nom_raison_sociale),
    commune: texte(r.siege?.libelle_commune || r.siege?.commune, 80),
    codePostal: texte(r.siege?.code_postal, 10),
    activite: texte(r.activite_principale, 10),
    fermee: r.etat_administratif !== 'A',
  }
}

function dirigeants(liste) {
  return (Array.isArray(liste) ? liste : []).slice(0, 10).map((d) => ({
    // Name and role only: birth dates and nationality stay in the register.
    nom: d?.type_dirigeant === 'personne morale' ? texte(d.denomination) : texte(`${d?.prenoms ?? ''} ${d?.nom ?? ''}`),
    role: texte(d?.qualite, 80),
  })).filter((d) => d.nom)
}

function annonce(r) {
  const j = lireJson(r.jugement)
  const rad = lireJson(r.radiationaurcs)
  const url = texte(r.url_complete, 300)
  const type = texte(r.typeavis_lib, 60)
  const detail = texte(j?.nature, 200) || texte(rad?.commentaire, 200)
  return {
    date: date(r.dateparution),
    famille: texte(r.familleavis, 40),
    libelle: texte(r.familleavis_lib, 80),
    detail: [detail, type && !/initial|^avis$/i.test(type) ? `(${type})` : ''].filter(Boolean).join(' '),
    url: url.startsWith('https://www.bodacc.fr/') ? url : null,
  }
}

/** The level and why, from the register state and the alert notices. `alertes === null` : BODACC unreadable. */
export function evaluer({ fermee, alertes }) {
  const raisons = []
  if (fermee) raisons.push('entreprise fermée au registre')
  const familles = new Set((alertes ?? []).map((a) => a.famille))
  if (familles.has('collective')) raisons.push('procédure collective publiée')
  // Most strike-off notices give no reason: on a company the register still shows as active, say so.
  if (familles.has('radiation')) raisons.push(fermee ? 'radiation publiée' : 'radiation publiée, mais le registre indique l’entreprise en activité : à vérifier')
  if (familles.has('retablissement_professionnel')) raisons.push('rétablissement professionnel publié')
  if (raisons.length) return { niveau: 'rouge', raisons }
  if (alertes === null) return { niveau: 'inconnu', raisons: ['BODACC illisible : les procédures n’ont pas pu être vérifiées'] }
  if (familles.has('conciliation')) return { niveau: 'orange', raisons: ['procédure de conciliation publiée'] }
  return { niveau: 'ok', raisons: [] }
}

export function creerEntreprise({ fetchImpl = fetch, maintenant = () => Date.now() } = {}) {
  const cache = new Map()

  async function json(url) {
    let res, brut
    try {
      res = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: 'application/json' } })
      brut = await res.text()
    } catch {
      throw new ErreurEntreprise('registre injoignable', 502)
    }
    if (res.status === 429) throw new ErreurEntreprise('trop de demandes au registre : réessayez dans une minute', 429)
    if (!res.ok || brut.length > MAX_OCTETS) throw new ErreurEntreprise('réponse du registre inutilisable', 502)
    try {
      return JSON.parse(brut)
    } catch {
      throw new ErreurEntreprise('réponse du registre illisible', 502)
    }
  }

  const chercherBrut = async (q, n) => {
    const d = await json(`${RECHERCHE}?${new URLSearchParams({ q, per_page: String(n) })}`)
    if (!Array.isArray(d?.results)) throw new ErreurEntreprise('réponse du registre illisible', 502)
    return { resultats: d.results, total: Number(d.total_results) || d.results.length }
  }

  const annonces = async (siren, familles, limit) => {
    // `siren` is 9 digits (checked by the caller): safe inside the quoted filter.
    const filtre = familles ? ` and familleavis in (${familles.map((f) => `"${f}"`).join(',')})` : ''
    const d = await json(`${BODACC}?${new URLSearchParams({ where: `registre="${siren}"${filtre}`, order_by: 'dateparution desc', limit: String(limit) })}`)
    if (!Array.isArray(d?.results)) throw new ErreurEntreprise('réponse du BODACC illisible', 502)
    return { liste: d.results.map(annonce), total: Number(d.total_count) || 0 }
  }

  return {
    async rechercher(saisie) {
      const q = String(saisie ?? '').replace(/[\u0000-\u001f]/g, ' ').trim()
      if (q.length < 2 || q.length > 100) throw new ErreurEntreprise('saisissez un nom ou un SIREN (2 à 100 caractères)', 400)
      const { resultats, total } = await chercherBrut(sirenDe(q) ?? q, 8)
      return { ok: true, total, resultats: resultats.map(resume).filter((r) => /^\d{9}$/.test(r.siren)) }
    },

    async fiche(siren) {
      if (!/^\d{9}$/.test(String(siren ?? ''))) throw new ErreurEntreprise('SIREN invalide (9 chiffres)', 400)
      const enCache = cache.get(siren)
      if (enCache && maintenant() - enCache.at < CACHE_MS) return enCache.valeur

      const { resultats } = await chercherBrut(siren, 1)
      const r = resultats.find((x) => String(x.siren) === siren)
      if (!r) throw new ErreurEntreprise('aucune entreprise avec ce SIREN (ou non diffusible)', 404)

      let alertes = null
      let recentes = []
      let total = 0
      try {
        // Alerts are asked for separately so that a long history of other notices can never push one out.
        const [a, b] = await Promise.all([annonces(siren, [...ROUGE, ...ORANGE], 20), annonces(siren, null, 5)])
        alertes = a.liste
        recentes = b.liste
        total = b.total
      } catch {
        /* level `inconnu` */
      }

      const base = resume(r)
      const valeur = {
        ok: true,
        ...base,
        adresse: texte(r.siege?.adresse, 200),
        creation: date(r.date_creation),
        fermeture: date(r.date_fermeture),
        dirigeants: dirigeants(r.dirigeants),
        ...evaluer({ fermee: base.fermee, alertes }),
        alertes: alertes ?? [],
        recentes,
        totalAnnonces: total,
        verifieA: maintenant(),
      }
      // An unverified answer is not cached: the next click tries BODACC again.
      if (alertes !== null) {
        cache.set(siren, { at: maintenant(), valeur })
        if (cache.size > 50) cache.delete(cache.keys().next().value)
      }
      return valeur
    },
  }
}

/** `GET /entreprise/recherche?q=` and `GET /entreprise/fiche?siren=`. Read-only; same Origin rule as the jobs. */
export function entrepriseRoute({ entreprise, allowNoOrigin = false } = {}) {
  return async (req, res, cors) => {
    const [chemin, requete = ''] = String(req.url ?? '').split('?')
    if (req.method !== 'GET' || (chemin !== '/entreprise/recherche' && chemin !== '/entreprise/fiche')) return false
    const fin = (code, corps) => {
      res.writeHead(code, { ...cors, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(JSON.stringify(corps))
      return true
    }
    if (!req.headers?.origin && !allowNoOrigin) return fin(403, { ok: false, erreur: 'origin required' })
    const params = new URLSearchParams(requete)
    try {
      return fin(200, chemin === '/entreprise/fiche' ? await entreprise.fiche(params.get('siren')) : await entreprise.rechercher(params.get('q')))
    } catch (e) {
      if (e instanceof ErreurEntreprise) return fin(e.status, { ok: false, erreur: e.message })
      console.warn('[jarvis] vérification client : erreur interne')
      return fin(500, { ok: false, erreur: 'erreur interne' })
    }
  }
}
