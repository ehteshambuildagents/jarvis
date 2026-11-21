import test from 'node:test'
import assert from 'node:assert/strict'
import { groupSeances, SESSION_GAP_MS } from './seances.ts'

const e = (id: string, t: number, role: 'user' | 'jarvis' = 'user') => ({ id, t, role, text: id })

test('groupSeances : liste vide', () => {
  assert.deepEqual(groupSeances([]), [])
})

test('groupSeances : une pause de plus de 30 minutes ouvre une nouvelle séance', () => {
  const t0 = 1_000_000
  const out = groupSeances([e('a', t0), e('b', t0 + 60_000), e('c', t0 + 60_000 + SESSION_GAP_MS + 1)])
  assert.equal(out.length, 2)
  assert.deepEqual(out[0].entries.map((x) => x.id), ['a', 'b'])
  assert.deepEqual(out[1].entries.map((x) => x.id), ['c'])
  assert.equal(out[0].start, t0)
  assert.equal(out[0].end, t0 + 60_000)
})

test('groupSeances : un écart exactement égal au seuil reste dans la même séance', () => {
  const out = groupSeances([e('a', 0), e('b', SESSION_GAP_MS)])
  assert.equal(out.length, 1)
})
