import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/**
 * The bulb button's side of the bridge.
 *
 * The cloud client lives in the sibling project `aigosmart-mcp` (the same code JARVIS's agent reaches through
 * MCP). Here the bridge imports it and keeps ONE connected client for its whole life: logging in to Aigostar
 * takes several seconds (five signed calls), and doing it per click made the button slow. After the first
 * connection a click is a single signed call.
 *
 * What the page shows, and why there are two states: on the owner's bulb (shared from another account) the
 * cloud keeps reporting the OLD value for 40 s or more after a command that visibly worked. So the button
 * shows the last ORDER given (instant, and right unless someone uses the wall switch or the app), and the
 * cloud's own reading beside it, flagged when they disagree. A command is never "confirmed" by that reading.
 *
 * Credentials are read by aigosmart-mcp from the macOS Keychain; nothing secret passes through this file.
 */

/** An error whose message is safe to show on the page (no credential, token or raw cloud payload). */
export class ErreurLampe extends Error {
  constructor(message, status = 502) {
    super(message)
    this.name = 'ErreurLampe'
    this.status = status
  }
}

const RETRY_INIT_MS = 30_000 // after a failed connection, do not hammer (or e-mail) Aigostar
const CLOUD_CACHE_MS = 8_000
const ORDRE_VALIDE_MS = 10 * 60_000 // an old order stops being trusted over the cloud reading

