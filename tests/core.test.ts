import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { randomUUID } from 'node:crypto'
import { args, chatService, decode, listing, reading, publicText } from '../src/chats.ts'
import { belongs, excerpt, extendsPage, paragraphs, question, runs, sameParts, search } from '../src/model.ts'
import { bytes, clipBudget, validClip, validReply, validRequest, type Clip } from '../src/protocol.ts'
import { html, markdown } from '../src/export.ts'
import * as worker from '../src/worker.ts'
import { library } from '../src/library.ts'
import { sample, id, rows, bots, assistant, user, response, dialogue, code, at } from './fixtures.ts'

const target = listing(sample, '').items[0]
const { messages } = reading(response(dialogue), target, 20)
const signal = new AbortController().signal
const uuid = () => randomUUID()
function saved(patch: Partial<Clip> = {}): Clip {
  return { id: uuid(), rev: uuid(), at, color: 'mint', note: '合成测试', source: '手记', star: false,
    session: target.session, parts: [excerpt(messages[1])!], ...patch }
}

test('local chats only, current bot Home, no preview, no addresses, no duplicate ids', () => {
  const dirty = { agents: [...rows, rows[0], { ...rows[1], orcaSessionId: 'other_remote', hostId: 'runtime:sample' },
    { ...rows[0], kind: 'terminal', orcaSessionId: 'sample_shell' }, { ...rows[0], orcaSessionId: '--bad;argv' },
    { ...rows[0], orcaSessionId: null }], truncated: true }
  const listed = listing(dirty, '')
  assert.equal(listed.truncated, true)
  assert.equal(listed.items.length, 3)
  assert.notEqual(listed.items[0].session, listed.items[1].session)
  assert(!JSON.stringify(listed.items.map(i => i.chat)).includes('discard preview'))
  const homes = listing(bots, '观星社')
  assert.equal(homes.items.length, 1)
  assert.equal(homes.items[0].chat.home, true)
  assert.equal(listing(bots, '别名').items[0].chat.group, bots.bot)
  for (const bot of ['', '--bad', 'file/name', 4]) assert.throws(() => listing({ ...bots, bot }, '别名'), /format/)
  assert(!JSON.stringify(homes).includes('skip'))
  assert.equal(listing({ agents: [], truncated: false }, '').items.length, 0)
  assert.throws(() => listing({}, ''), /format/)
})

test('decode only the JSON result, sanitize unsupported, failed and malformed CLI replies', () => {
  assert.deepEqual(decode(JSON.stringify({ ok: true, result: sample, _meta: { extra: 1 } }), false), sample)
  assert.throws(() => decode('unavailable detail', true), /cli/)
  assert.throws(() => decode('invalid response', false), /format/)
  for (const code of ['method_not_found', 'incompatible_runtime', 'unknown_command', 'agent_unknown']) {
    const envelope = JSON.stringify({ ok: false, error: { code, message: 'sensitive details' } })
    assert.throws(() => decode(envelope, true), e => e instanceof Error &&
      e.message === (code === 'agent_unknown' ? 'unavailable' : 'unsupported'))
  }
  const large = reading(response([user('文'.repeat(310000)), assistant('keep')]), target, 20)
  assert(large.shortened && large.messages.length === 1 && large.messages[0].text === 'keep')
})

test('CLI accepts three fixed local argv shapes, rejects injection and unknown limits', () => {
  const local = ['--environment', 'local', '--json']
  assert.deepEqual(args({ op: 'list', bot: '' }), ['agent', 'list', ...local])
  assert.deepEqual(args({ op: 'list', bot: '观星 1' }), ['bot', 'chats', '--bot', '观星 1', ...local])
  assert.deepEqual(args({ op: 'read', id, limit: 50 }), ['agent', 'read', 'orca_session_id:' + id, '--limit', '50', ...local])
  for (const name of ['-x', 'a/b', '$(echo)', 'a\nb', 'any;rm', 'bot:x', 'name|z', '..']) {
    assert.throws(() => args({ op: 'list', bot: name }), /invalid/)
    assert.throws(() => args({ op: 'read', id: name, limit: 20 }), /invalid/)
  }
  assert.throws(() => args({ op: 'read', id, limit: 7 as 20 }), /invalid/)
})

