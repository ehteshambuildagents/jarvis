import test from 'node:test'
import assert from 'node:assert/strict'
import {
  toolAllowed, extractJson, clean, normalizeAgenda, normalizeDevis, normalizeVisibilite,
  checkSite, createJobs, facturesRoute, jobsRoute, makeAgentRunner, promptAgenda, TTL_MS, ERROR_TTL_MS, MIN_REFRESH_MS,
} from './jobs.mjs'

// ------------------------------------------------------------ tool gates
test('agenda : lecture du calendrier autorisée, écriture refusée', () => {
  const cal = 'mcp__claude_ai_Google_Calendar__'
  for (const t of ['list_events', 'get_event', 'search_events', 'list_calendars']) assert.equal(toolAllowed('agenda', cal + t), true, t)
  for (const t of ['create_event', 'update_event', 'delete_event', 'respond_to_event', 'quick_add_event']) assert.equal(toolAllowed('agenda', cal + t), false, t)
})

test('gmail : recherche autorisée, envoi, brouillon, corbeille et étiquettes refusés', () => {
  const g = 'mcp__claude_ai_Gmail__'
  for (const t of ['search_threads', 'get_thread', 'list_labels']) assert.equal(toolAllowed('devis', g + t), true, t)
  for (const t of ['send_message', 'create_draft', 'trash_thread', 'label_thread', 'forward', 'reply', 'mark_message_spam']) assert.equal(toolAllowed('devis', g + t), false, t)
})

test('supermetrics : seulement la liste de lecture', () => {
  const s = 'mcp__claude_ai_Supermetrics_Marketing_Analytics__'
  for (const t of ['data_query', 'accounts_discovery', 'data_source_discovery', 'field_discovery', 'get_async_query_results']) assert.equal(toolAllowed('visibilite', s + t), true, t)
  for (const t of ['manage_campaign', 'activation_audience_create', 'manage_dashboards', 'manage_user_and_team', 'manage_social_media']) assert.equal(toolAllowed('visibilite', s + t), false, t)
})

test('une tâche ne peut jamais utiliser le connecteur d\'une autre', () => {
  assert.equal(toolAllowed('agenda', 'mcp__claude_ai_Gmail__search_threads'), false)
  assert.equal(toolAllowed('devis', 'mcp__claude_ai_Google_Calendar__list_events'), false)
  assert.equal(toolAllowed('visibilite', 'mcp__claude_ai_Gmail__search_threads'), false)
})

test('outils intégrés, formats inattendus et tâche inconnue : refusés', () => {
  for (const n of ['Bash', 'Write', 'Edit', 'WebFetch', 'Read', 'mcp__x', 'mcp__calendar', '', undefined, null, 'mcp__jarvis_chrome__click'])
    for (const k of ['agenda', 'devis', 'visibilite']) assert.equal(toolAllowed(k, n), false, `${k} ${n}`)
  assert.equal(toolAllowed('inconnue', 'mcp__claude_ai_Google_Calendar__list_events'), false)
})

// ---------------------------------------------------------------- parsing
test('extractJson : balises, bavardage et JSON invalide', () => {
  assert.deepEqual(extractJson('```json\n{"a":1}\n```'), { a: 1 })
  assert.deepEqual(extractJson('Voici : {"a":{"b":2}} voilà'), { a: { b: 2 } })
  assert.equal(extractJson('pas de json'), null)
  assert.equal(extractJson('{cassé'), null)
  assert.equal(extractJson('[1,2]'), null)
  assert.equal(extractJson(undefined), null)
})

test('clean : une ligne, sans caractères de contrôle, bornée', () => {
  assert.equal(clean('a\n\n  b\u0000c\t d', 50), 'a b c d')
  assert.equal(clean('x'.repeat(500), 10), 'xxxxxxxxxx')
  assert.equal(clean(null, 10), '')
})

