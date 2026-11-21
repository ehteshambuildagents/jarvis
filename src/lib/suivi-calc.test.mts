import test from 'node:test'
import assert from 'node:assert/strict'
import {
  chiffres, relances, tachesTriees, joursEntre, jourISO, lireMontant, lireChantiers, lireFacturesCsv, lireTaches, salutation, nettoyer, euros,
  type Chantier,
} from './suivi-calc.ts'

const c = (id: string, statut: Chantier['statut'], montant: number, date: string, extra: Partial<Chantier> = {}): Chantier =>
  ({ id, client: 'C' + id, objet: 'O' + id, statut, montant, date, ...extra })

test('chiffres : CA du mois et de l\'année = factures seulement ; carnet ; devis en attente', () => {
  const rows = [
    c('1', 'facture', 1000, '2026-11-03'),
    c('2', 'facture', 2500, '2026-10-20'),
    c('3', 'facture', 700, '2025-11-05'),   // année précédente
    c('4', 'en_cours', 4000, '2026-11-01'),
    c('5', 'accepte', 1500, '2026-11-02'),
    c('6', 'termine', 500, '2026-11-09'),
    c('7', 'envoye', 3000, '2026-11-10'),
    c('8', 'envoye', 800, '2026-11-12'),
    c('9', 'perdu', 9999, '2026-11-01'),    // ignoré
    c('10', 'devis', 123, '2026-11-01'),    // pas encore envoyé : ignoré
  ]
  const r = chiffres(rows, '2026-11-21')
  assert.equal(r.caMois, 1000)
  assert.equal(r.caAnnee, 3500)
  assert.equal(r.carnet, 6000)
  assert.deepEqual(r.devisEnAttente, { nombre: 2, montant: 3800 })
})

test('chiffres : aucune donnée', () => {
  assert.deepEqual(chiffres([], '2026-01-01'), { caMois: 0, caAnnee: 0, carnet: 0, devisEnAttente: { nombre: 0, montant: 0 } })
})

test('joursEntre : mois, années bissextiles, sens', () => {
  assert.equal(joursEntre('2026-11-14', '2026-11-21'), 7)
  assert.equal(joursEntre('2026-02-27', '2026-03-02'), 3)
  assert.equal(joursEntre('2028-02-28', '2028-03-01'), 2)  // 2028 est bissextile
  assert.equal(joursEntre('2026-11-21', '2026-11-14'), -7)
})

test('jourISO : jour local', () => {
  assert.equal(jourISO(new Date(2026, 10, 21, 23, 59)), '2026-11-21')
  assert.equal(jourISO(new Date(2026, 0, 3, 0, 1)), '2026-01-03')
})

test('relances : devis envoyés sans nouvelles depuis 7 jours, le plus ancien d\'abord', () => {
  const rows = [
    c('a', 'envoye', 100, '2026-11-14'),                       // 7 jours : à relancer
    c('b', 'envoye', 100, '2026-11-01'),                       // 20 jours
    c('c', 'envoye', 100, '2026-11-18'),                       // 3 jours : trop tôt
    c('d', 'envoye', 100, '2026-11-01', { relanceLe: '2026-11-19' }), // relancé il y a 2 jours : l'horloge repart
    c('e', 'accepte', 100, '2026-10-01'),                      // pas un devis en attente
  ]
  const r = relances(rows, '2026-11-21')
  assert.deepEqual(r.map((x) => x.chantier.id), ['b', 'a'])
  assert.deepEqual(r.map((x) => x.joursSansNouvelles), [20, 7])
  assert.deepEqual(relances(rows, '2026-11-21', 30), [])
})

test('relances : une relance antérieure à l\'envoi est ignorée', () => {
  const r = relances([c('x', 'envoye', 1, '2026-11-10', { relanceLe: '2026-11-01' })], '2026-11-21')
  assert.equal(r[0].joursSansNouvelles, 11)
})

test('tâches : en retard d\'abord, faites en dernier, puis échéance et ancienneté', () => {
  const t = (id: string, fait: boolean, echeance: string | undefined, creeLe: string) => ({ id, texte: id, fait, echeance, creeLe })
  const out = tachesTriees([
    t('sans-echeance-ancienne', false, undefined, '2026-11-01'),
    t('faite', true, '2026-11-01', '2026-10-01'),
    t('demain', false, '2026-11-22', '2026-11-05'),
    t('en-retard', false, '2026-11-15', '2026-11-10'),
    t('sans-echeance-recente', false, undefined, '2026-11-20'),
  ], '2026-11-21')
  assert.deepEqual(out.map((x) => x.id), ['en-retard', 'demain', 'sans-echeance-ancienne', 'sans-echeance-recente', 'faite'])
  assert.equal(out[0].enRetard, true)
  assert.equal(out.find((x) => x.id === 'faite')!.enRetard, false)  // une tâche faite n'est jamais en retard
})

test('lireMontant : formats saisis à la main', () => {
  assert.equal(lireMontant('12 500'), 12500)
  assert.equal(lireMontant('12500,50 €'), 12501)
  assert.equal(lireMontant('1 200'), 1200)
  assert.equal(lireMontant('abc'), 0)
  assert.equal(lireMontant('-5'), 0)
  assert.equal(lireMontant('99999999999'), 10_000_000)
  assert.equal(lireMontant(undefined), 0)
})

