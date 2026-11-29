import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, dirname } from 'node:path'

/**
 * Permission levels for tool calls, ported from jarvis-assistant-vocal.
 *
 *   N1  safe — no confirmation. Whatever decideTool() already allows.
 *   N2  sensitive but reversible — spoken confirmation; the user may say
 *       "toujours" to remember the tool. Remembered tools can be revoked.
 *   N3  critical, external or hard to undo (mail, calls, payments, deletions,
 *       shutdowns) — spoken confirmation EVERY time. Never remembered, and
 *       JARVIS_ALLOW_WRITES=1 never skips it.
 *
 * This file is pure policy. It does not talk to the browser; server.mjs asks
 * the question and calls back in here for the verdict and the memory.
 */

/** Words that make a tool N3. Matched against whole tokens of the tool name,
 *  so `local_search` is not `call` and `calendar` is not `call` either. */
const N3_TOKENS = new Set([
  'send', 'call', 'outbound', 'pay', 'payment', 'charge', 'buy', 'purchase',
  'delete', 'remove', 'erase', 'wipe', 'publish', 'deploy', 'shutdown',
  'reboot', 'poweroff', 'trash', 'share', 'forward', 'reply', 'respond',
])

/** Servers whose every tool is N3. Tools that need a hard gate live here. */
const N3_SERVERS = new Set(['jarvis_n3'])

/** Servers whose every effectful tool is N2 (home, OBS, calendar writes...). */
const N2_SERVERS = new Set(['jarvis_home', 'jarvis_obs', 'jarvis_agenda', 'jarvis_mac'])

const READ_TOKENS = new Set([
  'get', 'list', 'frontmost', 'status', 'read', 'search', 'fetch', 'query',
  'find', 'describe', 'view', 'whoami',
])

/** "claude.ai Shopify", "claude_ai_Shopify" and "shopify" all compare equal. */
const norm = (name) => name.toLowerCase().replace(/[^a-z0-9]/g, '')

/** Same exemptions as the verb veto in server.mjs: asking a second model a
 *  question sends text, not mail. Full `server__tool` keys. */
const EXEMPT = new Set(['openrouter__send-message', 'openrouter__send-feedback'])

const mcpServerOf = (name) => (name.startsWith('mcp__') ? name.split('__')[1] : null)
const mcpToolOf = (name) => name.split('__').slice(2).join('__')

export function tokens(tool) {
  return tool
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

/** Extra patterns from the environment: comma separated, trailing * allowed. */
function patterns(value) {
  return (value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
}

function matches(list, name) {
  return list.some((p) =>
    p.endsWith('*') ? name.startsWith(p.slice(0, -1)) : name === p,
  )
}

export function levelOf(name, env = process.env) {
  const server = mcpServerOf(name)
  if (server) {
    const tool = mcpToolOf(name)
    if (EXEMPT.has(`${server}__${tool}`)) return 'N1'
    if (N3_SERVERS.has(server)) return 'N3'
    if (matches(patterns(env.JARVIS_N3), name)) return 'N3'
    if (tokens(tool).some((t) => N3_TOKENS.has(t))) return 'N3'
    const n2Named = patterns(env.JARVIS_N2_SERVERS).map(norm)
    if (N2_SERVERS.has(server) || n2Named.some((n) => norm(server).includes(n))) {
      // Reading never needs a spoken yes, even on a server that acts.
      return tokens(tool).some((t) => READ_TOKENS.has(t)) ? 'N1' : 'N2'
    }
    if (matches(patterns(env.JARVIS_N2), name)) return 'N2'
    return 'N1'
  }
  if (matches(patterns(env.JARVIS_N3), name)) return 'N3'
  if (matches(patterns(env.JARVIS_N2), name)) return 'N2'
  return 'N1'
}

// ---------------------------------------------------------------------------
// "Toujours autoriser" — N2 only, stored outside the repo, revocable.
// ---------------------------------------------------------------------------

export const DEFAULT_STORE = join(homedir(), '.jarvis-cc', 'niveaux.json')

function load(path) {
  try {
    const data = JSON.parse(readFileSync(path, 'utf8'))
    return Array.isArray(data.n2Always) ? data.n2Always : []
  } catch {
    return []
  }
}

function save(path, list) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify({ n2Always: [...new Set(list)].sort() }, null, 2))
}

/** Only an N2 tool can be remembered. N3 and N1 are refused, always. */
export function isRemembered(name, { path = DEFAULT_STORE, env = process.env } = {}) {
  return levelOf(name, env) === 'N2' && load(path).includes(name)
}

export function remember(name, { path = DEFAULT_STORE, env = process.env } = {}) {
  if (levelOf(name, env) !== 'N2') return false
  save(path, [...load(path), name])
  return true
}

export function forget(name, { path = DEFAULT_STORE } = {}) {
  save(path, load(path).filter((n) => n !== name))
}

export function rememberedList({ path = DEFAULT_STORE } = {}) {
  return load(path)
}

// ---------------------------------------------------------------------------
// The verdict. `reply` is what the browser sent back, or null if it never did.
// ---------------------------------------------------------------------------

/**
 * Decide what to do with a tool the policy already allows.
 * Returns { allow, remember } — remember is true only for a spoken "toujours"
 * on an N2 tool. Anything missing or malformed is a refusal.
 */
export function verdict(level, reply) {
  if (!reply || reply.ok !== true) return { allow: false, remember: false }
  return { allow: true, remember: level === 'N2' && reply.always === true }
}

/** A short spoken description of the tool. Never includes the arguments. */
export function describe(name) {
  const tool = mcpServerOf(name) ? mcpToolOf(name) : name
  return tokens(tool).join(' ')
}
