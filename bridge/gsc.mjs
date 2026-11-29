/**
 * Google Search Console, read straight from Google's API with a service account.
 *
 * No model, no third party in between: the bridge signs a short-lived assertion with the
 * service account's private key, trades it for a read-only access token, and asks
 * `searchAnalytics.query` for the last 28 days and the 28 days before.
 *
 *   JARVIS_GSC_KEY   path of the service account's JSON key (never leaves this machine)
 *   JARVIS_GSC_SITE  the property exactly as Search Console lists it
 *                    (default https://www.lavieenbois83.com/)
 *
 * What goes out: the signed assertion to oauth2.googleapis.com, and the query to
 * www.googleapis.com. The key file's `token_uri` is ignored on purpose: a file must not be
 * able to redirect a signed assertion to another host.
 */
import { createSign } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { clean, normalizeVisibilite } from './jobs.mjs'

const SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const API = 'https://www.googleapis.com/webmasters/v3/sites'
/** Search Console data lags by about two days. */
const LAG_DAYS = 3
const WINDOW_DAYS = 28
const TIMEOUT_MS = 20_000
/** Google's answers here are a few hundred bytes; anything bigger is refused unread. */
const MAX_BYTES = 1_000_000

const b64u = (x) => Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64url')
const jour = (ms) => new Date(ms).toISOString().slice(0, 10)

export function signAssertion({ email, privateKey, now }) {
  const iat = Math.floor(now / 1000)
  const head = b64u({ alg: 'RS256', typ: 'JWT' })
  const body = b64u({ iss: email, scope: SCOPE, aud: TOKEN_URL, iat, exp: iat + 3600 })
  const sig = createSign('RSA-SHA256').update(`${head}.${body}`).sign(privateKey).toString('base64url')
  return `${head}.${body}.${sig}`
}

export function createGsc({
  keyPath,
  site = 'https://www.lavieenbois83.com/',
  fetchImpl = fetch,
  readFileImpl = readFile,
  now = Date.now,
  timeoutMs = TIMEOUT_MS,
} = {}) {
  let key = null
  let token = null

  async function loadKey() {
    if (key) return key
    let raw
    try {
      raw = JSON.parse(await readFileImpl(keyPath, 'utf8'))
    } catch {
      throw new Error('clé Search Console illisible (JARVIS_GSC_KEY)')
    }
    if (typeof raw?.client_email !== 'string' || !/^-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(String(raw?.private_key ?? ''))) {
      throw new Error('clé Search Console invalide : ce n’est pas une clé de compte de service')
    }
    key = { email: raw.client_email, privateKey: raw.private_key }
    return key
  }

  /** Reads the body with a byte budget (streamed when possible), then parses it as JSON ({} if it is not). */
  async function lireCorps(res) {
    const declare = Number(res.headers?.get?.('content-length'))
    if (declare > MAX_BYTES) throw new Error('réponse de Google trop volumineuse')
    let texte
    if (res.body?.getReader) {
      const lecteur = res.body.getReader()
      const morceaux = []
      let total = 0
      for (;;) {
        const { done, value } = await lecteur.read()
        if (done) break
        total += value.byteLength
        if (total > MAX_BYTES) {
          lecteur.cancel().catch(() => {})
          throw new Error('réponse de Google trop volumineuse')
        }
        morceaux.push(value)
      }
      texte = Buffer.concat(morceaux).toString('utf8')
    } else {
      texte = await res.text()
      if (texte.length > MAX_BYTES) throw new Error('réponse de Google trop volumineuse')
    }
    try {
      return JSON.parse(texte)
    } catch {
      return {}
    }
  }

  /**
   * One request, from the first byte sent to the last byte of the body, under ONE deadline.
   * Returns {ok, status, data}. A body that never finishes ends as "Google injoignable".
   */
  async function http(url, init) {
    const ctl = new AbortController()
    let timer
    const delai = new Promise((_, rejeter) => {
      timer = setTimeout(() => {
        ctl.abort()
        rejeter(new Error('Google injoignable'))
      }, timeoutMs)
    })
    try {
      return await Promise.race([
        (async () => {
          const res = await fetchImpl(url, { ...init, signal: ctl.signal })
          return { ok: res.ok, status: res.status, data: await lireCorps(res) }
        })(),
        delai,
      ])
    } catch (e) {
      throw /trop volumineuse|injoignable/.test(e?.message ?? '') ? e : new Error('Google injoignable')
    } finally {
      clearTimeout(timer)
    }
  }

  let pending = null
  /** One token request at a time: parallel queries share it instead of each asking Google. */
  function accessToken() {
    if (token && token.exp - 60_000 > now()) return Promise.resolve(token.value)
    pending ??= demanderJeton().finally(() => { pending = null })
    return pending
  }

  async function demanderJeton() {
    const k = await loadKey()
    const assertion = signAssertion({ ...k, now: now() })
    const res = await http(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
    })
    const data = res.data
    if (!res.ok || typeof data.access_token !== 'string') {
      throw new Error(`Google refuse la clé du compte de service (${clean(data.error_description || data.error || res.status, 80)})`)
    }
    token = { value: data.access_token, exp: now() + Math.max(60, Number(data.expires_in) || 3600) * 1000 }
    return token.value
  }

  async function query(startDate, endDate) {
    const res = await http(`${API}/${encodeURIComponent(site)}/searchAnalytics/query`, {
      method: 'POST',
      headers: { authorization: `Bearer ${await accessToken()}`, 'content-type': 'application/json' },
      body: JSON.stringify({ startDate, endDate }),
    })
    if (!res.ok) {
      const why = clean(res.data?.error?.message, 100)
      if (res.status === 403) throw new Error('accès refusé : ajoutez l’adresse du compte de service comme utilisateur dans Search Console')
      if (res.status === 401) token = null
      throw new Error(`Search Console a répondu ${res.status}${why ? ` (${why})` : ''}`)
    }
    const row = res.data.rows?.[0] ?? {}
    return { clicks: row.clicks ?? 0, impressions: row.impressions ?? 0, ctr: row.ctr ?? 0, position: row.position ?? 0 }
  }

  /** Same shape as the other jobs: what the "Google · 28 j" card expects. */
  async function fetchVisibilite() {
    const fin = now() - LAG_DAYS * 86_400_000
    const debut = fin - (WINDOW_DAYS - 1) * 86_400_000
    const finPrec = debut - 86_400_000
    const debutPrec = finPrec - (WINDOW_DAYS - 1) * 86_400_000
    const [cur, prev] = await Promise.all([query(jour(debut), jour(fin)), query(jour(debutPrec), jour(finPrec))])
    return normalizeVisibilite({ ...cur, period: `${jour(debut)} → ${jour(fin)}`, previous: prev })
  }

  return { fetchVisibilite }
}