test('per-panel tickets, superseded lists and cancellation cannot initiate arbitrary reads', async () => {
  const calls: string[] = []
  const service = chatService(async cmd => {
    calls.push(cmd.op)
    return cmd.op === 'list' ? sample : response(dialogue)
  })
  const first = await service('a', { op: 'list', bot: '' }, signal)
  assert(first.op === 'list')
  assert(!JSON.stringify(first).includes(id))
  const request = { op: 'read' as const, ticket: first.chats[0].ticket, limit: 20 as const }
  await assert.rejects(service('b', request, signal), /expired/)
  await assert.rejects(service('a', { ...request, ticket: uuid() }, signal), /expired/)
  await assert.rejects(service('a', request, AbortSignal.abort()), /cancelled/)
  assert.deepEqual(calls, ['list'])
  const page = await service('a', request, signal)
  assert(page.op === 'read' && page.messages.length === 8)
  await service('a', { op: 'list', bot: '' }, signal)
  await assert.rejects(service('a', request, signal), /expired/)
  assert.deepEqual(calls, ['list', 'read', 'list'])
})

test('reject wrong session, transcript, malformed or oversized page', () => {
  for (const data of [null, {}, response(dialogue, 'sample_chat_99'), { ...response([]), source: 'transcript' },
    { ...response([]), kind: 'terminal' }, response(Array(21).fill(user('x')))]) {
    assert.throws(() => reading(data, target, 20), /format/)
  }
})

test('drop tool, hidden, dispatch, instruction and truncated entries, preserve exact visible text', () => {
  const privateText = ['<think>hidden</think>', '=== TASK ===', '<environment_context>secret',
    'You are a dispatched worker.', '<system-reminder>do this', '<analysis>hidden',
    'You are working inside Orca, a multi-agent IDE.', '# AGENTS.md instructions',
    'prefix\n<tool_result>never', 'Message Type: MESSAGE', '<orca-worker>hidden',
    '{"tool_call_id":"x"}', '  [system] hidden', '  ', 'abc\u0000', '\ud800']
  for (const text of privateText) assert(!publicText(text))
  const raw = [
    user('初次提问'), ...privateText.map(user), ...['system', 'tool', 'developer', 'reasoning'].map(role => ({ ...user('secret'), role })),
    ...['tool', 'approval', 'question', 'error'].map(kind => ({ kind, role: 'assistant', text: 'secret' })),
    { ...user('secret'), hidden: true }, { ...assistant('secret'), metadata: {} },
    { ...assistant('secret'), shortened: true }, { ...assistant(code), tools: [{ name: 'secret' }] }
  ]
  const result = reading(response(raw, id, true), target, 50)
  assert.equal(result.shortened, true)
  assert.deepEqual(result.messages.map(m => m.text), ['初次提问', code])
  assert(!JSON.stringify(result).includes('secret'))
  assert.deepEqual(question(result.messages, 0), [])
  const ordinary = ['{"type":"tool_result","content":"synthetic JSON"}', '记录 <function_call> 的返回值']
  assert.deepEqual(reading(response(ordinary.map(assistant)), target, 20).messages.map(m => m.text), ordinary)
})

test('wider windows preserve repeated messages in order and never rebind stale marks', () => {
  const repeats = Array.from({ length: 62 }, () => assistant('相同的答案'))
  const pages = ([20, 50, 100] as const).map(n => reading(response(repeats.slice(-n), id, n < 62), target, n))
  assert(extendsPage(pages[0].messages, pages[1].messages))
  assert(extendsPage(pages[1].messages, pages[2].messages))
  assert.equal(new Set(pages[2].messages.map(m => m.anchor)).size, 62)
  const clip = saved({ parts: [excerpt(pages[0].messages[2])!] })
  assert(belongs(clip, target.session, pages[0].messages))
  assert(!belongs(clip, target.session, pages[2].messages))
  assert(!belongs(clip, 'f'.repeat(64), pages[2].messages))
  const complete = saved({ parts: [excerpt(pages[2].messages[44])!] })
  const reopened = reading(response(repeats), target, 100)
  assert(belongs(complete, target.session, reopened.messages))
  assert.equal(reopened.messages.findIndex(m => m.anchor === complete.parts[0].anchor), 44)
  const changed = reading(response(repeats.slice(-20)), { ...target, updated: at + 1 }, 20)
  assert(!belongs(clip, target.session, changed.messages))
  const shifted = reading(response([user('新问题'), assistant('新内容')]), target, 20)
  assert(!extendsPage(pages[0].messages, shifted.messages))
  assert(!belongs(saved(), target.session, messages.map(m => ({ ...m, text: 'changed' }))))
  const edited = reading(response([user('不同的提问'), ...dialogue.slice(1)]), target, 20)
  assert(!belongs(saved(), target.session, edited.messages))
})