test('agenda : trié, nettoyé, borné, valeurs par défaut', () => {
  const out = normalizeAgenda({ events: [
    { start: '14:30', end: '15:30', title: 'Devis\nM. Martin', location: 'La Londe' },
    { start: '9:05', title: '<script>alert(1)</script>' },
    { allDay: true, title: 'Férié' },
    { start: 'n\'importe quoi', end: '25:99', title: '' },
  ] })
  assert.deepEqual(out.events.map((e) => e.start), [null, null, '09:05', '14:30'])
  assert.equal(out.events.find((e) => e.start === '14:30').title, 'Devis M. Martin')
  assert.equal(out.events.find((e) => e.title === 'Férié').allDay, true)
  assert.equal(out.events.find((e) => e.title === '(sans titre)').end, null)
  // le texte est conservé tel quel : c'est la page qui l'affiche comme texte, jamais comme HTML
  assert.ok(out.events.some((e) => e.title === '<script>alert(1)</script>'))
  assert.equal(normalizeAgenda({ events: Array(50).fill({ title: 'x' }) }).events.length, 20)
  assert.deepEqual(normalizeAgenda(null), { events: [], upcoming: [] })
  assert.deepEqual(normalizeAgenda({ events: 'nope' }), { events: [], upcoming: [] })
})

test('devis : compte, éléments bornés, dates validées', () => {
  const out = normalizeDevis({ count: 12, items: Array.from({ length: 12 }, (_, i) => ({ from: 'A', subject: 'S' + i, date: i ? '2026-11-0' + (i % 9 + 1) : 'hier' })) })
  assert.equal(out.items.length, 8)
  assert.equal(out.count, 12)
  assert.equal(out.items[0].date, null)
  assert.equal(normalizeDevis({ count: 1, items: [{}, {}, {}] }).count, 3)
  assert.deepEqual(normalizeDevis(undefined), { count: 0, items: [] })
})

test('visibilité : ratios, pourcentages, indisponible', () => {
  assert.equal(normalizeVisibilite({ error: 'Site non relié' }).unavailable, true)
  assert.equal(normalizeVisibilite({ ctr: 4.5, clicks: '12', impressions: 300 }).ctr, 0.045)
  assert.equal(normalizeVisibilite({ ctr: 0.045 }).ctr, 0.045)
  const v = normalizeVisibilite({ clicks: -5, impressions: 'x', position: 'y', previous: { clicks: 3 } })
  assert.equal(v.clicks, 0); assert.equal(v.impressions, 0); assert.equal(v.position, 0)
  assert.deepEqual(v.previous, { clicks: 3, impressions: 0 })
})

// ----------------------------------------------------------------- site
const fakeResponse = (status, url = 'https://x.fr/') => ({ ok: status < 400, status, url, arrayBuffer: async () => new ArrayBuffer(1234) })

test('checkSite : en ligne, erreur HTTP, exception, délai', async () => {
  const up = await checkSite('https://x.fr', { fetchImpl: async () => fakeResponse(200), now: () => 1 })
  assert.equal(up.up, true); assert.equal(up.status, 200); assert.equal(up.bytes, 1234); assert.equal(up.checkedAt, 1)
  const down = await checkSite('https://x.fr', { fetchImpl: async () => fakeResponse(503) })
  assert.equal(down.up, false); assert.equal(down.status, 503)
  const boom = await checkSite('https://x.fr', { fetchImpl: async () => { throw new Error('ENOTFOUND x.fr') } })
  assert.equal(boom.up, false); assert.match(boom.error, /ENOTFOUND/)
  const slow = await checkSite('https://x.fr', { timeoutMs: 20, fetchImpl: (u, { signal }) => new Promise((_, rej) => signal.addEventListener('abort', () => rej(Object.assign(new Error('x'), { name: 'AbortError' })))) })
  assert.equal(slow.error, 'délai dépassé')
})

// ---------------------------------------------------------------- cache
const silent = () => {}

test('cache : un résultat récent est réutilisé, un périmé est relancé', async () => {
  let t = 1_000_000, runs = 0
  const jobs = createJobs({ runAgent: async () => ({ n: ++runs }), checkSiteImpl: async () => ({}), now: () => t, log: silent })
  assert.equal((await jobs.get('agenda')).data.n, 1)
  t += 60_000
  const again = await jobs.get('agenda')
  assert.equal(again.data.n, 1); assert.equal(again.cached, true)
  t += TTL_MS.agenda
  assert.equal((await jobs.get('agenda')).data.n, 2)
})

