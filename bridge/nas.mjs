import { execFile } from 'node:child_process'
import http from 'node:http'
import net from 'node:net'
import tls from 'node:tls'

/**
 * The NAS card: is the Synology reachable, how full are its volumes, are its disks healthy.
 *
 * Disk health needs a DSM ADMINISTRATOR account (owner's choice, 28 November 2026). It must be an account made
 * for JARVIS only. What keeps it contained here:
 *   - the password stays in the macOS Keychain (item `jarvis-nas`), is read only to log in, never logged, never
 *     sent to the page;
 *   - HTTPS only, and the certificate is PINNED by its SHA-256 fingerprint (a Synology default certificate cannot
 *     be validated): nothing is sent before the fingerprint matches;
 *   - this module only calls login and read methods;
 *   - after a refused login it waits before trying again, so the NAS never auto-blocks this Mac.
 * It does NOT protect the password from other programs of this user's session, including JARVIS's own agent when
 * writes are enabled: that risk is inherent to storing it on this Mac.
 */

const PORT = 5001
const TIMEOUT_MS = 8_000
const MAX_OCTETS = 1_000_000
const CACHE_MS = 60_000
const ATTENTE_ECHEC_MS = 5 * 60_000

export class ErreurNas extends Error {
  constructor(message, code = null) {
    super(message)
    this.name = 'ErreurNas'
    this.code = code
  }
}

const CAUSES_CONNEXION = {
  400: 'identifiant ou mot de passe refusé',
  401: 'compte désactivé',
  402: 'permission refusée à ce compte',
  403: 'le compte demande une double authentification (à désactiver pour ce compte dédié)',
  404: 'code de double authentification refusé',
  406: 'la double authentification est imposée à ce compte',
  407: 'adresse de ce Mac bloquée par le NAS',
  409: 'mot de passe expiré',
  410: 'le mot de passe doit être changé sur le NAS',
}

export const normaliserEmpreinte = (s) => String(s ?? '').replace(/[^0-9a-f]/gi, '').toUpperCase()

/** One HTTPS POST whose body leaves only after the server proved it holds the pinned certificate. */
export function posterEpingle({ hote, empreinte, chemin, corps, port = PORT }) {
  return new Promise((resolve, reject) => {
    const echec = (m) => reject(new ErreurNas(m))
    const socket = tls.connect({ host: hote, port, rejectUnauthorized: false, servername: net.isIP(hote) ? undefined : hote })
    socket.setTimeout(TIMEOUT_MS, () => socket.destroy(new Error('délai dépassé')))
    socket.once('error', () => echec('NAS injoignable'))
    socket.once('secureConnect', () => {
      const vue = normaliserEmpreinte(socket.getPeerCertificate()?.fingerprint256)
      if (!empreinte || vue !== normaliserEmpreinte(empreinte)) {
        socket.destroy()
        return echec('certificat du NAS différent de celui enregistré : rien n’a été envoyé')
      }
      const req = http.request(
        { createConnection: () => socket, host: hote, path: chemin, method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(corps), connection: 'close' } },
        (res) => {
          let brut = ''
          res.setEncoding('utf8')
          res.on('data', (d) => {
            brut += d
            if (brut.length > MAX_OCTETS) socket.destroy()
          })
          res.on('end', () => {
            socket.destroy()
            try {
              resolve(JSON.parse(brut))
            } catch {
              echec('réponse du NAS illisible')
            }
          })
        },
      )
      req.on('error', () => echec('NAS injoignable'))
      req.end(corps)
    })
  })
}

export function portOuvert(hote, port = PORT, delai = 2500) {
  return new Promise((resolve) => {
    const s = net.connect({ host: hote, port })
    const fin = (v) => {
      s.destroy()
      resolve(v)
    }
    s.setTimeout(delai, () => fin(false))
    s.once('connect', () => fin(true))
    s.once('error', () => fin(false))
  })
}

