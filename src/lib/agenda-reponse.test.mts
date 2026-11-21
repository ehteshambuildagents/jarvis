import test from 'node:test'
import assert from 'node:assert/strict'
import { reponseApres, dayKey, MAX_CHARS } from './agenda-reponse.ts'

test("reponseApres : récupère les lignes de Jarvis qui suivent la question", () => {
  const turns = [
    { role: 'user', text: 'bonjour' },
    { role: 'jarvis', text: 'Bonjour.' },
    { role: 'user', text: "agenda ?" },
    { role: 'jarvis', text: 'Vous avez un rendez-vous à 10 heures.' },
    { role: 'jarvis', text: 'Puis un autre à 15 heures.' },
    { role: 'user', text: 'merci' },
    { role: 'jarvis', text: 'De rien.' },
  ] as const
  assert.equal(reponseApres([...turns], 2), 'Vous avez un rendez-vous à 10 heures. Puis un autre à 15 heures.')
})

test("reponseApres : vide si la ligne de base n'est pas une question de l'utilisateur", () => {
  assert.equal(reponseApres([{ role: 'jarvis', text: 'x' }], 0), '')
  assert.equal(reponseApres([], 0), '')
  assert.equal(reponseApres([{ role: 'user', text: 'q' }], 5), '')
})

test("reponseApres : vide tant que Jarvis n'a rien répondu", () => {
  assert.equal(reponseApres([{ role: 'user', text: 'agenda ?' }], 0), '')
})

test("reponseApres : normalise les espaces et borne la longueur", () => {
  const long = 'a '.repeat(2000)
  const out = reponseApres([{ role: 'user', text: 'q' }, { role: 'jarvis', text: `  un\n\n  deux  ` }], 0)
  assert.equal(out, 'un deux')
  const big = reponseApres([{ role: 'user', text: 'q' }, { role: 'jarvis', text: long }], 0)
  assert.ok(big.length <= MAX_CHARS)
})

test("dayKey : jour local au format AAAA-MM-JJ", () => {
  assert.equal(dayKey(new Date(2026, 10, 21, 13, 5).getTime()), '2026-11-21')
  assert.equal(dayKey(new Date(2026, 0, 3, 23, 59).getTime()), '2026-01-03')
})
