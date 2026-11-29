import test from 'node:test'
import assert from 'node:assert/strict'
import { creerNas, nasRoute, niveauStockage, resumerStockage, identifiantsTrousseau, posterEpingle } from './nas.mjs'
import tls from 'node:tls'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Faux NAS : aucun réseau, aucun Trousseau réel, identifiants inventés. */
const env = { JARVIS_NAS_HOST: 'nas.test', JARVIS_NAS_CERT: 'AA:BB' }
const STOCKAGE = { volumes: [{ vol_path: '/volume1', status: 'normal', size: { total: '1000', used: '250' } }], disks: [{ name: 'Disque 1', status: 'normal', smart_status: 'normal', temp: 31, serial: 'SECRET-SERIE' }] }
function faux({ login = { success: true, data: { sid: 'SID-1' } }, lectures = [{ success: true, data: STOCKAGE }], enLigne = true, ident = { compte: 'jarvis', passe: 'mdp-invente' } } = {}) {
  const appels = []
  const poster = async ({ corps }) => {
    const p = Object.fromEntries(new URLSearchParams(corps))
    appels.push(p)
    return p.method === 'login' ? login : (lectures.length > 1 ? lectures.shift() : lectures[0])
  }
  return { appels, options: { env, poster, sonder: async () => enLigne, identifiants: async () => ident } }
}

test('volumes et disques résumés, sans numéro de série', async () => {
  const { options } = faux()
  const e = await creerNas(options).etat()
  assert.equal(e.niveau, 'normal')
  assert.deepEqual(e.volumes, [{ nom: '/volume1', etat: 'normal', total: 1000, utilise: 250, pct: 25 }])
  assert.deepEqual(e.disques, [{ nom: 'Disque 1', etat: 'normal', smart: 'normal', temperature: 31 }])
  assert.doesNotMatch(JSON.stringify(e), /SECRET-SERIE|mdp-invente|SID-1/)
})

test('niveaux : alerte disque, volume dégradé, presque plein, rien de lu', () => {
  const n = (d) => niveauStockage(resumerStockage(d))
  assert.equal(n({ disks: [{ status: 'crashed' }] }), 'alerte')
  assert.equal(n({ disks: [{ status: 'normal', smart_status: 'warning' }] }), 'alerte')
  assert.equal(n({ volumes: [{ status: 'degrade', size: { total: 10, used: 1 } }] }), 'alerte')
  assert.equal(n({ volumes: [{ status: 'normal', size: { total: 100, used: 95 } }] }), 'attention')
  assert.equal(n({ volumes: [{ status: 'attention', size: { total: 100, used: 97 } }], disks: [{ status: 'normal' }] }), 'attention')
  assert.equal(n({ volumes: [{ status: 'attention' }], disks: [{ status: 'crashed' }] }), 'alerte')
  assert.equal(n({}), 'inconnu')
})

test('hors ligne ou non configuré : aucune connexion tentée', async () => {
  const off = faux({ enLigne: false })
  assert.equal((await creerNas(off.options).etat()).enLigne, false)
  assert.equal(off.appels.length, 0)
  const vide = faux()
  const e = await creerNas({ ...vide.options, env: {} }).etat()
  assert.equal(e.configure, false)
  assert.equal(vide.appels.length, 0)
  const injecte = creerNas({ ...vide.options, env: { JARVIS_NAS_HOST: 'nas/../x; rm' } })
  assert.equal(injecte.adresseFinder(), null)
})

test('sans compte dans le Trousseau : en ligne, message clair', async () => {
  const { options, appels } = faux({ ident: null })
  const e = await creerNas(options).etat()
  assert.equal(e.enLigne, true)
  assert.match(e.message, /jarvis-nas/)
  assert.equal(e.niveau, 'inconnu')
  assert.equal(appels.length, 0)
})

test('connexion refusée : cause dite, puis aucun nouvel essai pendant 5 minutes', async () => {
  const { options, appels } = faux({ login: { success: false, error: { code: 403 } } })
  let t = 0
  const nas = creerNas({ ...options, maintenant: () => t })
  assert.match((await nas.etat()).message, /double authentification/)
  t = 2 * 60_000
  assert.match((await nas.etat({ forcer: true })).message, /nouvel essai/)
  assert.equal(appels.filter((a) => a.method === 'login').length, 1)
  t = 6 * 60_000
  await nas.etat({ forcer: true })
  assert.equal(appels.filter((a) => a.method === 'login').length, 2)
})

