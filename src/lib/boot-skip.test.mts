import test from 'node:test'
import assert from 'node:assert/strict'
import { skipBoot, waitBoot } from './boot-skip.ts'

test('waitBoot attend le délai prévu quand personne ne passe', async () => {
  const t0 = Date.now()
  await waitBoot(60)
  assert.ok(Date.now() - t0 >= 50)
})

test('skipBoot coupe l\'attente tout de suite, une seule fois', async () => {
  const t0 = Date.now()
  const p = waitBoot(5000)
  assert.equal(skipBoot(), true)
  await p
  assert.ok(Date.now() - t0 < 1000)
  assert.equal(skipBoot(), false)           // plus rien à couper
})

test('skipBoot sans attente en cours ne fait rien, et une attente suivante reste intacte', async () => {
  assert.equal(skipBoot(), false)
  const t0 = Date.now()
  await waitBoot(60)
  assert.ok(Date.now() - t0 >= 50)
})