export function creerLampe({
  dir = process.env.JARVIS_AIGOSMART_DIR || join(homedir(), 'Documents', 'aigosmart-mcp'),
  env = process.env,
  importer = (chemin) => import(pathToFileURL(chemin).href),
  maintenant = () => Date.now(),
} = {}) {
  let initialisation = null
  let echecA = null // quand la dernière connexion a échoué (null = jamais)
  let ctx = null // { client, iotId, nom, interrupteur }
  let dernierOrdre = null // { allumee, at }
  let dernierKelvin = null // { kelvin, at }
  let dernierPct = null // { pct, at }
  let cloud = null // { allumee, luminosite_pct, at }
  let lectureEnCours = null
  let occupe = false

  async function connecter() {
    let mods
    try {
      mods = await Promise.all(['client', 'server', 'lights'].map((f) => importer(join(dir, 'src', `${f}.mjs`))))
    } catch {
      throw new ErreurLampe('serveur aigosmart-mcp introuvable (JARVIS_AIGOSMART_DIR)', 503)
    }
    const [{ AigoClient, NeedSecurityCodeError }, { identifiantsDepuisTrousseau }, { capacites, construireCommande, lireEtat, K_MIN, K_MAX }] = mods
    const ident = env.AIGO_EMAIL && env.AIGO_PASSWORD ? { email: env.AIGO_EMAIL, password: env.AIGO_PASSWORD } : identifiantsDepuisTrousseau()
    if (!ident) throw new ErreurLampe('non configuré : élément « aigosmart-mcp » absent du Trousseau', 503)
    const client = new AigoClient({ ...ident })
    let liste
    try {
      liste = await client.listerAppareils()
    } catch (e) {
      if (e instanceof NeedSecurityCodeError) {
        throw new ErreurLampe('Aigostar demande un code de vérification : lancez scripts/lister.mjs dans aigosmart-mcp', 503)
      }
      throw new ErreurLampe('connexion à Aigostar impossible', 502)
    }
    const voulu = String(env.JARVIS_LAMPE ?? '').trim().toLowerCase()
    const appareil = (voulu && liste.find((a) => String(a.nickName ?? '').toLowerCase().includes(voulu))) || liste[0]
    if (!appareil) throw new ErreurLampe('aucun appareil sur le compte Aigostar', 404)
    const cap = capacites(await client.modele(appareil.iotId))
    if (!cap.interrupteur) throw new ErreurLampe('cette ampoule n’a pas d’interrupteur pilotable', 422)
    ctx = { client, iotId: appareil.iotId, nom: String(appareil.nickName ?? 'Ampoule'), interrupteur: cap.interrupteur, cap, construireCommande, lireEtat, kMin: K_MIN, kMax: K_MAX }
  }

  /** Connects once; a failure is remembered for RETRY_INIT_MS so the page polling cannot hammer the account. */
  async function pret() {
    if (ctx) return ctx
    if (!initialisation) {
      if (echecA !== null && maintenant() - echecA < RETRY_INIT_MS) throw new ErreurLampe('Aigostar indisponible, nouvel essai dans quelques secondes', 503)
      initialisation = connecter()
        .then(() => {
          echecA = null
        })
        .catch((e) => {
          echecA = maintenant()
          throw e instanceof ErreurLampe ? e : new ErreurLampe('connexion à Aigostar impossible', 502)
        })
        .finally(() => {
          initialisation = null
        })
    }
    await initialisation
    return ctx
  }

  async function lireCloud(forcer = false) {
    const c = await pret()
    if (!forcer && cloud && maintenant() - cloud.at < CLOUD_CACHE_MS) return cloud
    // Plusieurs requêtes de la page en même temps : une seule lecture chez Aigostar pour toutes.
    if (!lectureEnCours) {
      lectureEnCours = (async () => {
        let props
        try {
          props = await c.client.proprietes(c.iotId)
        } catch {
          throw new ErreurLampe('lecture Aigostar impossible', 502)
        }
        const lu = c.lireEtat(c.cap, props)
        cloud = {
          allumee: Boolean(Number(props[c.interrupteur])),
          luminosite_pct: Number.isFinite(lu.luminosite_pct) ? lu.luminosite_pct : Number.isFinite(Number(props.Brightness)) ? Number(props.Brightness) : null,
          temperature_k: Number.isFinite(lu.temperature_k) ? lu.temperature_k : null,
          at: maintenant(),
        }
        return cloud
      })().finally(() => {
        lectureEnCours = null
      })
    }
    return lectureEnCours
  }

  function vue(c, lu, ecritures) {
    const ordre = dernierOrdre && maintenant() - dernierOrdre.at < ORDRE_VALIDE_MS ? dernierOrdre : null
    const ordreK = dernierKelvin && maintenant() - dernierKelvin.at < ORDRE_VALIDE_MS ? dernierKelvin : null
    const allumee = ordre ? ordre.allumee : lu ? lu.allumee : null
    const ordreP = dernierPct && maintenant() - dernierPct.at < ORDRE_VALIDE_MS ? dernierPct : null
    const intensite = c.cap.luminosite ? { min: 1, max: 100, pct: ordreP ? ordreP.pct : lu ? lu.luminosite_pct : null } : null
    const temperature = c.cap.temperature
      ? { min: c.kMin, max: c.kMax, kelvin: ordreK ? ordreK.kelvin : lu ? lu.temperature_k : null }
      : null
    return {
      ok: true,
      nom: c.nom,
      allumee,
      source: ordre ? 'ordre' : lu ? 'cloud' : null,
      cloud: lu ? { allumee: lu.allumee, luminosite_pct: lu.luminosite_pct, temperature_k: lu.temperature_k, at: lu.at } : null,
      divergence: Boolean(ordre && lu && lu.allumee !== ordre.allumee),
      temperature,
      intensite,
      ecritures,
    }
  }

  /** Runs one write under the single lock; the lock is taken BEFORE any wait, so two quick calls cannot both pass. */
  async function ecrire(construire, apres, { ecritures }) {
    if (occupe) throw new ErreurLampe('une commande est déjà en cours', 409)
    occupe = true
    try {
      const c = await pret()
      const items = construire(c)
      try {
        await c.client.ecrireProprietes(c.iotId, items)
      } catch {
        throw new ErreurLampe('Aigostar a refusé la commande', 502)
      }
      apres()
      return vue(c, cloud, ecritures)
    } finally {
      occupe = false
    }
  }

  return {
    /** Starts the connection in the background at bridge start so the first click is already fast. */
    prechauffer: () => pret().then(() => undefined),

    async etat({ ecritures = false } = {}) {
      const c = await pret()
      let lu = null
      try {
        lu = await lireCloud()
      } catch {
        /* the order alone can still be shown */
      }
      return vue(c, lu, ecritures)
    },

    /** One signed call. No reading before or after: the answer comes back as soon as Aigostar accepts the order. */
    async commander(allumee, { ecritures = false } = {}) {
      if (typeof allumee !== 'boolean') throw new ErreurLampe('« allumee » doit être vrai ou faux', 400)
      return ecrire((c) => ({ [c.interrupteur]: allumee ? 1 : 0 }), () => { dernierOrdre = { allumee, at: maintenant() } }, { ecritures })
    },

    /** Intensity, 1 to 100 %. Same single write, same lock, same conversion code as the MCP server. */
    async intensite(pct, { ecritures = false } = {}) {
      if (!Number.isInteger(pct)) throw new ErreurLampe('« pct » doit être un entier', 400)
      return ecrire(
        (c) => {
          if (!c.cap.luminosite) throw new ErreurLampe('cette ampoule n’a pas de réglage d’intensité', 422)
          if (pct < 1 || pct > 100) throw new ErreurLampe('l’intensité doit être entre 1 et 100 %', 400)
          const cmd = c.construireCommande(c.cap, { luminosite: pct })
          if (cmd.erreur) throw new ErreurLampe('réglage refusé', 422)
          return cmd.items
        },
        () => { dernierPct = { pct, at: maintenant() } },
        { ecritures },
      )
    },

    /** White temperature in kelvins. Converted to the bulb's own scale by the same code the MCP server uses. */
    async regler(kelvin, { ecritures = false } = {}) {
      if (!Number.isInteger(kelvin)) throw new ErreurLampe('« kelvin » doit être un entier', 400)
      return ecrire(
        (c) => {
          if (!c.cap.temperature) throw new ErreurLampe('cette ampoule n’a pas de réglage de température', 422)
          if (kelvin < c.kMin || kelvin > c.kMax) throw new ErreurLampe(`la température doit être entre ${c.kMin} et ${c.kMax} K`, 400)
          const cmd = c.construireCommande(c.cap, { temperatureK: kelvin })
          if (cmd.erreur) throw new ErreurLampe('réglage refusé', 422)
          return cmd.items
        },
        () => { dernierKelvin = { kelvin, at: maintenant() } },
        { ecritures },
      )
    },
  }
}