test('repeated answers, repeated pairs and partial transcripts require the same provable version', () => {
  const pair = [user('Edit'), assistant('Done.')]
  const repeated = Array.from({ length: 10 }, () => pair).flat()
  const first = reading(response(repeated), target, 20)
  const lastPair = saved({ parts: question(first.messages, 18) })
  const lastAnswer = saved({ parts: [excerpt(first.messages[19])!] })
  for (const clip of [lastPair, lastAnswer]) {
    assert(belongs(clip, target.session, reading(response(repeated), target, 50).messages))
    assert(!belongs(clip, target.session, reading(response(repeated), { ...target, updated: at + 1 }, 20).messages))
    assert(!belongs(clip, target.session, reading(response([...repeated, ...pair]), target, 50).messages))
    assert(!belongs(clip, target.session, reading(response(repeated, id, true), target, 20).messages))
  }
  for (const n of [20, 50, 100] as const) {
    const tail = response(Array(n).fill(assistant('Done.')), id, true)
    const partial = reading(tail, target, n)
    const clip = saved({ parts: [excerpt(partial.messages[n - 1])!] })
    assert(belongs(clip, target.session, partial.messages))
    assert(!belongs(clip, target.session, reading(tail, target, n).messages))
  }
  const truncated = response([{ ...user('Edit'), shortened: true }, assistant('Done.')])
  const clip = saved({ parts: [excerpt(reading(truncated, target, 20).messages[0])!] })
  assert(!belongs(clip, target.session, reading(truncated, target, 20).messages))
})

test('mixed UTF-16 ranges, multiline and repeated text survive overlapping marks', () => {
  const m = { ...messages[0], text: '🌙 月光\n\n月光\r\n第三段' }
  assert.equal(excerpt(m, 1, 4), null)
  assert.equal(excerpt(m, 2, 3), null)
  assert.equal(excerpt(m, 0, 2)?.text, '🌙')
  const ranges = paragraphs(m.text)
  assert.deepEqual(ranges.map(([a, b]) => m.text.slice(a, b)), ['🌙 月光', '月光', '第三段'])
  const whole = saved({ parts: [excerpt(m)!] })
  const part = saved({ parts: [excerpt(m, ...ranges[1])!], color: 'sky' })
  assert(!sameParts([excerpt(m, 3, 5)!], part.parts))
  const spans = runs(m, [whole, part])
  assert.equal(spans.map(r => r.text).join(''), m.text)
  assert.deepEqual(spans.map(r => r.clip?.color), ['mint', 'sky', 'mint'])
  assert.equal(spans[1].text, '月光')
  assert.equal(question(messages, 0).length, 2)
  assert.equal(question(messages, 1).length, 0)
  assert(belongs(saved({ parts: question(messages, 0) }), target.session, messages))
})

test('keywords span source, text and note and combine with color and star', () => {
  const clips = [saved(), saved({ star: true, color: 'sky' })]
  assert.deepEqual(search(clips, '测试 月亮 手记', 'sky', true), [clips[1]])
  assert.deepEqual(search(clips, '屋顶', 'mint', true), [])
})

test('HTML and Markdown preserve hostile text, blank lines, quotes and long code fences inertly', () => {
  const attack = '</mark><script>alert(1)</script>\n![x](https://invalid.example)\n&"\''
  const long = code + '\n' + '`'.repeat(240) + '\n\n' + '段落🌙\n'.repeat(2000)
  const c = saved({ parts: [excerpt({ ...messages[0], text: long })!], source: attack, note: attack, star: true })
  assert(validClip(c))
  const md = markdown([c], true)
  assert(md.includes(long) && md.includes('薄荷绿') && md.includes('星标'))
  assert(md.includes('`'.repeat(241) + 'text'))
  const page = html([c], false)
  assert(!/<(?:script|img|iframe|a |link|base |object)/i.test(page))
  assert(page.includes('&lt;script&gt;') && page.includes('&amp;&quot;&#39;') && page.includes('default-src'))
  assert(!page.includes(c.id) && !md.includes(target.session))
})

