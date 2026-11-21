import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, createVerify } from 'node:crypto'
import { createGsc, signAssertion } from './gsc.mjs'

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
})
const KEY = JSON.stringify({ client_email: 'jarvis@projet.iam.gserviceaccount.com', private_key: privateKey, token_uri: 'https://evil.example/token' })
const reader = (txt) => async () => txt
const NOW = Date.parse('2026-11-21T12:00:00Z')
const rep = (status, body) => ({ ok: status < 400, status, json: async () => body })

test('assertion : JWT RS256 signé avec la clé, portée en lecture seule, valable 1 h', () => {
  const jwt = signAssertion({ email: 'a@b.iam.gserviceaccount.com', privateKey, now: NOW })
  const [h, p, s] = jwt.split('.')
  assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url')), { alg: 'RS256', typ: 'JWT' })
  const body = JSON.parse(Buffer.from(p, 'base64url'))
  assert.equal(body.iss, 'a@b.iam.gserviceaccount.com'); assert.equal(body.scope, 'https://www.googleapis.com/auth/webmasters.readonly')
  assert.equal(body.aud, 'https://oauth2.googleapis.com/token'); assert.equal(body.exp - body.iat, 3600)
  assert.equal(createVerify('RSA-SHA256').update(`${h}.${p}`).verify(publicKey, Buffer.from(s, 'base64url')), true)
})

test('visibilité : deux requêtes (28 j + 28 j précédents), jeton gardé, token_uri du fichier ignoré', async () => {
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push([String(url), init])
    if (String(url).startsWith('https://oauth2.googleapis.com/')) return rep(200, { access_token: 'tok', expires_in: 3600 })
    const { startDate } = JSON.parse(init.body)
    return rep(200, { rows: [startDate < '2026-10-01' ? { clicks: 40, impressions: 900, ctr: 0.044, position: 14.2 } : { clicks: 55, impressions: 1200, ctr: 0.0458, position: 12.1 }] })
  }
  const g = createGsc({ keyPath: '/k.json', fetchImpl, readFileImpl: reader(KEY), now: () => NOW })
  const v = await g.fetchVisibilite()
  assert.equal(v.unavailable, false); assert.equal(v.clicks, 55); assert.equal(v.impressions, 1200)
  assert.equal(v.position, 12.1); assert.equal(v.period, '2026-10-22 → 2026-11-18')
  assert.deepEqual(v.previous, { clicks: 40, impressions: 900 })
  assert.equal(calls.filter(([u]) => u.includes('oauth2')).length, 1)            // un seul jeton pour les deux requêtes
  assert.ok(calls.every(([u]) => !u.includes('evil.example')))                    // token_uri du fichier jamais utilisé
  const q = calls.find(([u]) => u.includes('searchAnalytics'))
  assert.equal(q[0], 'https://www.googleapis.com/webmasters/v3/sites/https%3A%2F%2Fwww.lavieenbois83.com%2F/searchAnalytics/query')
  assert.equal(q[1].headers.authorization, 'Bearer tok')
  await g.fetchVisibilite(); assert.equal(calls.filter(([u]) => u.includes('oauth2')).length, 1) // jeton réutilisé
})

test('visibilité : aucune donnée = zéros, pas une erreur', async () => {
  const fetchImpl = async (url) => (String(url).includes('oauth2') ? rep(200, { access_token: 't', expires_in: 3600 }) : rep(200, {}))
  const v = await createGsc({ keyPath: '/k', fetchImpl, readFileImpl: reader(KEY), now: () => NOW }).fetchVisibilite()
  assert.equal(v.clicks, 0); assert.equal(v.impressions, 0)
})

test('erreurs : clé illisible ou invalide, 403 explicite, Google refuse la clé, réseau', async () => {
  const ok = async (url) => (String(url).includes('oauth2') ? rep(200, { access_token: 't', expires_in: 3600 }) : rep(403, { error: { message: 'x' } }))
  const run = (read, fetchImpl = ok) => createGsc({ keyPath: '/k', fetchImpl, readFileImpl: read, now: () => NOW }).fetchVisibilite()
  await assert.rejects(() => run(async () => { throw new Error('ENOENT') }), /illisible/)
  await assert.rejects(() => run(reader('{"client_email":"a","private_key":"pas une clé"}')), /invalide/)
  await assert.rejects(() => run(reader(KEY)), /ajoutez l’adresse du compte de service/)
  await assert.rejects(() => run(reader(KEY), async () => rep(400, { error: 'invalid_grant', error_description: 'Invalid JWT' })), /refuse la clé.*Invalid JWT/)
  await assert.rejects(() => run(reader(KEY), async () => { throw new Error('ECONNRESET') }), /Google injoignable/)
})
