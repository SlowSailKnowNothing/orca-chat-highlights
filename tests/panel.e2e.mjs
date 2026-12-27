// Offline Chromium integration, Node 24+. Every document and module is fulfilled from this project.
// The real panel talks to the real worker service. Only the host, disk and CLI are test doubles.
import { strict as assert } from 'node:assert'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { service } from '../src/worker.ts'
import { dialogue, sample, phrase, title, response, bots, code, user, assistant } from './fixtures.ts'
const require = createRequire(import.meta.url)
const ts = require(process.env.TYPESCRIPT || 'typescript')
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core')
const shots = '.orca/shots'
const exportsDir = '.orca/exports'
await mkdir(shots, { recursive: true })
await mkdir(exportsDir, { recursive: true })

const browser = await chromium.launch({ channel: 'chrome', args: ['--disable-background-networking', '--disable-gpu', '--window-size=1600,1200'] })
const errors = []
try {
  const context = await browser.newContext({ viewport: { width: 800, height: 900 }, deviceScaleFactor: 2,
    timezoneId: 'Asia/Shanghai', serviceWorkers: 'block', locale: 'zh-CN' })
  const page = await context.newPage()
  page.setDefaultTimeout(3500)
  const calls = [], files = []
  let failedWrite = false
  let failedRead = false
  let onDelete, onWrite, broadcast = false
  const notices = []
  const store = new Map()
  let mode = 'normal'
  let release
  let transcript
  const host = {
    storage: {
      get: async key => structuredClone(store.get(key) || null),
      keys: async () => {
        if (failedRead) throw Error('mock read failure')
        return [...store.keys()]
      },
      set: async (key, data) => {
        if (onWrite) await onWrite()
        if (failedWrite) throw Error('mock failure')
        store.set(key, structuredClone(data))
      },
      delete: async key => {
        if (onDelete) await onDelete()
        return store.delete(key)
      }
    },
    panels: { post: (_, event) => {
      if (broadcast) notices.push(page.evaluate(e => window.reloadCollection(e), event))
    } }
  }
  const execute = async action => {
    calls.push(action.op)
    if (mode === 'error') throw Error('opaque mock failure')
    if (action.op === 'list') return action.bot ? bots : mode === 'empty' ? { agents: [], truncated: false } : sample
    if (mode === 'hold') await new Promise(resolve => { release = resolve })
    const long = Array.from({ length: 58 }, (_, i) => i % 2 ? assistant('重复内容') : user('问题 ' + i))
    const rows = transcript ?? (mode === 'long' ? long.concat(dialogue) : dialogue)
    return response(rows.slice(-action.limit), action.id, rows.length > action.limit)
  }
  let worker = service(host, execute)
  const contextFor = id => ({ signal: new AbortController().signal,
    panel: { surface: 'panel', id, contributionId: 'chat-highlights' } })
  const otherPanel = action => worker(action, contextFor('offline-b'))
  await page.exposeFunction('requestWorker', async input => {
    const result = await worker(input, contextFor('offline-a'))
    if (broadcast) await Promise.all(notices)
    return result
  })
  await page.exposeFunction('saveFile', file => {
    files.push(file)
    return { status: files.length === 1 ? 'cancelled' : 'saved' }
  })
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin !== 'https://panel.invalid' || !/^\/[a-z]+\.(html|ts|css)$/.test(url.pathname)) {
      errors.push('unexpected resource')
      return route.abort()
    }
    let body = await readFile('src' + url.pathname, 'utf8')
    const script = url.pathname.endsWith('.ts')
    if (script) body = ts.transpileModule(body, { compilerOptions: { target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext, isolatedModules: true } }).outputText
    const contentType = script ? 'text/javascript' : url.pathname.endsWith('.css') ? 'text/css' : 'text/html'
    await route.fulfill({ body, contentType: contentType + ';charset=utf-8' })
  })
  await page.addInitScript(() => {
    const params = new URLSearchParams(location.search)
    window.orca = {
      locale: params.get('lang') ?? 'zh-CN',
      plugin: { request: (_, input) => window.requestWorker(input), on: (_, notify) => {
        window.reloadCollection = event => notify(event ?? { version: crypto.randomUUID() })
      } },
      files: { saveAs: data => window.saveFile(data) }
    }
    let now = new Date('2026-05-18T19:20:00+08:00').getTime()
    Date.now = () => (now += 60000)
    document.addEventListener('DOMContentLoaded', () => {
      document.documentElement.className = params.get('theme') ?? 'light'
    })
  })
  const go = async (params = '') => {
    await page.goto('https://panel.invalid/index.html?' + params)
    await page.locator('.intro').waitFor()
  }
  const click = name => page.getByRole('button', { name, exact: true }).click()
  const msg = i => page.locator('article').nth(i)
  const color = (i, name) => msg(i).locator('.swatch.' + name).click()
  const count = n => page.waitForFunction(n => document.querySelector('.count')?.textContent === String(n), n)
  const chatList = () => click('选择本机会话')
  const openFirst = async () => {
    await page.locator('.session').first().click()
    await page.locator('article').first().waitFor()
    await page.locator('main').evaluate(main => { main.scrollTop = 0 })
  }
  async function check(width, height, theme, filename) {
    await page.setViewportSize({ width, height })
    await page.evaluate(scheme => {
      document.documentElement.className = scheme
      document.querySelector('main').scrollTop = 0
      document.activeElement?.blur()
      document.getSelection()?.removeAllRanges()
    }, theme)
    await page.locator('#notice').waitFor({ state: 'hidden', timeout: 7500 })
    const issues = await page.evaluate(() => {
      const bad = Array.from(document.querySelectorAll('main,header,article,.toolbar,.row,.message,button')).filter(
        el => el.clientWidth && el.scrollWidth > el.clientWidth + 1
      ).map(el => el.tagName + '.' + el.className)
      if (Array.from(document.querySelectorAll('.toolbar')).some(el => el.clientHeight > 52)) bad.push('wrapped toolbar')
      return bad
    })
    assert.deepEqual(issues, [])
    // A resize may temporarily leave headless Chrome's compositor at the previous
    // width. Reject a tiled capture (identical left and right halves).
    for (let n = 0; n < 4; n++) {
      await page.evaluate(async () => {
        await document.fonts.ready
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
      })
      const png = await page.screenshot()
      const distinct = await page.evaluate(async data => {
        const image = new Image()
        image.src = 'data:image/png;base64,' + data
        await image.decode()
        const canvas = document.createElement('canvas')
        canvas.width = image.width
        canvas.height = 160
        const ctx = canvas.getContext('2d')
        ctx.drawImage(image, 0, 0)
        const half = image.width / 2
        const left = ctx.getImageData(0, 0, half, 160).data
        const right = ctx.getImageData(half, 0, half, 160).data
        return left.some((value, i) => Math.abs(value - right[i]) > 40)
      }, png.toString('base64'))
      if (distinct) {
        await writeFile(shots + '/' + filename + '.png', png)
        return
      }
    }
    assert.fail('Tiled screenshot after resizing')
  }
  await go()
  assert.deepEqual(calls, [])
  await check(320, 690, 'light', 'start-320')
  await chatList()
  assert.equal(await page.locator('.session').first().innerText().then(text => text.includes(title)), true)
  assert(!(await page.locator('body').innerText()).includes('discard preview'))
  await openFirst()
  assert.deepEqual(calls, ['list', 'read'])
  assert.equal(await page.locator('article').count(), 8)
  await color(0, 'lemon')
  await count(1)
  await color(0, 'sky')
  await msg(0).locator('mark.sky').waitFor()
  await color(0, 'sky')
  await msg(0).locator('mark').waitFor({ state: 'detached' })
  await color(0, 'lemon')
  await msg(0).locator('mark.lemon').waitFor()

  // Drag backwards with the mouse, then press a real color button.
  const text = msg(1).locator('.message')
  const ends = await text.evaluate((el, phrase) => {
    const node = el.firstChild
    const start = node.data.indexOf(phrase)
    const range = new Range()
    range.setStart(node, start)
    range.setEnd(node, start + phrase.length)
    const { x, y, right, height } = range.getBoundingClientRect()
    return { x, y: y + height / 2, right }
  }, phrase)
  await page.mouse.move(ends.right - 2, ends.y)
  await page.mouse.down()
  await page.mouse.move(ends.x + 1, ends.y, { steps: 15 })
  await page.mouse.up()
  await msg(1).locator('.selection-hint').waitFor()
  await color(1, 'mint')
  await count(2)
  assert.equal(await text.locator('mark').innerText(), phrase)
  await text.locator('mark').click()
  await page.locator('dialog textarea').fill('带上铅笔，别忘了记下方位。')
  await click('保存')
  await page.locator('dialog').waitFor({ state: 'hidden' })
  await msg(2).getByRole('button', { name: '收藏问答' }).click()
  await page.locator('dialog .sky').click()
  await click('保存')
  await count(3)
  await msg(4).locator('.favorite').click()
  await count(4)
  await msg(7).locator('[aria-label="按段选择"]').click()
  await page.locator('.line').filter({ hasText: 'const sky' }).press('Enter')
  await msg(7).locator('.selection-hint').waitFor()
  await msg(7).locator('.rose').press('Enter')
  await count(5)
  assert.equal(await msg(7).locator('mark').textContent(), code.split('\n')[1])
  assert(!JSON.stringify([...store.values()]).includes('隔天回到'))
  assert(!JSON.stringify([...store.values()]).includes('console.log'))
  await check(320, 760, 'light', 'chat-320')
  await check(640, 674, 'light', 'chat')
  await check(640, 674, 'dark', 'chat-dark')
  await click('摘录')
  assert.equal(await page.locator('.saved').count(), 5)
  await check(320, 760, 'dark', 'saved-320')
  await check(640, 680, 'dark', 'saved')
  await check(640, 680, 'light', 'saved-light')
  await msg(3).getByRole('button', { name: '看原文' }).click()
  assert.equal(await page.evaluate(() => getSelection().toString()), phrase)
  await click('摘录')
  await page.setViewportSize({ width: 320, height: 735 })
  await page.locator('.filters .favorite').click()
  assert.equal(await page.locator('.saved').count(), 2)
  await page.locator('.filters .sky').click()
  assert.equal(await page.locator('.saved').count(), 1)
  await click('全部')
  await page.locator('input[type=search]').fill('铅笔')
  assert.equal(await page.locator('.saved').count(), 1)
  await page.locator('main > .row').first().locator('button').click()
  assert.equal(files.length, 0)
  await click('Markdown  ·  .md')
  await page.getByText('已取消导出').waitFor()
  assert(files[0].data.includes('薄荷绿') && files[0].data.includes('铅笔') && !files[0].data.includes('地图'))
  await page.locator('.saved [aria-label="导出"]').click()
  await click('彩色 HTML  ·  .html')
  await page.getByText('已导出').waitFor()
  assert(files[1].data.includes(phrase) && !files[1].data.includes('<script'))
  await page.locator('.saved [aria-label="删除"]').click()
  await click('取消')
  assert.equal(await page.locator('.saved').count(), 1)

  worker = service(host, execute)
  await go('theme=dark')
  await count(5)
  await click('摘录')
  await msg(3).getByRole('button', { name: '看原文' }).click()
  await page.locator('dialog').getByRole('button', { name: '选择本机会话' }).click()
  await page.locator('.session').first().waitFor()
  assert.equal(await page.locator('.session').count(), 1)
  await openFirst()
  assert.equal(await page.evaluate(() => getSelection().toString()), phrase)
  await go('theme=dark')
  await chatList()
  await page.locator('.session').nth(1).click()
  await page.locator('.card').first().waitFor()
  assert.equal(await page.locator('mark').count(), 0)
  await click('返回')
  await openFirst()
  assert.equal(await page.locator('mark').count(), 5)
  assert.equal(await msg(1).locator('mark').innerText(), phrase)
  await click('摘录')
  await msg(0).locator('[aria-label="删除"]').click()
  await page.locator('dialog .danger').click()
  await count(4)
  failedWrite = true
  await click('手动摘录')
  await page.locator('dialog textarea').first().fill('<i>hello</i> 🌙')
  await click('保存')
  await page.locator('dialog .feedback.error').waitFor()
  assert.equal(await page.locator('dialog textarea').first().inputValue(), '<i>hello</i> 🌙')
  assert.equal(await page.locator('.saved').count(), 4)
  failedWrite = false
  await click('保存')
  await count(5)
  assert.equal(await page.locator('.message i').count(), 0)
  mode = 'empty'
  await go()
  await chatList()
  await page.getByText(/没有可读/).waitFor()
  mode = 'error'
  await click('刷新')
  await page.locator('main .error').waitFor()
  assert(!(await page.locator('body').textContent()).includes('opaque mock failure'))
  mode = 'normal'
  await go()
  await click('Bot 与 Home Chat')
  await page.locator('dialog input').fill('观星社')
  await page.locator('dialog input').press('Enter')
  await openFirst()
  assert.deepEqual(await page.locator('.breadcrumb strong').allTextContents(), ['Home Chat'])
  await go()
  await chatList()
  mode = 'hold'
  await page.locator('.session').first().click()
  await click('取消')
  mode = 'normal'
  await page.locator('.session').nth(2).click()
  await page.locator('.card').first().waitFor()
  release()
  assert((await page.locator('.breadcrumb strong').textContent()).includes('读书'))
  mode = 'long'
  await go('lang=en&theme=dark')
  await click('Choose a local chat')
  await openFirst()
  await click('Load earlier · latest 50')
  await click('Load earlier · latest 100')
  await page.waitForFunction(() => document.querySelectorAll('article').length === 66)
  await check(320, 740, 'dark', 'english-320')
  assert.deepEqual(errors, [])
  console.log('PASS · 320/640 px · light/dark · selection, pair, line, star, edit, search, export, cancel, failure, reopen, paging · 5 saved')

  const failures = []
  const markdown = 'Markdown  ·  .md', html = '彩色 HTML  ·  .html'
  const viewer = await browser.newPage({ javaScriptEnabled: false })
  await viewer.route('**/*', route => { errors.push('external export resource'); return route.abort() })
  async function readBack(name, format) {
    // Only bytes actually passed by the panel to the mock native save dialog.
    const file = files.at(-1)
    const web = format === html
    const suffix = web ? '.html' : '.md'
    assert(file.suggestedName.endsWith(suffix))
    assert.equal(file.mimeType, web ? 'text/html' : 'text/markdown')
    const path = exportsDir + '/' + name + suffix
    await writeFile(path, file.data, 'utf8')
    const data = await readFile(path, 'utf8')
    assert.equal(data, file.data)
    if (web) {
      await viewer.setContent(data)
      assert.equal(await viewer.locator('script, link, a, img, iframe, object, [src], [href]').count(), 0)
    }
    return data
  }
  function verify(name, ok) {
    console.log((ok ? 'PASS' : 'FAIL') + ' · ' + name)
    if (!ok) failures.push(name)
  }
  async function reset(rows) {
    mode = 'normal'
    transcript = rows
    store.clear()
    worker = service(host, execute)
    await go()
    await chatList()
    await openFirst()
  }
  const saved = () => [...store.values()].flat()
  async function selectPart(i, text) {
    await msg(i).locator('.message').evaluate((el, text) => {
      const node = el.firstChild
      const start = node.data.indexOf(text)
      getSelection().setBaseAndExtent(node, start, node, start + text.length)
    }, text)
    await msg(i).locator('.selection-hint').waitFor()
  }
  async function refreshCollection() {
    const old = await msg(0).elementHandle()
    await page.evaluate(() => window.reloadCollection())
    await old.waitForElementState('hidden')
    await page.locator('article').first().waitFor()
  }
  await reset([assistant('不应保存的前文' + phrase + '不应保存的后文')])
  await selectPart(0, phrase)
  failedWrite = true
  await color(0, 'mint')
  await page.locator('#notice.error').waitFor()
  assert.equal(saved().length, 0)
  failedWrite = false
  await page.evaluate(() => { getSelection().removeAllRanges(); document.activeElement?.blur() })
  await refreshCollection()
  const visible = await msg(0).locator('.selection-hint').isVisible()
  const preview = await msg(0).locator('.selection-preview').allTextContents()
  if (visible) await page.screenshot({ path: shots + '/retry-320.png' })
  await color(0, 'mint')
  await count(1)
  const retried = saved()[0].parts[0]
  console.log('Retry · visible scope', visible, 'expected length', phrase.length, 'stored length', retried.text.length)
  verify('retry after failed selection write, blur and reload keeps exactly the selected text',
    visible && preview[0] === phrase && retried.text === phrase && retried.start === '不应保存的前文'.length)

  await reset(dialogue)
  await selectPart(0, '第一次')
  await refreshCollection()
  await color(0, 'sky')
  await count(1)
  verify('notification between selection and swatch keeps the exact range', saved()[0].parts[0].text === '第一次')

  await reset([assistant('公开的合成摘录')])
  await msg(0).locator('[aria-label="添加备注或编辑"]').click()
  const source = page.locator('dialog input'), note = page.locator('dialog textarea')
  await source.fill('合成旧来源')
  await note.fill('合成旧备注')
  await click('保存')
  await count(1)
  await click('摘录')
  for (const format of [markdown, html]) {
    await page.locator('.saved [aria-label="编辑摘录"]').click()
    await source.fill('')
    await note.fill('')
    await page.locator('dialog [aria-label="导出"]').click()
    await click(format)
    await page.getByText('已导出', { exact: true }).waitFor()
    const doc = await readBack('cleared', format)
    verify(format + ' excludes cleared note and source without overwriting storage',
      !doc.includes('合成旧备注') && !doc.includes('合成旧来源') && doc.includes('公开的合成摘录') &&
      saved()[0].note === '合成旧备注' && saved()[0].source === '合成旧来源')
    if (await page.locator('dialog').isVisible()) await click('取消')
  }

  await reset(Array.from({ length: 20 }, () => assistant('完全相同的回复')))
  await color(19, 'sky')
  await count(1)
  await click('返回')
  transcript.push(assistant('完全相同的回复'))
  await openFirst()
  verify('identical reply appended to a full 20-entry tail never inherits a highlight',
    await page.locator('mark').count() === 0 && saved().length === 1)
  await click('摘录')
  await click('看原文')
  verify('show in chat refuses an ambiguous identical reply', await page.locator('dialog').isVisible())

  const round = name => [user('Edit ' + name), ...Array(19).fill({ kind: 'tool' }), assistant('Done.')]
  await reset(round('BLUE'))
  await color(0, 'mint')
  await count(1)
  transcript.push(...round('RED'))
  await click('查看更早记录 · 最近 50 条')
  await msg(3).waitFor()
  verify('20 to 50 with 19 tools per turn and stale list refuses a new identical answer',
    await page.locator('mark').count() === 0 && await page.getByText(/范围或版本/).isVisible())
  await click('摘录')
  await click('看原文')
  verify('ambiguous Done stays in Saved and cannot jump to the new answer',
    await page.locator('dialog').isVisible() && saved()[0].parts[0].text === 'Done.')

  await reset([assistant('移除内容'), assistant('仅保留此项')])
  await color(0, 'sky')
  await count(1)
  const old = saved()[0]
  const deleting = Promise.withResolvers(), resume = Promise.withResolvers()
  onDelete = () => { deleting.resolve(); return resume.promise }
  broadcast = true
  const removal = otherPanel({ op: 'remove', id: old.id, previous: old.rev })
  await deleting.promise
  await color(1, 'mint')
  resume.resolve()
  assert.equal((await removal).op, 'remove')
  await page.waitForFunction(() => document.querySelector('article:last-of-type mark.mint'))
  await Promise.all(notices)
  await click('摘录')
  const bulk = () => page.locator('main > .row').first().locator('button').last().click()
  await bulk()
  await click('Markdown  ·  .md')
  await page.getByText('已导出', { exact: true }).waitFor()
  const reconciled = await readBack('latest', markdown)
  verify('deletion and add notifications before write acknowledgement reconcile both list and export',
    await page.locator('.saved').count() === 1 && saved().length === 1 &&
    !reconciled.includes('移除内容') && reconciled.includes('仅保留此项'))
  broadcast = false
  onDelete = undefined

  await reset(dialogue)
  await click('手动摘录')
  await page.locator('dialog textarea').first().fill('合成草稿')
  await source.fill('合成草稿来源')
  failedWrite = failedRead = true
  await click('保存')
  await page.getByText('摘录暂不可用', { exact: true }).waitFor()
  failedWrite = failedRead = false
  const beforeRetry = await page.evaluate(() => Date.now())
  await click('保存')
  await page.locator('dialog').waitFor({ state: 'hidden', timeout: 1500 }).catch(() => {})
  verify('paste draft retries in place after both write and reload failed',
    saved()[0]?.parts[0].text === '合成草稿' && saved()[0]?.source === '合成草稿来源')
  assert.deepEqual(errors, [])
  assert.deepEqual(failures, [])
  assert(saved()[0].at > beforeRetry)
  const initialTime = saved()[0].at
  await page.locator('.saved [aria-label="编辑摘录"]').click()
  await note.fill('合成备注')
  await click('保存')
  await page.locator('dialog').waitFor({ state: 'hidden' })
  assert.equal(saved()[0].at, initialTime)
  await bulk()
  await click(html)
  await page.locator('dialog').waitFor({ state: 'hidden' })
  assert(files.at(-1).data.includes(new Date(initialTime).toISOString()))
  console.log('PASS · successful submission time survives edits and export')

  await reset([assistant('不导出的相邻消息'), assistant('清空备注的摘录')])
  await color(0, 'sky')
  await count(1)
  await msg(1).locator('[aria-label="添加备注或编辑"]').click()
  await source.fill('合成旧来源')
  await note.fill('合成旧备注')
  await click('保存')
  await count(2)
  await click('摘录')
  await msg(0).locator('[aria-label="编辑摘录"]').click()
  await source.fill('合成公开来源')
  await note.fill('')
  await page.locator('dialog .rose').click()
  const openDraftExport = () => page.locator('dialog [aria-label="导出"]').click()
  for (const format of [markdown, html]) {
    await openDraftExport()
    await click(format)
    await page.getByRole('button', { name: format }).waitFor({ state: 'hidden' })
    const data = await readBack('draft', format)
    assert(data.includes('合成公开来源') && data.includes('樱花粉') && data.includes('清空备注的摘录'))
    assert(!/合成旧|相邻消息|<aside>|\*\*备注/.test(data))
    assert.equal(await source.inputValue(), '合成公开来源')
    assert.equal(await note.inputValue(), '')
    assert(saved().some(c => c.note === '合成旧备注' && c.source === '合成旧来源'))
  }
  console.log('PASS · draft source, cleared note and pending color in both formats, editor preserved')

  const blocked = async format => {
    const before = files.length
    await click(format)
    await page.locator('dialog .feedback.error').waitFor()
    assert.equal(files.length, before)
  }
  const original = saved().find(c => c.note === '合成旧备注')
  const update = { ...original, note: '别处更新', rev: randomUUID() }
  await openDraftExport()
  assert.equal((await otherPanel({ op: 'put', clip: update, previous: original.rev })).op, 'put')
  await blocked(html)
  assert.equal(await source.inputValue(), '合成公开来源')
  assert.equal(await note.inputValue(), '')
  await click('取消')
  await page.getByText('别处更新', { exact: true }).waitFor()
  await bulk()
  failedRead = true
  await blocked(markdown)
  await page.getByText('摘录暂不可用', { exact: true }).waitFor()
  failedRead = false
  await click('关闭')
  await click('刷新')
  await page.getByText('摘录暂不可用', { exact: true }).waitFor({ state: 'hidden' })
  await bulk()
  const revised = { ...update, color: 'rose', rev: randomUUID() }
  assert.equal((await otherPanel({ op: 'put', clip: revised, previous: update.rev })).op, 'put')
  await blocked(html)
  await click('关闭')
  await page.locator('.saved .dot.rose').waitFor()
  await bulk()
  assert.equal((await otherPanel({ op: 'remove', id: revised.id, previous: revised.rev })).op, 'remove')
  await blocked(markdown)
  await click('关闭')
  await page.waitForFunction(() => document.querySelectorAll('.saved').length === 1)
  console.log('PASS · stale drafts, read errors, version changes and deletes without notifications block saveAs')

  await reset([assistant('移除内容'), assistant('仅保留此项'), assistant('筛选范围外')])
  for (const [i, name] of ['sky', 'sky', 'rose'].entries()) {
    await color(i, name)
    await count(i + 1)
  }
  await click('摘录')
  await page.locator('.filters .sky').click()
  await page.locator('input[type=search]').fill('仅保留')
  await bulk()
  const added = { ...saved()[1], id: randomUUID(), rev: randomUUID(), session: null,
    parts: [{ role: 'text', text: '仅保留 · 后来新增', anchor: null, start: 0 }] }
  assert.equal((await otherPanel({ op: 'put', clip: added, previous: null })).op, 'put')
  await click(html)
  await page.locator('dialog').waitFor({ state: 'hidden' })
  const narrowed = await readBack('latest', html)
  assert(narrowed.includes('仅保留此项') && !/移除内容|后来新增|筛选范围外/.test(narrowed))
  assert.equal(await viewer.locator('article').count(), 1)
  // Simulate a filter update while the format chooser is open.
  await bulk()
  await page.locator('input[type=search]').evaluate(el => {
    el.value = '移除内容'
    el.dispatchEvent(new Event('input'))
  })
  await blocked(markdown)
  await click('关闭')
  console.log('PASS · rechecks active filters, excludes newly matching records and all removed content')

  await reset([assistant('前文' + phrase + '后文')])
  await selectPart(0, phrase)
  await msg(0).locator('.swatch.mint').dblclick()
  await count(1)
  await refreshCollection()
  assert.equal(saved().length, 1)
  assert.equal(saved()[0].parts[0].text, phrase)
  assert.equal(saved()[0].color, 'mint')
  await reset([assistant('前文' + phrase + '后文')])
  await selectPart(0, phrase)
  const writing = Promise.withResolvers(), finish = Promise.withResolvers()
  onWrite = () => { writing.resolve(); return finish.promise }
  await msg(0).locator('.swatch.mint').dblclick()
  await writing.promise
  await color(0, 'sky')
  await click('返回')
  await page.locator('.session').nth(1).click()
  await msg(0).waitFor()
  finish.resolve()
  await count(1)
  onWrite = undefined
  assert.equal(saved().length, 1)
  assert.equal(saved()[0].parts[0].text, phrase)
  assert.equal(saved()[0].color, 'mint')
  assert.equal(await page.locator('mark').count(), 0)
  await click('返回')
  await openFirst()
  assert.equal(await msg(0).locator('mark').textContent(), phrase)
  console.log('PASS · in-flight save, rapid clicks and same-name session switch cannot broaden or redirect the write')

  await reset(round('BLUE'))
  await selectPart(0, 'Done')
  transcript.push(...round('RED'))
  await click('查看更早记录 · 最近 50 条')
  await page.locator('.lost-scope').waitFor()
  await color(3, 'mint')
  await page.locator('#notice.error').waitFor()
  assert.equal(saved().length, 0)
  await click('取消选区')
  await color(3, 'mint')
  await count(1)
  assert.equal(saved()[0].parts[0].text, 'Done.')
  console.log('PASS · uncertain selection after a wider read blocks saving until explicit dismissal')

  await reset(dialogue)
  await go()
  await click('Bot 与 Home Chat')
  await page.locator('dialog input').fill('测试别名')
  await click('列出会话')
  await page.locator('.session').first().waitFor()
  assert.equal(await page.locator('.breadcrumb strong').textContent(), bots.bot)
  await openFirst()
  await color(0, 'lemon')
  await count(1)
  assert.equal(saved()[0].source, 'Home Chat · ' + bots.bot)
  console.log('PASS · synthetic bot alias never overrides the validated CLI name')

  const fence = String.fromCharCode(96).repeat(240)
  const long = code + '\n\n' + fence + '\n' + 'const 星 = "🌙 & <星>";\n'.repeat(1400) + '\n' + fence
  assert(Buffer.byteLength(long) > 35000 && Buffer.byteLength(long) < 46000)
  await reset([assistant(long), assistant('相邻未选内容')])
  await msg(0).locator('[aria-label="添加备注或编辑"]').click()
  await source.fill('合成示例 · 代码')
  await note.fill('仅保留所选代码')
  await page.locator('dialog .mint').click()
  await click('保存')
  await count(1)
  await click('摘录')
  for (const format of [markdown, html]) {
    await msg(0).locator('[aria-label="导出"]').click()
    await click(format)
    await page.locator('dialog').waitFor({ state: 'hidden' })
    const data = await readBack('long-code', format)
    assert(data.includes('合成示例 · 代码') && data.includes('薄荷绿') && data.includes('仅保留所选代码'))
    assert(!data.includes('相邻未选内容'))
    if (format === markdown) assert(data.includes(long) && data.includes(fence + String.fromCharCode(96) + 'text'))
    else {
      assert.equal(await viewer.locator('article.mint mark').textContent(), long)
      assert.equal(await viewer.locator('mark').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(185, 241, 215)')
    }
  }
  console.log('PASS · UTF-8 code bytes', Buffer.byteLength(long), '· 240 ticks · both payloads read back · offline HTML text and color')
  await viewer.close()

  // Hold the real worker's storage promise open while a user tries to keep editing.
  for (const lang of ['zh', 'en']) {
    const en = lang === 'en'
    store.clear()
    worker = service(host, execute)
    await go(en ? 'lang=en&theme=dark' : '')
    await page.setViewportSize({ width: 320, height: 710 })
    await page.locator('.intro').getByRole('button', { name: en ? 'Paste excerpt' : '手动摘录' }).click()
    const form = page.locator('dialog')
    const raw = form.locator('textarea').first()
    const memo = form.locator('textarea').last()
    const submit = en ? 'Save' : '保存'
    const bodyText = en ? 'First draft 🌙\n合成样例' : '第一版 🌙\nSynthetic'
    await raw.fill(bodyText)
    async function slowSave(editing, fail) {
      const phase = editing ? 'edit' : 'create'
      const entered = Promise.withResolvers(), releaseWrite = Promise.withResolvers()
      let attempts = 0
      onWrite = () => { attempts++; entered.resolve(); return releaseWrite.promise }
      const firstSource = phase + ' · 合成来源'
      const firstNote = en ? 'Draft note · ' + phase : '合成备注 · ' + phase
      await source.fill(firstSource)
      await memo.fill(firstNote)
      await click(submit)
      await entered.promise
      const locked = await form.locator('input:enabled, textarea:enabled, button:enabled').count() === 0
      const busy = await form.locator('.feedback').textContent() === (en ? 'Saving…' : '正在保存…')
      if (!locked && !fail) {
        if (!editing) await raw.fill('第二版 · Second draft')
        await source.fill('第二版来源 · Second source')
        await memo.fill('第二版备注 · Second note')
        await click(submit)
      } else if (locked) {
        await page.keyboard.press('Escape')
        assert(await form.isVisible())
        assert(await form.locator('.feedback').isVisible())
        assert(await form.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
        if (!editing && !fail) await page.screenshot({ path: shots + '/saving-' + lang + '-320.png' })
      }
      failedWrite = failedRead = fail
      releaseWrite.resolve()
      if (fail) {
        await page.getByText(en ? 'Collection unavailable' : '摘录暂不可用', { exact: true }).waitFor()
        assert.equal(await source.inputValue(), firstSource)
        assert.equal(await memo.inputValue(), firstNote)
        if (!editing) assert.equal(await raw.inputValue(), bodyText)
        assert.equal(await form.locator(':disabled').count(), 0)
        assert(await form.locator('.feedback.error').isVisible())
        assert.equal(saved().length, editing ? 1 : 0)
      } else {
        await form.waitFor({ state: 'hidden' })
        assert.equal(saved().length, 1)
        const item = saved()[0]
        assert.equal(item.parts[0].text, bodyText)
        assert.equal(item.source, firstSource)
        assert.equal(item.note, firstNote)
        console.log(lang, phase, 'accepted input after submit', !locked, 'closed with first version', true)
      }
      verify(lang + ' slow ' + phase + (fail ? ' recovers after write and read failure' : ' commits once'), locked && busy && attempts === 1)
      failedRead = failedWrite = false
      onWrite = undefined
    }
    await slowSave(false, true)
    await slowSave(false, false)
    const created = saved()[0]
    await msg(0).getByRole('button', { name: en ? 'Edit excerpt' : '编辑摘录' }).click()
    await slowSave(true, true)
    assert.deepEqual(saved(), [created])
    await slowSave(true, false)
    assert.equal(saved()[0].id, created.id)
    assert.notEqual(saved()[0].rev, created.rev)
  }
  assert.deepEqual(failures, [])
  assert.deepEqual(errors, [])
} finally {
  if (errors.length) console.error(errors)
  await browser.close()
}