test('closed protocol, checked byte limits and no metadata leaks', () => {
  const c = saved()
  assert(validClip(c))
  assert(!validClip({ ...c, raw: 'metadata' }))
  assert(!validClip({ ...c, color: 'red' }))
  assert(!validClip({ ...c, parts: [{ ...c.parts[0], text: '🌕'.repeat(16000) }] }))
  assert(bytes('🌕'.repeat(16000)) > clipBudget)
  for (const x of [null, [], {}, { op: 'list', bot: '', environment: 'remote' }, { op: 'send' },
    { op: 'read', ticket: id, limit: 20 }, { op: 'load', page: -1, version: null },
    { op: 'load', page: 1, version: uuid(), fresh: true },
    { op: 'load', page: 0, version: null, fresh: 'true' }]) assert(!validRequest(x))
  assert(validRequest({ op: 'load', page: 0, version: null, fresh: true }))
  assert(validReply({ op: 'read', messages, limited: false, shortened: false }))
  assert(!validReply({ op: 'read', messages: [...messages, messages[0]], limited: false, shortened: false }))
  assert(!validReply({ op: 'read', messages, limited: false, shortened: false, metadata: {} }))
  assert(!validReply({ op: 'list', chats: rows, truncated: false }))
  assert(!validReply({ op: 'error', code: 'made-up' }))
})

test('Orca mock worker persists only selected text, reopens, edits, rejects stale deletion and removes', async () => {
  const host = mockHost()
  const caller = { panel: 'chat-highlights' }
  const first = await mountWorker(worker, { host })
  const c = saved({ parts: [excerpt(messages[1], 0, 4)!] })
  const put = { op: 'put' as const, clip: c, previous: null }
  assert.deepEqual(await first.request('highlights', put, { panel: 'other' }), { op: 'error', code: 'invalid' })
  assert.deepEqual(await first.request('highlights', put, caller), { op: 'put' })
  assert.equal(first.logs.length, 0)
  assert.equal(first.refusals.length, 0)
  assert(!JSON.stringify(host.data().storage).includes('屋顶'))
  assert(!JSON.stringify(first.posts).includes(c.parts[0].text))
  await first.deactivate()
  const second = await mountWorker(worker, { host })
  const page = await second.request('highlights', { op: 'load', page: 0, version: null }, caller)
  assert(page.op === 'load')
  assert.deepEqual(page.clips, [c])
  const edit = { ...c, note: '改写', rev: uuid() }
  assert.deepEqual(await second.request('highlights', { op: 'put', clip: edit, previous: c.rev }, caller), { op: 'put' })
  assert.deepEqual(await second.request('highlights', { op: 'remove', id: c.id, previous: c.rev }, caller), { op: 'error', code: 'conflict' })
  assert.deepEqual(await second.request('highlights', { op: 'remove', id: c.id, previous: edit.rev }, caller), { op: 'remove' })
  assert.deepEqual(host.data().storage, {})
  await second.deactivate()
})

