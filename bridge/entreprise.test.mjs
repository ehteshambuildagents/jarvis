import test from 'node:test'
import assert from 'node:assert/strict'
import { creerEntreprise, entrepriseRoute, evaluer, sirenDe } from './entreprise.mjs'

/** Faux registres : aucun réseau. Entreprises et personnes inventées. */
function faux({ etat = 'A', familles = [], bodaccEnPanne = false, statut = 200, vide = false } = {}) {
  const urls = []
  const fiche = {
    siren: '111222333', nom_complet: 'ATELIER FICTIF', etat_administratif: etat, activite_principale: '43.32A', date_creation: '2015-03-02',
    siege: { adresse: '1 RUE INVENTEE 83230 VILLE', code_postal: '83230', libelle_commune: 'VILLE' },
    dirigeants: [{ type_dirigeant: 'personne physique', nom: 'EXEMPLE', prenoms: 'Camille', qualite: 'Gérant', annee_de_naissance: '1970', date_de_naissance: '1970-01', nationalite: 'Française' }],
  }
  const annonces = familles.map((f, i) => ({ familleavis: f, familleavis_lib: f, dateparution: `2026-0${i + 1}-15`, typeavis_lib: 'Avis initial', jugement: JSON.stringify({ nature: `nature ${f}` }), url_complete: i ? 'https://ailleurs.example/x' : 'https://www.bodacc.fr/annonce/1' }))
  const fetchImpl = async (url) => {
    urls.push(url)
    const u = new URL(url)
    const repondre = (code, corps) => ({ status: code, ok: code < 300, text: async () => JSON.stringify(corps) })
    if (u.host === 'recherche-entreprises.api.gouv.fr') return repondre(statut, { results: vide ? [] : [fiche], total_results: vide ? 0 : 1 })
    if (u.host === 'bodacc-datadila.opendatasoft.com') {
      if (bodaccEnPanne) throw new Error('panne')
      const where = u.searchParams.get('where')
      const liste = where.includes('familleavis in') ? annonces.filter((a) => where.includes(`"${a.familleavis}"`)) : annonces
      return repondre(200, { results: liste, total_count: liste.length })
    }
    throw new Error('hôte inattendu ' + u.host)
  }
  return { fetchImpl, urls }
}

test('SIREN, SIRET et noms', () => {
  assert.equal(sirenDe('111 222 333'), '111222333')
  assert.equal(sirenDe('111.222.333 00012'), '111222333')
  assert.equal(sirenDe('Atelier 2000'), null)
  assert.equal(sirenDe('12345'), null)
})

test('niveaux : rouge, orange, ok, inconnu', () => {
  const a = (...f) => f.map((famille) => ({ famille }))
  assert.equal(evaluer({ fermee: false, alertes: a('collective') }).niveau, 'rouge')
  assert.equal(evaluer({ fermee: false, alertes: a('radiation') }).niveau, 'rouge')
  assert.match(evaluer({ fermee: false, alertes: a('radiation') }).raisons[0], /en activité : à vérifier/)
  assert.deepEqual(evaluer({ fermee: true, alertes: a('radiation') }).raisons, ['entreprise fermée au registre', 'radiation publiée'])
  assert.equal(evaluer({ fermee: false, alertes: a('retablissement_professionnel') }).niveau, 'rouge')
  assert.equal(evaluer({ fermee: true, alertes: [] }).niveau, 'rouge')
  assert.equal(evaluer({ fermee: true, alertes: null }).niveau, 'rouge')
  assert.equal(evaluer({ fermee: false, alertes: a('conciliation') }).niveau, 'orange')
  assert.equal(evaluer({ fermee: false, alertes: a('conciliation', 'collective') }).niveau, 'rouge')
  assert.equal(evaluer({ fermee: false, alertes: [] }).niveau, 'ok')
  assert.equal(evaluer({ fermee: false, alertes: null }).niveau, 'inconnu')
})

