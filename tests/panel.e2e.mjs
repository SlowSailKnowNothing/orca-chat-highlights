// Offline Chromium integration, Node 24+. Every document and module is fulfilled from this project.
// The real panel talks to the real worker service. Only the host, disk and CLI are test doubles.
import { strict as assert } from 'node:assert'
import { createRequire } from 'node:module'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { service } from '../src/worker.ts'
import { dialogue, sample, phrase, title, response, bots, code, user, assistant } from './fixtures.ts'
const require = createRequire(import.meta.url)
const ts = require(process.env.TYPESCRIPT || 'typescript')
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core')
const shots = '.orca/shots'
await mkdir(shots, { recursive: true })

const browser = await chromium.launch({ channel: 'chrome', args: ['--disable-background-networking', '--disable-gpu', '--window-size=1600,1200'] })
const errors = []
try {
  const context = await browser.newContext({ viewport: { width: 800, height: 900 }, deviceScaleFactor: 2,
    timezoneId: 'Asia/Shanghai', serviceWorkers: 'block', locale: 'zh-CN' })
  const page = await context.newPage()
  page.setDefaultTimeout(3500)
  const calls = [], files = []
  let failedWrite = false
  const store = new Map()
  let mode = 'normal'
  let release
  const host = {
    storage: {
      get: async key => structuredClone(store.get(key) || null),
      keys: async () => [...store.keys()],
      set: async (key, data) => {
        if (failedWrite) throw Error('mock failure')
        store.set(key, structuredClone(data))
      },
      delete: async key => store.delete(key)
    },
    panels: { post: () => {} }
  }
  const execute = async action => {
    calls.push(action.op)
    if (mode === 'error') throw Error('opaque mock failure')
    if (action.op === 'list') return action.bot ? bots : mode === 'empty' ? { agents: [], truncated: false } : sample
    if (mode === 'hold') await new Promise(resolve => { release = resolve })
    const long = Array.from({ length: 58 }, (_, i) => i % 2 ? assistant('重复内容') : user('问题 ' + i))
    const rows = mode === 'long' ? long.concat(dialogue) : dialogue
    return response(rows.slice(-action.limit), action.id, rows.length > action.limit)
  }
  let worker = service(host, execute)
  await page.exposeFunction('requestWorker', input => worker(input, {
    signal: new AbortController().signal,
    panel: { surface: 'panel', id: 'offline', contributionId: 'chat-highlights' }
  }))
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
      plugin: { request: (_, input) => window.requestWorker(input), on: () => {} },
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
} finally {
  if (errors.length) console.error(errors)
  await browser.close()
}
