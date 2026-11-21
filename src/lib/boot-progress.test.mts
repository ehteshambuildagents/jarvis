import test from 'node:test'
import assert from 'node:assert/strict'
import { avancement, DUREE_MS } from './boot-progress.ts'

test('avancement : part de 0, ne recule jamais, atteint 97 % à la fin de l\'attente', () => {
  assert.equal(avancement(0), 0)
  let prec = -1
  for (let ms = 0; ms <= 20_000; ms += 50) {
    const p = avancement(ms)
    assert.ok(p >= prec, `recul à ${ms} ms`)
    prec = p
  }
  assert.ok(Math.abs(avancement(DUREE_MS) - 0.97) < 1e-9)
})

test('avancement : ne dépasse jamais 99 % (le 100 % est réservé à l\'image « prêt »)', () => {
  for (const ms of [0, 4600, DUREE_MS, 15_000, 60_000, 10_000_000]) assert.ok(avancement(ms) <= 0.99, `${ms} ms`)
  assert.ok(Math.floor(avancement(10_000_000) * 100) <= 99)
  assert.ok(avancement(10_000_000, true) <= 1 && avancement(10_000_000, true) >= 0.99)
})

test('avancement : après l\'attente, la barre continue de monter doucement (pas figée)', () => {
  assert.ok(avancement(DUREE_MS + 3000) > avancement(DUREE_MS))
  assert.ok(avancement(DUREE_MS + 3000) - avancement(DUREE_MS) < 0.02)
})

test('avancement : un saut amène directement à 99 %, sans reculer si on était plus loin', () => {
  assert.ok(avancement(1000, true) >= 0.99)
  assert.ok(avancement(DUREE_MS + 5000, true) >= avancement(DUREE_MS + 5000))
})

test('avancement : valeurs négatives ou absurdes ramenées dans [0, 1]', () => {
  assert.equal(avancement(-500), 0)
  assert.ok(avancement(Number.MAX_SAFE_INTEGER) < 1)
})