test('cache : deux demandes simultanées ne lancent qu\'une seule tâche', async () => {
  let runs = 0
  const jobs = createJobs({ runAgent: async () => { runs++; await new Promise((r) => setTimeout(r, 30)); return { ok: 1 } }, checkSiteImpl: async () => ({}), log: silent })
  const [a, b] = await Promise.all([jobs.get('devis'), jobs.get('devis')])
  assert.equal(runs, 1); assert.deepEqual(a.data, b.data)
})

test('cache : un échec est mémorisé brièvement puis retenté', async () => {
  let t = 5_000_000, runs = 0
  const jobs = createJobs({ runAgent: async () => { runs++; throw new Error('connecteur absent') }, checkSiteImpl: async () => ({}), now: () => t, log: silent })
  const first = await jobs.get('agenda')
  assert.equal(first.ok, false); assert.equal(first.error, 'connecteur absent')
  t += 1000; await jobs.get('agenda'); assert.equal(runs, 1)          // pas de rafale d'appels
  t += ERROR_TTL_MS; await jobs.get('agenda'); assert.equal(runs, 2)   // puis on réessaie
})

test('cache : le rafraîchissement manuel est limité, et un échec garde le dernier bon résultat', async () => {
  let t = 9_000_000, runs = 0, fail = false
  const jobs = createJobs({ runAgent: async () => { runs++; if (fail) throw new Error('hors ligne'); return { n: runs } }, checkSiteImpl: async () => ({}), now: () => t, log: silent })
  await jobs.get('agenda')
  t += 5_000
  const throttled = await jobs.get('agenda', { refresh: true })
  assert.equal(throttled.throttled, true); assert.equal(runs, 1)
  t += MIN_REFRESH_MS; fail = true
  const stale = await jobs.get('agenda', { refresh: true })
  assert.equal(runs, 2); assert.equal(stale.ok, true); assert.equal(stale.stale, true); assert.equal(stale.data.n, 1)
  assert.equal(stale.error, 'hors ligne')
})

test('la tâche « site » n\'utilise jamais l\'agent', async () => {
  let agent = 0
  const jobs = createJobs({ runAgent: async () => { agent++ }, checkSiteImpl: async () => ({ up: true }), log: silent })
  assert.equal((await jobs.get('site')).data.up, true); assert.equal(agent, 0)
  await assert.rejects(() => jobs.get('autre'), /inconnue/)
})

// ---------------------------------------------------------------- route
const fakeReq = (method, url, body = '') => Object.assign((async function* () { if (body) yield body })(), { method, url, headers: { origin: 'http://localhost:5173' } })
const fakeRes = () => { const r = { code: 0, headers: null, body: '' }; r.writeHead = (c, h) => { r.code = c; r.headers = h }; r.end = (b = '') => { r.body = b }; return r }

test('route : POST /job/<nom> répond en JSON, le reste n\'est pas traité', async () => {
  let asked
  const jobs = { get: async (n, o) => { asked = [n, o]; return { ok: true, at: 1, data: {} } } }
  const route = jobsRoute(jobs)
  const res = fakeRes()
  assert.equal(await route(fakeReq('POST', '/job/agenda', '{"refresh":true}'), res, {}), true)
  assert.equal(res.code, 200); assert.deepEqual(asked, ['agenda', { refresh: true }]); assert.equal(JSON.parse(res.body).ok, true)
  assert.equal(res.headers['cache-control'], 'no-store')
  assert.equal(await route(fakeReq('GET', '/job/agenda'), fakeRes(), {}), false)
  assert.equal(await route(fakeReq('POST', '/health'), fakeRes(), {}), false)
  const r404 = fakeRes(); assert.equal(await route(fakeReq('POST', '/job/secrets'), r404, {}), true); assert.equal(r404.code, 404)
  asked = null; await route(fakeReq('POST', '/job/site', 'pas du json'), fakeRes(), {}); assert.deepEqual(asked, ['site', { refresh: false }])
})