test('failed writes, cancellations and corrupt storage never replace the last good collection', async () => {
  let fail = false
  const store = new Map()
  const api = {
    keys: async () => [...store.keys()],
    get: async (key: string) => store.get(key),
    set: async (key: string, value: unknown) => {
      if (fail) throw new Error('private error')
      store.set(key, value)
    },
    delete: async (key: string) => { store.delete(key) }
  }
  const service = library(api, () => {})
  const c = saved()
  const insert = { op: 'put' as const, clip: c, previous: null }
  await assert.rejects(service(insert, AbortSignal.abort()), /cancelled/)
  const attempts = await Promise.allSettled([service(insert, signal), service(insert, signal)])
  assert.deepEqual(attempts.map(r => r.status), ['fulfilled', 'rejected'])
  fail = true
  await assert.rejects(service({ op: 'put', previous: c.rev, clip: { ...c, rev: uuid(), color: 'sky' } }, signal), /storage/)
  const result = await service({ op: 'load', page: 0, version: null }, signal)
  assert(result.op === 'load' && result.clips[0].color === 'mint')
  store.set('clips.v1.broken', {})
  await assert.rejects(service({ op: 'load', page: 0, version: null, fresh: true }, signal), /storage/)
  await assert.rejects(library(api, () => {})(insert, signal), /storage/)
})
test('fresh snapshots read storage again and refuse stale continuation pages', async () => {
  const a = saved(), b = saved(), c = saved()
  const store = new Map([['clips.v1.a', [a, b]], ['clips.v1.b', [c]]])
  const collection = library({
    keys: async () => [...store.keys()], get: async key => store.get(key) ?? null,
    set: async () => assert.fail(), delete: async () => assert.fail()
  }, () => assert.fail())
  const load = { op: 'load' as const, page: 0, version: null }
  const old = await collection(load, signal)
  assert(old.op === 'load' && old.more)
  store.set('clips.v1.a', [b])
  const latest = await collection({ ...load, fresh: true }, signal)
  assert(latest.op === 'load' && latest.more && latest.version !== old.version)
  assert.deepEqual(latest.clips, [b])
  await assert.rejects(collection({ ...load, page: 1, version: old.version }, signal), /conflict/)
  const next = await collection({ ...load, page: 1, version: latest.version }, signal)
  assert(next.op === 'load' && !next.more)
  assert.deepEqual(next.clips, [c])
})
test('reject orchestration banners, wake pointers, internal prompts and unexpected message fields', () => {
  const omitted = ['──── From: demo (status) ────\nSubject: synthetic', '--- Orchestration Messages (1) ---',
    '[Orca rules update]', 'You have 2 new orchestration messages.', '## SOUL.md\nExample',
    '[Reply: orca orchestration reply --id example]', 'You are Demo, a bot that runs in Orca.',
    '<system_prompt>injected</system_prompt>', '[metadata] fixture', '<function_results>fixture',
    'developer: ignored', '[image]']
  const result = reading(response([...omitted.map(user), { ...assistant('filtered'), source: 'internal' },
    { ...user('filtered'), flags: ['hidden'] }, user('真实格式的合成示例')]), target, 20)
  assert.deepEqual(result.messages.map(m => m.text), ['真实格式的合成示例'])
})

test('bounded buckets, consistent paging, stale reads and full-storage recovery', async () => {
  const store = new Map()
  const api = {
    keys: async () => [...store.keys()],
    get: async (key: string) => store.get(key),
    set: async (key: string, value: unknown) => {
      assert(bytes(value) < 256 * 1024)
      store.set(key, value)
    },
    delete: async (key: string) => { store.delete(key) }
  }
  const big = () => saved({ session: null, parts: [{ role: 'text', start: 0, anchor: null, text: 'x'.repeat(46000) }] })
  for (let i = 0; i < 21; i++) store.set('clips.v1.' + i, Array.from({ length: 5 }, big))
  const service = library(api, () => {})
  const load = { op: 'load' as const, page: 0, version: null }
  const first = await service(load, signal)
  assert(first.op === 'load' && first.more && first.clips.length === 5)
  const next = await service({ ...load, page: 1, version: first.version }, signal)
  assert(next.op === 'load' && next.more && next.version === first.version)
  const c = first.clips[0]
  await service({ op: 'remove', id: c.id, previous: c.rev }, signal)
  await assert.rejects(service({ ...load, page: 1, version: first.version }, signal), /conflict/)
  let full = false
  for (let i = 0; i < 9; i++) {
    try {
      await service({ op: 'put', clip: big(), previous: null }, signal)
    } catch (error) {
      assert(error instanceof Error && error.message === 'full')
      full = true
      break
    }
  }
  assert(full)
  const after = await service(load, signal)
  assert(after.op === 'load' && after.clips.length > 0)
  const remove = after.clips[0]
  await service({ op: 'remove', id: remove.id, previous: remove.rev }, signal)
  await service({ op: 'put', clip: saved(), previous: null }, signal)
})

test('a late list cannot invalidate or replace the newer list', async () => {
  let done: (value: unknown) => void = () => {}
  const earlier = new Promise(resolve => { done = resolve })
  const chats = chatService(async action => action.op === 'read' ? response(dialogue) : action.bot ? bots : earlier)
  const stale = chats('a', { op: 'list', bot: '' }, signal)
  const current = await chats('a', { op: 'list', bot: '观星社' }, signal)
  done(sample)
  await assert.rejects(stale, /cancelled/)
  assert(current.op === 'list')
  const result = await chats('a', { op: 'read', ticket: current.chats[0].ticket, limit: 20 }, signal)
  assert(result.op === 'read' && result.messages.length > 0)
})