/** Account and password from the Keychain item the owner created, or null. `run` is injectable for tests. */
export function identifiantsTrousseau(service = 'jarvis-nas', run = execFile) {
  const lire = (args) =>
    new Promise((resolve) => run('/usr/bin/security', args, { encoding: 'utf8', timeout: 10_000 }, (e, out) => resolve(e ? null : String(out))))
  return Promise.all([lire(['find-generic-password', '-s', service, '-w']), lire(['find-generic-password', '-s', service])]).then(([mdp, fiche]) => {
    const compte = /"acct"<blob>="([^"]*)"/.exec(fiche ?? '')?.[1]
    const passe = mdp?.replace(/\r?\n$/, '')
    return compte && passe ? { compte, passe } : null
  })
}

const entier = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null)
const court = (v, n = 60) => (typeof v === 'string' ? v.slice(0, n) : '')

/** Volumes and disks from `load_info`, keeping only what the card prints. */
export function resumerStockage(data) {
  const volumes = (Array.isArray(data?.volumes) ? data.volumes : []).slice(0, 8).map((v, i) => {
    const total = entier(v?.size?.total)
    const utilise = entier(v?.size?.used)
    return {
      nom: court(v?.vol_path || v?.id) || `volume ${i + 1}`,
      etat: court(v?.status, 30) || 'inconnu',
      total,
      utilise,
      pct: total && utilise !== null ? Math.round((utilise / total) * 100) : null,
    }
  })
  const disques = (Array.isArray(data?.disks) ? data.disks : []).slice(0, 24).map((d, i) => ({
    nom: court(d?.name || d?.id) || `disque ${i + 1}`,
    etat: court(d?.status, 30) || 'inconnu',
    smart: court(d?.smart_status, 30) || null,
    temperature: entier(d?.temp),
  }))
  return { volumes, disques }
}

/** `alerte` as soon as something is not reported normal; `attention` for a volume nearly full. */
export function niveauStockage({ volumes, disques }) {
  if (!volumes.length && !disques.length) return 'inconnu'
  const mauvais = (e) => e && e !== 'normal'
  // DSM reports a volume as `attention` when it is running out of space: a warning, not a failing disk.
  if (disques.some((d) => mauvais(d.etat) || mauvais(d.smart)) || volumes.some((v) => mauvais(v.etat) && v.etat !== 'attention')) return 'alerte'
  if (volumes.some((v) => v.etat === 'attention' || (v.pct !== null && v.pct >= 90))) return 'attention'
  return 'normal'
}