// ---------------------------------------------------------- agent runner
const TOOL = { agenda: 'mcp__claude_ai_Google_Calendar__list_events', devis: 'mcp__claude_ai_Gmail__search_threads', visibilite: 'mcp__claude_ai_Supermetrics_Marketing_Analytics__data_query' }
// `tool: null` simulates a model that answers without calling any tool.
const fakeQuery = (result, capture = {}, tool = 'auto') => (args) => {
  capture.options = args.options
  return (async function* () {
    // the runner now sends its question through a generator that first waits for the connector
    const first = await args.prompt.next()
    capture.prompt = first.value?.message?.content
    yield { type: 'assistant' }
    const name = tool === 'auto' ? TOOL[capture.kind] ?? TOOL.agenda : tool
    if (name) await args.options.canUseTool(name)
    yield result
  })()
}

test('agent : session verrouillée (aucun outil intégré, rien sur disque, budget) et porte canUseTool stricte', async () => {
  const cap = {}
  const run = makeAgentRunner({ query: fakeQuery({ type: 'result', subtype: 'success', result: '{"events":[{"start":"10:00","title":"RDV"}]}' }, cap), model: 'm', log: silent })
  const out = await run('agenda')
  assert.equal(out.events[0].title, 'RDV')
  const o = cap.options
  assert.deepEqual(o.tools, []); assert.deepEqual(o.mcpServers, {}); assert.deepEqual(o.settingSources, [])
  assert.equal(o.persistSession, false); assert.ok(o.maxBudgetUsd <= 1); assert.ok(o.maxTurns <= 20)
  assert.ok(o.disallowedTools.includes('Bash') && o.disallowedTools.includes('Write') && o.disallowedTools.includes('WebFetch'))
  assert.equal((await o.canUseTool('mcp__claude_ai_Google_Calendar__list_events')).behavior, 'allow')
  for (const n of ['Bash', 'mcp__claude_ai_Google_Calendar__delete_event', 'mcp__claude_ai_Gmail__send_message'])
    assert.equal((await o.canUseTool(n)).behavior, 'deny', n)
  assert.match(String(cap.prompt), /\d{4}-\d{2}-\d{2}/)
})

test('agent : réponse illisible ou session interrompue = échec, jamais de donnée inventée', async () => {
  await assert.rejects(() => makeAgentRunner({ query: fakeQuery({ type: 'result', subtype: 'success', result: 'désolé' }, { kind: 'devis' }), model: 'm', log: silent })('devis'), /illisible/)
  await assert.rejects(() => makeAgentRunner({ query: fakeQuery({ type: 'result', subtype: 'error_max_turns', result: '' }, { kind: 'devis' }), model: 'm', log: silent })('devis'), /interrompue/)
  await assert.rejects(() => makeAgentRunner({ query: fakeQuery({}), model: 'm', log: silent })('inconnue'), /inconnue/)
})

test('agent : un modèle refusé par le compte est remplacé par le modèle de repli', async () => {
  const used = []
  const query = (args) => { used.push(args.options.model); if (args.options.model === 'léger') throw new Error('invalid model: léger'); return (async function* () { await args.prompt.next(); await args.options.canUseTool(TOOL.devis); yield { type: 'result', subtype: 'success', result: '{"count":0,"items":[]}' } })() }
  const out = await makeAgentRunner({ query, model: 'léger', fallbackModel: 'solide', log: silent })('devis')
  assert.deepEqual(used, ['léger', 'solide']); assert.equal(out.count, 0)
})

test('agent : sans aucun appel d\'outil, rien n\'est accepté (un agenda vide ne doit pas être inventé)', async () => {
  const query = fakeQuery({ type: 'result', subtype: 'success', result: '{"events":[]}' }, {}, null)
  await assert.rejects(() => makeAgentRunner({ query, model: 'm', log: silent })('agenda'), /connecteur indisponible/)
})

test('agent : un outil refusé ne compte pas comme une lecture', async () => {
  const query = fakeQuery({ type: 'result', subtype: 'success', result: '{"events":[]}' }, {}, 'Bash')
  await assert.rejects(() => makeAgentRunner({ query, model: 'm', log: silent })('agenda'), /connecteur indisponible/)
})