/**
 * `GET /lampe/etat` (read), `POST /lampe/allumee` ({allumee: boolean}) `POST /lampe/temperature` ({kelvin: integer})
 * and `POST /lampe/intensite` ({pct: integer}) (act on the bulb).
 * Same Origin rule as the jobs; the command also needs writes enabled, like every tool that changes something.
 */
export function lampeRoute({ lampe, ecritures = false, allowNoOrigin = false } = {}) {
  return async (req, res, cors) => {
    const chemin = req.url?.split('?')[0]
    const lecture = req.method === 'GET' && chemin === '/lampe/etat'
    const ecriture = req.method === 'POST' && (chemin === '/lampe/allumee' || chemin === '/lampe/temperature' || chemin === '/lampe/intensite')
    if (!lecture && !ecriture) return false
    const fin = (code, corps) => {
      res.writeHead(code, { ...cors, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(JSON.stringify(corps))
      return true
    }
    if (!req.headers?.origin && !allowNoOrigin) return fin(403, { ok: false, erreur: 'origin required' })
    try {
      if (lecture) return fin(200, await lampe.etat({ ecritures }))
      if (!ecritures) return fin(403, { ok: false, erreur: 'écritures désactivées : relancez JARVIS avec les écritures activées', ecritures: false })
      let corps = ''
      for await (const morceau of req) {
        corps += morceau
        if (corps.length > 500) return fin(413, { ok: false, erreur: 'corps trop gros' })
      }
      let demande
      try {
        demande = JSON.parse(corps || '{}')
      } catch {
        return fin(400, { ok: false, erreur: 'corps illisible' })
      }
      if (chemin === '/lampe/intensite') return fin(200, await lampe.intensite(demande.pct, { ecritures }))
      if (chemin === '/lampe/temperature') return fin(200, await lampe.regler(demande.kelvin, { ecritures }))
      return fin(200, await lampe.commander(demande.allumee, { ecritures }))
    } catch (e) {
      if (e instanceof ErreurLampe) return fin(e.status, { ok: false, erreur: e.message, ecritures })
      console.warn('[jarvis] ampoule : erreur interne')
      return fin(500, { ok: false, erreur: 'erreur interne', ecritures })
    }
  }
}