test('session expirée : une reconnexion ; droits insuffisants : message', async () => {
  const a = faux({ lectures: [{ success: false, error: { code: 119 } }, { success: true, data: STOCKAGE }] })
  assert.equal((await creerNas(a.options).etat()).niveau, 'normal')
  assert.equal(a.appels.filter((x) => x.method === 'login').length, 2)
  const b = faux({ lectures: [{ success: false, error: { code: 105 } }] })
  assert.match((await creerNas(b.options).etat()).message, /administrateur/)
})

test('seules la connexion et la lecture du stockage sont appelées', async () => {
  const { options, appels } = faux()
  const nas = creerNas(options)
  await nas.etat()
  await nas.etat({ forcer: true })
  assert.deepEqual([...new Set(appels.map((a) => a.method))].sort(), ['load_info', 'login'])
})

test('Trousseau : lecture par faux `security`, null si absent', async () => {
  const run = (_c, args, _o, cb) => cb(null, args.includes('-w') ? 'mdp-invente\n' : 'x "acct"<blob>="jarvis" y')
  assert.deepEqual(await identifiantsTrousseau('s', run), { compte: 'jarvis', passe: 'mdp-invente' })
  assert.equal(await identifiantsTrousseau('s', (_c, _a, _o, cb) => cb(new Error('absent'))), null)
})

test('certificat épinglé : rien n’est envoyé si l’empreinte diffère', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nas-'))
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem'), '-days', '1', '-subj', '/CN=test'], { stdio: 'ignore' })
  const recu = []
  const serveur = tls.createServer({ key: readFileSync(join(dir, 'k.pem')), cert: readFileSync(join(dir, 'c.pem')) }, (s) => {
    s.on('error', () => {})
    s.on('data', (d) => {
      recu.push(String(d))
      s.end('HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: 16\r\nconnection: close\r\n\r\n{"success":true}')
    })
  })
  await new Promise((r) => serveur.listen(0, '127.0.0.1', r))
  const port = serveur.address().port
  const empreinte = new (await import('node:crypto')).X509Certificate(readFileSync(join(dir, 'c.pem'))).fingerprint256
  try {
    await assert.rejects(() => posterEpingle({ hote: '127.0.0.1', port, empreinte: 'AA:BB', chemin: '/x', corps: 'passwd=mdp-invente' }), /certificat/)
    await assert.rejects(() => posterEpingle({ hote: '127.0.0.1', port, empreinte: '', chemin: '/x', corps: 'passwd=mdp-invente' }), /certificat/)
    await new Promise((r) => setTimeout(r, 100))
    assert.equal(recu.join(''), '')
    assert.deepEqual(await posterEpingle({ hote: '127.0.0.1', port, empreinte, chemin: '/x', corps: 'passwd=mdp-invente' }), { success: true })
    assert.match(recu.join(''), /passwd=mdp-invente/)
  } finally {
    serveur.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('routes : origine exigée, ouverture du Finder sur la seule adresse configurée', async () => {
  const { options } = faux()
  const ouverts = []
  const route = nasRoute({ nas: creerNas(options), ouvrir: (a) => ouverts.push(a) })
  const appel = (url, method = 'GET', origin = 'http://localhost:5173') =>
    new Promise((resolve) => {
      const res = { writeHead(c) { this.c = c }, end(t) { resolve({ code: this.c, corps: JSON.parse(t) }) } }
      route({ url, method, headers: origin ? { origin } : {} }, res, {}).then((pris) => pris === false && resolve({ pris: false }))
    })
  assert.equal((await appel('/autre')).pris, false)
  assert.equal((await appel('/nas/finder')).pris, false)
  assert.equal((await appel('/nas/etat', 'GET', null)).code, 403)
  assert.equal((await appel('/nas/finder', 'POST', null)).code, 403)
  assert.equal(ouverts.length, 0)
  assert.equal((await appel('/nas/etat')).code, 200)
  assert.equal((await appel('/nas/finder?url=smb://ailleurs', 'POST')).code, 200)
  assert.deepEqual(ouverts, ['smb://nas.test'])
})