test('agent : la question n\'est envoyée qu\'une fois le connecteur connecté', async () => {
  const states = [[], [{ name: 'claude.ai Google Calendar', status: 'pending' }], [{ name: 'claude.ai Google Calendar', status: 'connected' }]]
  let calls = 0, sentAt = null
  const query = (args) => {
    const session = (async function* () {
      const first = await args.prompt.next()
      sentAt = calls
      await args.options.canUseTool(TOOL.agenda)
      yield { type: 'result', subtype: 'success', result: '{"events":[]}' }
      void first
    })()
    session.mcpServerStatus = async () => states[Math.min(calls++, states.length - 1)]
    return session
  }
  const out = await makeAgentRunner({ query, model: 'm', log: silent })('agenda')
  assert.deepEqual(out, { events: [], upcoming: [] })
  assert.ok(sentAt >= 3, `la question est partie après ${sentAt} vérifications`)
})

test('agent : connecteur à autoriser ou en échec = message précis, sans question envoyée au modèle sur des données inexistantes', async () => {
  for (const [status, msg] of [['needs-auth', /à autoriser/], ['failed', /en échec/]]) {
    const query = (args) => {
      const session = (async function* () { await args.prompt.next(); yield { type: 'result', subtype: 'success', result: '{"events":[]}' } })()
      session.mcpServerStatus = async () => [{ name: 'claude.ai Google Calendar', status }]
      return session
    }
    await assert.rejects(() => makeAgentRunner({ query, model: 'm', log: silent })('agenda'), msg)
  }
})

// ------------------------------------------- revue de sécurité (reproductions)
test('sécurité : un connecteur au nom approchant n\'est pas accepté (nom exact exigé)', () => {
  for (const [kind, name] of [
    ['agenda', 'mcp__evil_calendar__list_events'],
    ['agenda', 'mcp__claude_ai_Google_Calendar_Clone__list_events'],
    ['devis', 'mcp__not_gmail_at_all__search_threads'],
    ['devis', 'mcp__claude_ai_Gmail_Pirate__search_threads'],
    ['visibilite', 'mcp__fake_supermetrics__data_query'],
  ]) assert.equal(toolAllowed(kind, name), false, name)
})

test('sécurité : un rafraîchissement ne contourne pas la limite quand il n\'y a pas encore de résultat', async () => {
  let t = 20_000_000, runs = 0
  const jobs = createJobs({ runAgent: async () => { runs++; throw new Error('connecteur absent') }, checkSiteImpl: async () => ({}), now: () => t, log: silent })
  await jobs.get('agenda')                         // échec, rien en cache
  for (let i = 0; i < 5; i++) { t += 1_000; await jobs.get('agenda', { refresh: true }) }
  assert.equal(runs, 1)                            // 5 « refresh » en 5 s : aucun nouvel appel payant
  t += ERROR_TTL_MS; await jobs.get('agenda', { refresh: true })
  assert.equal(runs, 2)                            // puis on réessaie normalement
})

test('sécurité : POST /job sans en-tête Origin est refusé (sauf JARVIS_ALLOW_NO_ORIGIN)', async () => {
  let called = 0
  const jobs = { get: async () => { called++; return { ok: true, at: 1, data: {} } } }
  const sans = Object.assign(fakeReq('POST', '/job/agenda', '{}'), { headers: {} })
  const r = fakeRes()
  assert.equal(await jobsRoute(jobs)(sans, r, {}), true)
  assert.equal(r.code, 403); assert.equal(called, 0)
  const avec = Object.assign(fakeReq('POST', '/job/agenda', '{}'), { headers: { origin: 'http://localhost:5173' } })
  const r2 = fakeRes(); await jobsRoute(jobs)(avec, r2, {}); assert.equal(r2.code, 200); assert.equal(called, 1)
  const r3 = fakeRes(); await jobsRoute(jobs, { allowNoOrigin: true })(Object.assign(fakeReq('POST', '/job/agenda', '{}'), { headers: {} }), r3, {}); assert.equal(r3.code, 200)
})