test('lireChantiers / lireTaches : une donnée abîmée ne casse rien', () => {
  assert.deepEqual(lireChantiers('n\'importe quoi'), [])
  assert.deepEqual(lireChantiers(null), [])
  const ok = lireChantiers([
    { id: '1', client: ' Martin\n', objet: 'Volets', statut: 'envoye', montant: '1 200', date: '2026-11-10', relanceLe: '2026-11-17' },
    { id: '2', statut: 'inconnu', date: '2026-11-10' },
    { id: '3', statut: 'facture', date: 'hier' },
    null,
    { client: 'sans id', statut: 'devis', date: '2026-11-10' },
  ])
  assert.equal(ok.length, 1)
  assert.deepEqual(ok[0], { id: '1', client: 'Martin', objet: 'Volets', statut: 'envoye', montant: 1200, date: '2026-11-10', relanceLe: '2026-11-17' })
  const t = lireTaches([{ id: 'a', texte: ' Appeler M. Durand ', fait: 1, creeLe: '2026-11-01', echeance: '2026-11-25' }, { id: 'b', texte: '   ', creeLe: 'x' }, 5])
  assert.equal(t.length, 1); assert.equal(t[0].fait, false); assert.equal(t[0].texte, 'Appeler M. Durand')
})

test('salutation, nettoyage, euros', () => {
  assert.equal(salutation(3), 'Bonne nuit'); assert.equal(salutation(9), 'Bonjour'); assert.equal(salutation(17), 'Bonjour'); assert.equal(salutation(19), 'Bonsoir')
  assert.equal(nettoyer('a\n\n b\u0000', 3), 'a b')
  assert.match(euros(12450), /12.450.€/)
})

test('lireFacturesCsv : guillemets, HT et date du fichier, id stable, lignes refusées listées', () => {
  const csv = [
    'Client;Type;Ref;Montant;Fichier;MontantHT;Date',
    '01 - Mr BOUCHER;FACTURE;FA20260607001;28082.32;Facture finale.pdf;25529.38;2026-06-09',
    '"44 - Mr GALARD - ""La Galinette""";ACOMPTE;FAC20261014044;7106.01;Acompte 2026.pdf;6460.01;2026-10-14',
    '9 - X;AVOIR;FA20260101001;10;a.pdf;;',
    '9 - X;FACTURE;FA20261301001;10;mois 13.pdf;;',
    '9 - X;FACTURE;FA20260607001;10;doublon.pdf;;',
    '9 - Y;FACTURE;FA20260102001;abc;m.pdf;;',
    '8 - Z;FACTURE;FA20260301008;330;sans ht.pdf;;',
  ].join('\r\n')
  const r = lireFacturesCsv(csv)
  assert.deepEqual(r.chantiers.map((c) => [c.id, c.client, c.objet, c.statut, c.montant, c.date]), [
    ['csv:FA20260607001', 'Mr BOUCHER', 'Facture finale', 'facture', 25529, '2026-06-09'],
    ['csv:FAC20261014044', 'Mr GALARD - "La Galinette"', 'Acompte · Acompte 2026', 'facture', 6460, '2026-10-14'],
    ['csv:FA20260301008', 'Z', 'sans ht', 'facture', 330, '2026-03-01'],
  ])
  assert.deepEqual(r.ignorees.map((x) => x.ligne), [4, 5, 6, 7])
  assert.equal(r.sansHt, 1)                                  // le TTC est repris tel quel, et compté
  assert.equal(lireFacturesCsv(csv, 'aucun').chantiers.length, 2)
  assert.equal(lireChantiers(r.chantiers).length, 3)         // ce qu'on stocke survit au chargeur
})

test('lireFacturesCsv : un acompte ne compte que tant que le client n\'a pas de facture finale', () => {
  const csv = [
    'Client;Type;Ref;Montant;Fichier;MontantHT;Date',
    '5 - Dupont;ACOMPTE;FAC20260301005;110;acompte.pdf;100;2026-03-01',    // finale plus tard : couvert
    '5 - Dupont;FACTURE;FA20260401005;550;finale.pdf;500;2026-04-01',
    '6 - Martin;ACOMPTE;FAC20260501006;220;acompte.pdf;200;2026-05-01',    // pas de finale : compte
    '7 - Durand;FACTURE;FA20260201007;330;ancienne.pdf;300;2026-02-01',
    '7 - Durand;ACOMPTE;FAC20260601007;110;nouveau chantier.pdf;100;2026-06-01', // finale AVANT : compte
  ].join('\n')
  const r = lireFacturesCsv(csv)
  assert.deepEqual(r.chantiers.map((c) => c.id), ['csv:FA20260401005', 'csv:FAC20260501006', 'csv:FA20260201007', 'csv:FAC20260601007'])
  assert.match(r.ignorees[0].raison, /couvert par la facture finale de Dupont/)
  assert.equal(lireFacturesCsv(csv, 'tous').chantiers.length, 5)
  assert.equal(chiffres(r.chantiers, '2026-11-21').caAnnee, 500 + 200 + 300 + 100)
})
