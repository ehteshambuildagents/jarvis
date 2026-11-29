import test from 'node:test'
import assert from 'node:assert/strict'
import { grouperParJour, libelleJour, type RdvAVenir } from './agenda-jours.ts'

const r = (date: string, start: string | null, title: string): RdvAVenir => ({ date, start, end: null, allDay: start === null, title, location: null })

test('libelleJour : « Demain » pour le lendemain, y compris fin de mois et d\'année', () => {
  assert.equal(libelleJour('2026-11-22', '2026-11-21'), 'Demain')
  assert.equal(libelleJour('2026-12-01', '2026-11-30'), 'Demain')
  assert.equal(libelleJour('2027-01-01', '2026-12-31'), 'Demain')
  assert.match(libelleJour('2026-11-26', '2026-11-21'), /jeu\.?\s+26\s+nov/i)
})

test('grouperParJour : regroupe par jour, trie, écarte aujourd\'hui, le passé et au-delà de 7 jours', () => {
  const out = grouperParJour([
    r('2026-11-23', '09:00', 'lundi'),
    r('2026-11-22', '14:00', 'demain pm'),
    r('2026-11-22', '08:30', 'demain am'),
    r('2026-11-21', '10:00', 'aujourd\'hui'),
    r('2026-11-20', '10:00', 'hier'),
    r('2026-11-29', '10:00', 'trop loin'),
    r('2026-11-28', null, 'dernier jour'),
    r('pas une date', '10:00', 'illisible'),
  ], '2026-11-21')
  assert.deepEqual(out.groupes.map((g) => [g.libelle === 'Demain' ? 'Demain' : g.date, g.items.map((x) => x.title)]), [
    ['Demain', ['demain am', 'demain pm']],
    ['2026-11-23', ['lundi']],
    ['2026-11-28', ['dernier jour']],
  ])
  assert.equal(out.total, 4); assert.equal(out.reste, 0)
})

test('grouperParJour : limite d\'affichage et reste annoncé', () => {
  const beaucoup = Array.from({ length: 12 }, (_, i) => r('2026-11-25', `${String(8 + (i % 10)).padStart(2, '0')}:00`, `rdv ${i}`))
  const out = grouperParJour(beaucoup, '2026-11-21', 5)
  assert.equal(out.groupes.reduce((n, g) => n + g.items.length, 0), 5)
  assert.equal(out.reste, 7); assert.equal(out.total, 12)
  assert.deepEqual(grouperParJour([], '2026-11-21'), { groupes: [], reste: 0, total: 0 })
})
