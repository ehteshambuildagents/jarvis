import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  levelOf, verdict, isRemembered, remember, forget, rememberedList, describe, tokens,
} from './niveaux.mjs'

const env = {}
const store = () => ({ path: join(mkdtempSync(join(tmpdir(), 'niv-')), 'n.json'), env })

test('reads and ordinary tools are N1', () => {
  assert.equal(levelOf('Read', env), 'N1')
  assert.equal(levelOf('mcp__exa__web_search', env), 'N1')
  assert.equal(levelOf('mcp__jarvis_chrome__chrome_navigate', env), 'N1')
  assert.equal(levelOf('mcp__x__local_search', env), 'N1')
  assert.equal(levelOf('mcp__google__calendar_list_events', env), 'N1')
})

test('critical verbs are N3, matched as whole tokens', () => {
  assert.equal(levelOf('mcp__twilio__make_outbound_call', env), 'N3')
  assert.equal(levelOf('mcp__gmail__send_message', env), 'N3')
  assert.equal(levelOf('mcp__cal__delete_event', env), 'N3')
  assert.equal(levelOf('mcp__x__sendEmail', env), 'N3')
  assert.equal(levelOf('mcp__jarvis_n3__anything', env), 'N3')
  assert.equal(levelOf('mcp__claude_ai_Google_Drive__trash_file', env), 'N3')
  assert.equal(levelOf('mcp__claude_ai_Google_Drive__share_file', env), 'N3')
  assert.equal(levelOf('mcp__claude_ai_Gmail__forward', env), 'N3')
  assert.equal(levelOf('mcp__claude_ai_Google_Drive__search_files', env), 'N1')
  assert.equal(levelOf('mcp__claude_ai_Google_Drive__read_file_content', env), 'N1')
})

test('asking a second model is exempt', () => {
  assert.equal(levelOf('mcp__openrouter__send-message', env), 'N1')
})

test('N2 servers and env patterns', () => {
  assert.equal(levelOf('mcp__jarvis_home__lights_on', env), 'N2')
  assert.equal(levelOf('mcp__jarvis_obs__start_scene', env), 'N2')
  assert.equal(levelOf('mcp__jarvis_mac__mac_open_app', env), 'N2')
  assert.equal(levelOf('mcp__jarvis_mac__mac_set_volume', env), 'N2')
  assert.equal(levelOf('mcp__jarvis_mac__mac_keystroke', env), 'N2')
  assert.equal(levelOf('mcp__jarvis_mac__mac_get_volume', env), 'N1')
  assert.equal(levelOf('mcp__jarvis_mac__mac_frontmost_app', env), 'N1')
  assert.equal(levelOf('mcp__jarvis_mac__mac_list_running_apps', env), 'N1')
  assert.equal(levelOf('Write', { JARVIS_N2: 'Write,Edit' }), 'N2')
  assert.equal(levelOf('mcp__a__b', { JARVIS_N2: 'mcp__a__*' }), 'N2')
  assert.equal(levelOf('mcp__a__b', { JARVIS_N3: 'mcp__a__*' }), 'N3')
})

test('JARVIS_N2_SERVERS asks before changes and never before reads', () => {
  const e = { JARVIS_N2_SERVERS: 'shopify,notion,slack' }
  assert.equal(levelOf('mcp__claude_ai_Shopify__update-product', e), 'N2')
  assert.equal(levelOf('mcp__claude_ai_Shopify__graphql_mutation', e), 'N2')
  assert.equal(levelOf('mcp__claude_ai_Shopify__get-order', e), 'N1')
  assert.equal(levelOf('mcp__claude_ai_Shopify__graphql_query', e), 'N1')
  assert.equal(levelOf('mcp__claude_ai_Notion__notion-create-pages', e), 'N2')
  assert.equal(levelOf('mcp__claude_ai_Notion__notion-search', e), 'N1')
  assert.equal(levelOf('mcp__claude_ai_Slack__slack_send_message', e), 'N3')
  assert.equal(levelOf('mcp__claude_ai_Slack__slack_create_canvas', e), 'N2')
  assert.equal(levelOf('mcp__claude_ai_Figma__get_design_context', e), 'N1')
  assert.equal(levelOf('mcp__claude_ai_Figma__use_figma', e), 'N1')
})

test('N3 beats an N2 pattern', () => {
  assert.equal(levelOf('mcp__jarvis_home__delete_scene', env), 'N3')
})

test('N3 is never remembered, even if the reply says always', () => {
  const s = store()
  assert.equal(remember('mcp__gmail__send_message', s), false)
  assert.equal(isRemembered('mcp__gmail__send_message', s), false)
  assert.deepEqual(verdict('N3', { ok: true, always: true }), { allow: true, remember: false })
})

test('N2 can be remembered and revoked', () => {
  const s = store()
  const t = 'mcp__jarvis_home__lights_on'
  assert.equal(isRemembered(t, s), false)
  assert.equal(remember(t, s), true)
  assert.equal(isRemembered(t, s), true)
  assert.deepEqual(rememberedList(s), [t])
  forget(t, s)
  assert.equal(isRemembered(t, s), false)
})

test('N1 cannot be remembered', () => {
  assert.equal(remember('Read', store()), false)
})

test('verdict refuses anything that is not an explicit yes', () => {
  for (const reply of [null, undefined, {}, { ok: false }, { ok: 'true' }, { ok: 1 }]) {
    assert.equal(verdict('N3', reply).allow, false)
    assert.equal(verdict('N2', reply).allow, false)
  }
  assert.deepEqual(verdict('N2', { ok: true, always: true }), { allow: true, remember: true })
  assert.deepEqual(verdict('N2', { ok: true }), { allow: true, remember: false })
})

test('description never contains arguments', () => {
  assert.equal(describe('mcp__twilio__make_outbound_call'), 'make outbound call')
  assert.deepEqual(tokens('sendEmail'), ['send', 'email'])
})
