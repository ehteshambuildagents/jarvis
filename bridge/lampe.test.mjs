import test from 'node:test'
import assert from 'node:assert/strict'
import { creerLampe, lampeRoute, ErreurLampe } from './lampe.mjs'

/** Même interface que aigosmart-mcp/src/lights.mjs, réduite à ce que le pont utilise (échelle 0-100 <-> 2700-6500 K). */
let sansIntensite = false
const lights = {
  K_MIN: 2700,
  K_MAX: 6500,
  capacites: (tsl) => {
    const ids = new Set(tsl.properties.map((p) => p.identifier))
    return { interrupteur: ids.has('LightSwitch') ? 'LightSwitch' : null, temperature: ids.has('ColorTemperature') ? { min: 0, max: 100 } : null, luminosite: ids.has('Brightness') && !sansIntensite ? { min: 1, max: 100 } : null }
  },
  construireCommande: (cap, d) => ({ items: d.luminosite !== undefined ? { Brightness: d.luminosite } : { ColorTemperature: Math.round(((d.temperatureK - 2700) / 3800) * 100) } }),
  lireEtat: (cap, props) => ({ ...(props.ColorTemperature === undefined ? {} : { temperature_k: Math.round(2700 + (props.ColorTemperature / 100) * 3800) }), ...(props.Brightness === undefined ? {} : { luminosite_pct: props.Brightness }) }),
}

/** Faux cloud : aucun réseau, aucun vrai Trousseau (identifiants fournis par l'environnement du test). */
function faux({ appareils = [{ iotId: 'i1', nickName: 'Salon' }], cloudAllume = true, refuse = false, besoinCode = false, trousseauVide = false, sansTemperature = false } = {}) {
  const journal = { connexions: 0, ecritures: [], lectures: 0 }
  class NeedSecurityCodeError extends Error {}
  class AigoClient {
    constructor() { journal.connexions++ }
    async listerAppareils() { if (besoinCode) throw new NeedSecurityCodeError('code'); return appareils }
    async modele() { return { properties: [{ identifier: 'LightSwitch' }, { identifier: 'Brightness' }, ...(sansTemperature ? [] : [{ identifier: 'ColorTemperature' }])] } }
    async proprietes() { journal.lectures++; return { LightSwitch: cloudAllume ? 1 : 0, Brightness: 27, ColorTemperature: 4 } }
    async ecrireProprietes(id, items) { if (refuse) throw new Error('secret-cloud'); journal.ecritures.push({ id, items }) }
  }
  const importer = async (chemin) => {
    if (chemin.endsWith('client.mjs')) return { AigoClient, NeedSecurityCodeError }
    if (chemin.endsWith('server.mjs')) return { identifiantsDepuisTrousseau: () => { if (trousseauVide) return null; throw new Error('le vrai Trousseau ne doit JAMAIS être lu par un test') } }
    if (chemin.endsWith('lights.mjs')) return lights
    throw new Error('import inattendu ' + chemin)
  }
  return { importer, journal }
}
const env = { AIGO_EMAIL: 'test@exemple.fr', AIGO_PASSWORD: 'pas-un-vrai-mot-de-passe' }

function appel(route, { method = 'GET', url, origin = 'http://localhost:5173', body } = {}) {
  return new Promise((resolve) => {
    const req = (async function* () { if (body !== undefined) yield JSON.stringify(body) })()
    req.method = method
    req.url = url
    req.headers = origin ? { origin } : {}
    const res = { writeHead(code, h) { this.code = code; this.h = h }, end(txt) { resolve({ code: this.code, corps: txt ? JSON.parse(txt) : null }) } }
    Promise.resolve(route(req, res, {})).then((pris) => { if (pris === false) resolve({ pris: false }) })
  })
}

test('une seule connexion pour plusieurs requêtes, lecture du cloud mise en cache', async () => {
  const { importer, journal } = faux()
  const l = creerLampe({ env, importer })
  await Promise.all([l.etat(), l.etat(), l.etat()])
  await l.etat()
  assert.equal(journal.connexions, 1)
  assert.equal(journal.lectures, 1)
})

test('commande : une seule écriture, sans lecture avant ni après, état estimé = dernier ordre', async () => {
  const { importer, journal } = faux({ cloudAllume: true })
  const l = creerLampe({ env, importer })
  await l.etat()
  const lectures = journal.lectures
  const r = await l.commander(false, { ecritures: true })
  assert.deepEqual(journal.ecritures, [{ id: 'i1', items: { LightSwitch: 0 } }])
  assert.equal(journal.lectures, lectures)           // aucune relecture pendant la commande
  assert.equal(r.allumee, false)                      // estimé : le dernier ordre
  assert.equal(r.source, 'ordre')
  const e = await l.etat()
  assert.equal(e.cloud.allumee, true)                 // le cloud, lui, n'a pas bougé
  assert.equal(e.divergence, true)                    // et la page en est prévenue
})