export function creerNas({
  env = process.env,
  poster = posterEpingle,
  sonder = portOuvert,
  identifiants = () => identifiantsTrousseau(),
  maintenant = () => Date.now(),
} = {}) {
  const hote = String(env.JARVIS_NAS_HOST ?? '').trim()
  const empreinte = String(env.JARVIS_NAS_CERT ?? '').trim()
  // A host name or an IP address only: it is used in a connection and in `smb://…`.
  const hoteValide = /^[A-Za-z0-9][A-Za-z0-9.-]{0,100}$/.test(hote)
  let sid = null
  let cache = null
  let echec = null // { at, message }
  let enCours = null

  const appel = (params) => poster({ hote, empreinte, chemin: '/webapi/entry.cgi', corps: new URLSearchParams(params).toString() })

  async function connecter() {
    if (echec && maintenant() - echec.at < ATTENTE_ECHEC_MS) throw new ErreurNas(`${echec.message} (nouvel essai dans quelques minutes)`)
    const ident = await identifiants()
    if (!ident) throw new ErreurNas('compte non configuré : élément « jarvis-nas » absent du Trousseau', 'absent')
    const r = await appel({ api: 'SYNO.API.Auth', version: '6', method: 'login', account: ident.compte, passwd: ident.passe, format: 'sid' })
    if (!r?.success || !r.data?.sid) {
      const message = CAUSES_CONNEXION[r?.error?.code] ?? `connexion refusée par le NAS (code ${entier(r?.error?.code) ?? '?'})`
      echec = { at: maintenant(), message }
      throw new ErreurNas(message)
    }
    echec = null
    sid = r.data.sid
  }

  async function stockage(rejouer = true) {
    if (!sid) await connecter()
    const r = await appel({ api: 'SYNO.Storage.CGI.Storage', version: '1', method: 'load_info', _sid: sid })
    if (r?.success) return resumerStockage(r.data)
    const code = entier(r?.error?.code)
    sid = null
    // 105: not allowed · 106/107/119: the session expired or was lost.
    if (code === 105) throw new ErreurNas('ce compte n’a pas le droit de lire le stockage (il faut un administrateur)')
    if (rejouer && [106, 107, 119].includes(code)) return stockage(false)
    throw new ErreurNas(`lecture du stockage refusée (code ${code ?? '?'})`)
  }

  async function lire() {
    const base = { ok: true, configure: hoteValide, hote: hoteValide ? hote : null, admin: hoteValide ? `https://${hote}:${PORT}/` : null }
    if (!hoteValide) return { ...base, enLigne: false, message: 'NAS non configuré (JARVIS_NAS_HOST)', volumes: [], disques: [], niveau: 'inconnu', verifieA: maintenant() }
    if (!(await sonder(hote))) return { ...base, enLigne: false, message: 'NAS injoignable (éteint, en veille ou autre réseau)', volumes: [], disques: [], niveau: 'inconnu', verifieA: maintenant() }
    try {
      const s = await stockage()
      return { ...base, enLigne: true, message: null, ...s, niveau: niveauStockage(s), verifieA: maintenant() }
    } catch (e) {
      const message = e instanceof ErreurNas ? e.message : 'lecture du NAS impossible'
      return { ...base, enLigne: true, message, volumes: [], disques: [], niveau: 'inconnu', verifieA: maintenant() }
    }
  }

  return {
    /** Cached one minute; concurrent requests share one reading. */
    async etat({ forcer = false } = {}) {
      if (!forcer && cache && maintenant() - cache.verifieA < CACHE_MS) return cache
      if (!enCours) {
        enCours = lire()
          .then((v) => (cache = v))
          .finally(() => {
            enCours = null
          })
      }
      return enCours
    },
    /** The address to hand to the Finder, or null. Built from the configuration only, never from a request. */
    adresseFinder: () => (hoteValide ? `smb://${hote}` : null),
  }
}

/**
 * `GET /nas/etat` and `POST /nas/finder` (asks macOS to show the NAS's shares in the Finder; takes no input).
 * Same Origin rule as the jobs.
 */
export function nasRoute({ nas, allowNoOrigin = false, ouvrir = (adresse) => execFile('/usr/bin/open', [adresse], () => {}) } = {}) {
  return async (req, res, cors) => {
    const chemin = String(req.url ?? '').split('?')[0]
    const lecture = req.method === 'GET' && chemin === '/nas/etat'
    const finder = req.method === 'POST' && chemin === '/nas/finder'
    if (!lecture && !finder) return false
    const fin = (code, corps) => {
      res.writeHead(code, { ...cors, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(JSON.stringify(corps))
      return true
    }
    if (!req.headers?.origin && !allowNoOrigin) return fin(403, { ok: false, erreur: 'origin required' })
    try {
      if (lecture) return fin(200, await nas.etat({ forcer: /(^|&)forcer=1/.test(String(req.url).split('?')[1] ?? '') }))
      const adresse = nas.adresseFinder()
      if (!adresse) return fin(404, { ok: false, erreur: 'NAS non configuré' })
      ouvrir(adresse)
      return fin(200, { ok: true })
    } catch {
      console.warn('[jarvis] nas : erreur interne')
      return fin(500, { ok: false, erreur: 'erreur interne' })
    }
  }
}
