import test from 'node:test'
import assert from 'node:assert/strict'
import { parseAnswer } from './confirm.ts'

test('clear yes', () => {
  for (const t of ['oui', 'Oui.', 'ouais vas-y', 'yes', "d'accord", 'Confirme !', 'ok']) {
    assert.equal(parseAnswer(t).ok, true, t)
  }
})
test('clear no', () => {
  for (const t of ['non', 'Non merci', 'annule', 'stop', 'laisse tomber', 'no']) {
    const a = parseAnswer(t)
    assert.equal(a.ok, false, t)
    assert.equal(a.understood, true, t)
  }
})
test('a no beats a yes', () => {
  assert.equal(parseAnswer('oui non attends').ok, false)
  assert.equal(parseAnswer('ok mais non').ok, false)
})
test('unclear is a refusal, not understood', () => {
  for (const t of ['', 'euh', 'quelle heure est-il', 'peut-etre']) {
    const a = parseAnswer(t)
    assert.equal(a.ok, false, t)
    assert.equal(a.understood, false, t)
  }
})
test('always only with a yes', () => {
  assert.deepEqual(parseAnswer('oui toujours'), { ok: true, always: true, understood: true })
  assert.equal(parseAnswer('non toujours').always, false)
  assert.equal(parseAnswer('oui').always, false)
})