test('fiche : identité et dirigeants sans date de naissance ni nationalité', async () => {
  const { fetchImpl } = faux()
  const f = await creerEntreprise({ fetchImpl }).fiche('111222333')
  assert.equal(f.niveau, 'ok')
  assert.deepEqual(f.dirigeants, [{ nom: 'Camille EXEMPLE', role: 'Gérant' }])
  assert.doesNotMatch(JSON.stringify(f), /1970|Française|naissance/)
})

test('alertes : procédure collective en rouge, lien hors BODACC écarté', async () => {
  const { fetchImpl } = faux({ familles: ['collective', 'conciliation'] })
  const f = await creerEntreprise({ fetchImpl }).fiche('111222333')
  assert.equal(f.niveau, 'rouge')
  assert.equal(f.alertes.length, 2)
  assert.equal(f.alertes[0].url, 'https://www.bodacc.fr/annonce/1')
  assert.equal(f.alertes[1].url, null)
  assert.match(f.alertes[0].detail, /nature collective/)
})

test('BODACC en panne : jamais « ok », et la réponse n’est pas mise en cache', async () => {
  const { fetchImpl, urls } = faux({ bodaccEnPanne: true })
  const e = creerEntreprise({ fetchImpl })
  assert.equal((await e.fiche('111222333')).niveau, 'inconnu')
  const n = urls.length
  await e.fiche('111222333')
  assert.ok(urls.length > n)
})

test('cache de 5 minutes, puis nouvelle lecture', async () => {
  const { fetchImpl, urls } = faux()
  let t = 0
  const e = creerEntreprise({ fetchImpl, maintenant: () => t })
  await e.fiche('111222333')
  const n = urls.length
  t = 4 * 60_000
  await e.fiche('111222333')
  assert.equal(urls.length, n)
  t = 6 * 60_000
  await e.fiche('111222333')
  assert.ok(urls.length > n)
})

test('erreurs : saisie, SIREN, introuvable, limite du registre', async () => {
  const e = creerEntreprise({ fetchImpl: faux().fetchImpl })
  await assert.rejects(() => e.rechercher('a'), (x) => x.status === 400)
  await assert.rejects(() => e.rechercher('x'.repeat(101)), (x) => x.status === 400)
  await assert.rejects(() => e.fiche('111222333" or 1=1'), (x) => x.status === 400)
  await assert.rejects(() => creerEntreprise({ fetchImpl: faux({ vide: true }).fetchImpl }).fiche('111222333'), (x) => x.status === 404)
  await assert.rejects(() => creerEntreprise({ fetchImpl: faux({ statut: 429 }).fetchImpl }).rechercher('atelier'), (x) => x.status === 429)
})

test('la saisie reste dans la chaîne de requête, sur les deux hôtes fixes', async () => {
  const { fetchImpl, urls } = faux()
  await creerEntreprise({ fetchImpl }).rechercher('a&per_page=999#@evil.example/')
  const u = new URL(urls[0])
  assert.equal(u.host, 'recherche-entreprises.api.gouv.fr')
  assert.equal(u.searchParams.get('q'), 'a&per_page=999#@evil.example/')
  assert.equal(u.searchParams.get('per_page'), '8')
})

test('route : origine exigée, autres chemins ignorés', async () => {
  const route = entrepriseRoute({ entreprise: creerEntreprise({ fetchImpl: faux().fetchImpl }) })
  const appel = (url, origin = 'http://localhost:5173', method = 'GET') =>
    new Promise((resolve) => {
      const res = { writeHead(code) { this.code = code }, end(t) { resolve({ code: this.code, corps: JSON.parse(t) }) } }
      route({ method, url, headers: origin ? { origin } : {} }, res, {}).then((pris) => pris === false && resolve({ pris: false }))
    })
  assert.equal((await appel('/autre')).pris, false)
  assert.equal((await appel('/entreprise/fiche?siren=111222333', undefined, 'POST')).pris, false)
  assert.equal((await appel('/entreprise/recherche?q=atelier', null)).code, 403)
  const r = await appel('/entreprise/recherche?q=atelier')
  assert.equal(r.code, 200)
  assert.equal(r.corps.resultats[0].siren, '111222333')
  assert.equal((await appel('/entreprise/fiche?siren=abc')).code, 400)
})