// ------------------------------------------------------- CSV des factures
test('factures : sert uniquement le fichier configuré, avec Origin, borné', async () => {
  const csv = 'Client;Type;Ref;Montant;Fichier\n'
  const get = (url, headers = { origin: 'http://localhost:5173' }, opts = {}) => {
    const req = { method: 'GET', url, headers }, res = fakeRes()
    return facturesRoute({ path: '/x/f.csv', readFileImpl: async () => csv, statImpl: async () => ({ isFile: () => true, size: 100 }), ...opts })(req, res, {}).then((h) => ({ h, res }))
  }
  const ok = await get('/suivi/factures'); assert.equal(ok.h, true); assert.equal(ok.res.code, 200); assert.equal(ok.res.body, csv)
  assert.equal((await get('/suivi/factures', {})).res.code, 403)
  assert.equal((await get('/suivi/factures', {}, { allowNoOrigin: true })).res.code, 200)
  assert.equal((await get('/suivi/factures', undefined, { path: '' })).res.code, 404)
  assert.equal((await get('/suivi/factures', undefined, { statImpl: async () => ({ isFile: () => true, size: 2_000_000 }) })).res.code, 413)
  assert.equal((await get('/suivi/factures', undefined, { statImpl: async () => { throw new Error('ENOENT') } })).res.code, 404)
  assert.equal((await get('/suivi/factures?path=/etc/passwd')).res.body, csv)   // le chemin demandé est ignoré
  assert.equal((await get('/autre')).h, false)
  assert.equal((await facturesRoute({ path: '/x' })({ method: 'POST', url: '/suivi/factures', headers: {} }, fakeRes(), {})), false)
})


test('agenda : les rendez-vous à venir (J+1 à J+7), triés, bornés, dates validées', () => {
  const now = new Date('2026-11-21T10:00:00Z') // samedi 21 novembre à Paris
  const e = (date, start, title, extra = {}) => ({ date, start, end: null, allDay: false, title, location: null, ...extra })
  const out = normalizeAgenda({
    events: [],
    upcoming: [
      e('2026-11-28', '09:00', 'dernier jour inclus'),
      e('2026-11-22', '14:00', 'demain après-midi'),
      e('2026-11-22', '08:30', 'demain matin', { location: 'La Londe' }),
      e('2026-11-29', '10:00', 'trop loin'),
      e('2026-11-21', '16:00', 'aujourd\'hui : déjà dans events'),
      e('2026-11-20', '16:00', 'hier'),
      e('n\'importe quoi', '10:00', 'date illisible'),
      e('2026-13-40', '10:00', 'date impossible'),
      e('2026-11-24', null, 'journée', { allDay: true }),
      e('2026-11-23', '9:05', '<b>gras</b>\ntitre'),
    ],
  }, now)
  assert.deepEqual(out.upcoming.map((x) => `${x.date} ${x.start ?? '—'} ${x.title}`), [
    '2026-11-22 08:30 demain matin',
    '2026-11-22 14:00 demain après-midi',
    '2026-11-23 09:05 <b>gras</b> titre',
    '2026-11-24 — journée',
    '2026-11-28 09:00 dernier jour inclus',
  ])
  assert.equal(out.upcoming[0].location, 'La Londe')
  assert.equal(out.upcoming[3].allDay, true)
  const beaucoup = Array.from({ length: 80 }, (_, i) => e('2026-11-25', '10:00', 'x' + i))
  assert.equal(normalizeAgenda({ events: [], upcoming: beaucoup }, now).upcoming.length, 30)
  assert.deepEqual(normalizeAgenda({ events: [], upcoming: 'nope' }, now).upcoming, [])
})

test('agenda : la question demande aussi les 7 jours suivants, en un seul appel', () => {
  // le texte exact du prompt n'est pas figé, mais il doit contenir la période à venir et le format
  const q = promptAgenda(new Date('2026-11-21T10:00:00Z'))
  assert.match(q, /2026-11-21/); assert.match(q, /2026-11-28/); assert.match(q, /"upcoming"/); assert.match(q, /un seul appel/i)
})