test('le dernier ordre cesse d’être cru au bout de 10 minutes', async () => {
  const { importer } = faux({ cloudAllume: true })
  let t = 1_000
  const l = creerLampe({ env, importer, maintenant: () => t })
  await l.commander(false, { ecritures: true })
  t += 11 * 60_000
  const e = await l.etat()
  assert.equal(e.source, 'cloud')
  assert.equal(e.allumee, true)
})

test('refus du cloud, argument invalide, commande simultanée', async () => {
  const refus = faux({ refuse: true })
  await assert.rejects(() => creerLampe({ env, importer: refus.importer }).commander(true), (e) => e instanceof ErreurLampe && e.status === 502 && !/secret/.test(e.message))
  const { importer } = faux()
  const l = creerLampe({ env, importer })
  await assert.rejects(() => l.commander('oui'), (e) => e.status === 400)
  const a = l.commander(true)
  await assert.rejects(() => l.commander(false), (e) => e.status === 409)
  await a
})

test('connexion impossible : message sûr, nouvel essai différé de 30 s, puis reprise', async () => {
  const code = faux({ besoinCode: true })
  let t = 0
  const l = creerLampe({ env, importer: code.importer, maintenant: () => t })
  await assert.rejects(() => l.etat(), (e) => e.status === 503 && /code de vérification/.test(e.message))
  await assert.rejects(() => l.etat(), (e) => /nouvel essai/.test(e.message))
  assert.equal(code.journal.connexions, 1)            // pas de seconde tentative immédiate
  t += 31_000
  await assert.rejects(() => l.etat(), (e) => /code de vérification/.test(e.message))
  assert.equal(code.journal.connexions, 2)
})

test('sans identifiants (Trousseau vide) : message clair, aucune connexion tentée', async () => {
  const { importer, journal } = faux({ trousseauVide: true })
  await assert.rejects(() => creerLampe({ env: {}, importer }).etat(), (e) => e instanceof ErreurLampe && e.status === 503 && /Trousseau/.test(e.message))
  assert.equal(journal.connexions, 0)
})

test('route : origine exigée, écritures exigées pour commander, lecture libre', async () => {
  const { importer, journal } = faux()
  const lampe = creerLampe({ env, importer })
  const sans = lampeRoute({ lampe, ecritures: false })
  const avec = lampeRoute({ lampe, ecritures: true })

  assert.equal((await appel(sans, { url: '/lampe/autre' })).pris, false)
  assert.equal((await appel(sans, { url: '/lampe/etat', origin: null })).code, 403)
  const lu = await appel(sans, { url: '/lampe/etat' })
  assert.equal(lu.code, 200); assert.equal(lu.corps.ecritures, false); assert.equal(lu.corps.nom, 'Salon')

  const refuse = await appel(sans, { method: 'POST', url: '/lampe/allumee', body: { allumee: false } })
  assert.equal(refuse.code, 403); assert.equal(journal.ecritures.length, 0)   // rien n'a été écrit

  assert.equal((await appel(avec, { method: 'POST', url: '/lampe/allumee', origin: null, body: { allumee: false } })).code, 403)
  const ok = await appel(avec, { method: 'POST', url: '/lampe/allumee', body: { allumee: false } })
  assert.equal(ok.code, 200); assert.equal(ok.corps.allumee, false)
  assert.equal(journal.ecritures.length, 1)
  assert.equal((await appel(avec, { method: 'POST', url: '/lampe/allumee', body: { allumee: 'x' } })).code, 400)
})

test('route : une erreur inconnue ne fuit rien', async () => {
  const lampe = { etat: async () => { throw new Error('jeton-secret-12345') } }
  const r = await appel(lampeRoute({ lampe }), { url: '/lampe/etat' })
  assert.equal(r.code, 500)
  assert.ok(!JSON.stringify(r.corps).includes('secret'))
})

test('température : conversion, état estimé = dernier réglage, une écriture, bornes', async () => {
  const { importer, journal } = faux()
  const l = creerLampe({ env, importer })
  const e0 = await l.etat()
  assert.deepEqual(e0.temperature, { min: 2700, max: 6500, kelvin: 2852 })     // lu au cloud : 4/100
  const r = await l.regler(4600, { ecritures: true })
  assert.deepEqual(journal.ecritures.at(-1), { id: 'i1', items: { ColorTemperature: 50 } })
  assert.equal(r.temperature.kelvin, 4600)                                      // estimé : le dernier réglage
  assert.equal((await l.etat()).cloud.temperature_k, 2852)                      // le cloud, lui, n'a pas bougé
  await assert.rejects(() => l.regler(2000), (e) => e.status === 400 && /entre 2700 et 6500/.test(e.message))
  await assert.rejects(() => l.regler(7000), (e) => e.status === 400)
  await assert.rejects(() => l.regler(4000.5), (e) => e.status === 400)
  await assert.rejects(() => l.regler('4000'), (e) => e.status === 400)
  assert.equal(journal.ecritures.length, 1)                                     // aucun réglage hors bornes n'est parti
})

test('température : ampoule sans réglage de blanc, et verrou partagé avec l’interrupteur', async () => {
  const sans = faux({ sansTemperature: true })
  const l0 = creerLampe({ env, importer: sans.importer })
  assert.equal((await l0.etat()).temperature, null)
  await assert.rejects(() => l0.regler(4000), (e) => e.status === 422)
  const { importer } = faux()
  const l = creerLampe({ env, importer })
  const a = l.regler(3000)
  await assert.rejects(() => l.commander(false), (e) => e.status === 409)
  await a
})

test('route /lampe/temperature : écritures et origine exigées, corps validé', async () => {
  const { importer, journal } = faux()
  const lampe = creerLampe({ env, importer })
  const sans = lampeRoute({ lampe, ecritures: false })
  const avec = lampeRoute({ lampe, ecritures: true })
  assert.equal((await appel(sans, { method: 'POST', url: '/lampe/temperature', body: { kelvin: 4000 } })).code, 403)
  assert.equal(journal.ecritures.length, 0)
  assert.equal((await appel(avec, { method: 'POST', url: '/lampe/temperature', origin: null, body: { kelvin: 4000 } })).code, 403)
  const ok = await appel(avec, { method: 'POST', url: '/lampe/temperature', body: { kelvin: 4000 } })
  assert.equal(ok.code, 200); assert.equal(ok.corps.temperature.kelvin, 4000)
  assert.equal((await appel(avec, { method: 'POST', url: '/lampe/temperature', body: { kelvin: 99999 } })).code, 400)
  assert.equal((await appel(avec, { method: 'POST', url: '/lampe/temperature', body: {} })).code, 400)
})

test('intensité : une écriture, état estimé = dernier réglage, bornes, route', async () => {
  const { importer, journal } = faux()
  const l = creerLampe({ env, importer })
  assert.deepEqual((await l.etat()).intensite, { min: 1, max: 100, pct: 27 })        // lu au cloud
  const r = await l.intensite(80, { ecritures: true })
  assert.deepEqual(journal.ecritures.at(-1), { id: 'i1', items: { Brightness: 80 } })
  assert.equal(r.intensite.pct, 80)                                                   // estimé : le dernier réglage
  assert.equal((await l.etat()).cloud.luminosite_pct, 27)                             // le cloud n'a pas bougé
  for (const mauvais of [0, 101, 55.5, '50', null]) await assert.rejects(() => l.intensite(mauvais), (e) => e.status === 400)
  assert.equal(journal.ecritures.length, 1)                                           // rien d'invalide n'est parti

  const sans = lampeRoute({ lampe: l, ecritures: false })
  const avec = lampeRoute({ lampe: l, ecritures: true })
  assert.equal((await appel(sans, { method: 'POST', url: '/lampe/intensite', body: { pct: 40 } })).code, 403)
  assert.equal((await appel(avec, { method: 'POST', url: '/lampe/intensite', origin: null, body: { pct: 40 } })).code, 403)
  const ok = await appel(avec, { method: 'POST', url: '/lampe/intensite', body: { pct: 40 } })
  assert.equal(ok.code, 200); assert.equal(ok.corps.intensite.pct, 40)
  assert.equal((await appel(avec, { method: 'POST', url: '/lampe/intensite', body: {} })).code, 400)
})

test('intensité : ampoule sans réglage d’intensité', async () => {
  sansIntensite = true
  try {
    const { importer } = faux()
    const l = creerLampe({ env, importer })
    assert.equal((await l.etat()).intensite, null)
    await assert.rejects(() => l.intensite(50), (e) => e.status === 422)
  } finally { sansIntensite = false }
})
