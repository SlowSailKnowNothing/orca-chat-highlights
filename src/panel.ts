import { bytes, clipBudget, Problem, validBot, validClip, uuid } from './protocol.ts'
import type { Chat, Clip, Color, Limit, Message, Part, Reply } from './protocol.ts'
import { belongs, excerpt, extendsPage, paragraphs, question, runs, sameParts, search } from './model.ts'
import { collection, describe, request } from './bridge.ts'
import { colorName, html, markdown, roleName } from './export.ts'
import { button, date, el, field, icon, palette, row, t, zh } from './ui.ts'
import { fromSelection, selectText } from './selection.ts'

const header = document.querySelector('header')!
const main = document.querySelector('main')!
const dialog = document.querySelector('dialog')!
const notice = document.querySelector<HTMLElement>('#notice')!
document.documentElement.lang = zh ? 'zh-CN' : 'en'

let view: 'chats' | 'saved' = 'chats'
let clips: Clip[] = []
let storageReady = false
let writing = false
let exporting = false
let notifications = 0
let synced = 0
let refreshing = 0
let pending: AbortController | undefined
let timer = 0
let list: Extract<Reply, { op: 'list' }> | undefined
let chat: Chat | undefined
let page: Extract<Reply, { op: 'read' }> | undefined
let currentLimit: Limit = 20
let bot = ''
let listQuery = ''
let query = ''
let tint: Color | null = null
let stars = false
let readError = ''
let selected: { part: Part, session: string } | undefined
let visibleCount = 30
let locating: Clip | undefined

const cancelText = t('取消', 'Cancel')
const saveText = t('保存', 'Save')
const starText = t('星标', 'Star')
const pasteText = t('手动摘录', 'Paste excerpt')
const sourceText = t('来源', 'Source')
const noteText = t('备注', 'Note')
const exportText = t('导出', 'Export')
const editText = t('编辑摘录', 'Edit excerpt')
const removeText = t('删除', 'Delete')
const refreshText = t('刷新', 'Refresh')
const savedText = t('摘录', 'Saved')
const clipTooLong = t('单条摘录限 48 KiB，请缩短内容或划选其中一段。', '48 KiB per excerpt. Shorten it or select a passage.')
const titleOf = (c: Chat) => c.title || (c.home ? 'Home Chat' : t('未命名会话', 'Untitled chat'))
const small = (text: string) => el('p', 'hint', text)
const grow = () => el('span', 'grow')

function tell(message: string, error = false) {
  clearTimeout(timer)
  const box = dialog.open ? dialog.querySelector<HTMLElement>('.feedback')! : notice
  box.textContent = message
  box.hidden = false
  box.classList.toggle('error', error)
  if (box === notice) timer = window.setTimeout(() => { notice.hidden = true }, error ? 6200 : 2300)
}
function modal(title: string) {
  notice.hidden = true
  const h = el('h2', '', title)
  h.id = 'dialog-title'
  const close = button(t('关闭', 'Close'), () => dialog.close(), 'close')
  const body = el('div', 'form')
  const feedback = el('div', 'feedback')
  feedback.setAttribute('role', 'alert')
  feedback.hidden = true
  dialog.replaceChildren(row(h, grow(), close), body, feedback)
  if (!dialog.open) dialog.showModal()
  dialog.scrollTop = 0
  return body
}
dialog.addEventListener('close', () => {
  if (!dialog.open) dialog.replaceChildren()
})

function info() {
  const body = modal(t('使用与隐私', 'Usage & privacy'))
  body.append(
    el('p', '', t('选择会话后，点颜色保存整条消息。也可以先拖选文字或点分段图标，再点颜色。点击高亮可改色、加备注或取消。', 'Choose a chat. Pick a color for a whole message, or select text or a line first. Click a highlight to edit or remove it.')),
    el('p', '', t('标记只显示在本面板。会话版本变化后，旧摘录仍在「摘录」里，但不会自动贴到新消息。', 'Marks appear only in this panel. When a chat changes, old excerpts stay in Saved without being applied to a new version.')),
    el('p', '', t('完整访问权限 · 本地程序以你的账户运行。仅在你操作时，通过 macOS 版 Orca CLI 列出本机聊天，丢弃预览，读取你选中的会话，最多最近 100 条记录。', 'Full access · A local program runs as you. On request it uses the macOS Orca CLI to list local chats, drops previews and reads up to 100 recent entries in the chat you choose.')),
    el('p', '', t('只有主动保存的摘录、来源、备注及定位信息写入插件私有存储。没有联网、统计或后台扫描。导出时请核对内容和保存位置。', 'Only chosen excerpts, sources, notes and anchors are kept in plugin storage. No network, analytics or background scan. Check the content and destination when exporting.'))
  )
}

async function reload() {
  const generation = ++refreshing
  const started = notifications
  try {
    const loaded = await collection()
    if (generation !== refreshing) return
    clips = loaded
    synced = started
    storageReady = true
  } catch (e) {
    if (generation !== refreshing) return
    storageReady = false
    tell(describe(e), true)
  }
  draw(true)
}

// A successful write closes this editor. Do not accept edits after its snapshot
// was submitted, or let Escape dismiss the only copy of a draft on failure.
function lockEditor() {
  const focus = document.activeElement
  const controls = dialog.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLButtonElement>(
    'input:enabled, textarea:enabled, button:enabled')
  dialog.setAttribute('closedby', 'none')
  controls.forEach(control => { control.disabled = true })
  tell(t('正在保存…', 'Saving…'))
  dialog.querySelector('.feedback')?.scrollIntoView({ block: 'nearest' })
  return () => {
    dialog.removeAttribute('closedby')
    controls.forEach(control => { control.disabled = false })
    if (dialog.open && focus instanceof HTMLElement && dialog.contains(focus)) focus.focus({ preventScroll: true })
  }
}

async function change(action: { op: 'put', clip: Clip, previous: string | null } |
  { op: 'remove', id: string, previous: string }, message: string, onDone?: () => void) {
  if (writing || exporting) {
    tell(t('请等待当前操作完成。', 'Wait for the current action to finish.'), true)
    return
  }
  if (action.op === 'put' && !validClip(action.clip as unknown)) {
    tell(bytes(action.clip) > clipBudget || action.clip.parts.length > 12 ? clipTooLong :
      t('内容无效，请重新选择。', 'Invalid content. Select again.'), true)
    return
  }
  writing = true
  ++refreshing
  const currentModal = dialog.firstElementChild
  const unlock = dialog.open && action.op === 'put' ? lockEditor() : undefined
  let failed = false
  try {
    if (!storageReady) {
      await reload()
      if (!storageReady || currentModal !== dialog.firstElementChild) return
    }
    await request(action)
    const id = action.op === 'put' ? action.clip.id : action.id
    clips = clips.filter(c => c.id !== id)
    if (action.op === 'put') clips.push(action.clip)
    clips.sort((a, b) => b.at - a.at)
    if (currentModal && dialog.open && dialog.firstElementChild === currentModal) {
      dialog.close()
      onDone?.()
    }
    if (selected && action.op === 'put' && selected.session === action.clip.session &&
        sameParts([selected.part], action.clip.parts)) clearSelection()
    draw(true)
    tell(message)
  } catch (e) {
    tell(describe(e), true)
    failed = true
  } finally {
    unlock?.()
    writing = false
    // This write and other panels' writes can both notify before our reply.
    if (failed || notifications !== synced) void reload()
  }
}
function put(c: Clip, after?: () => void) {
  const old = clips.find(x => x.id === c.id)
  if (old && c.rev !== old.rev) {
    tell(t('此摘录已更新，请重新打开。', 'This excerpt changed. Reopen it.'), true)
    return
  }
  const saved = c.session && c.session === chat?.session && (page?.limited || page?.shortened)
    ? t('已保存，标记仅在本次读取中定位。', 'Saved. Marks apply to this read only.')
    : t('已保存到摘录', 'Saved')
  void change({ op: 'put', clip: { ...c, at: c.rev ? c.at : Date.now(), rev: crypto.randomUUID() }, previous: c.rev || null },
    c.rev ? t('已更新', 'Updated') : saved, after)
}
function draft(parts: Part[], color: Color | null, star: boolean, context?: Chat): Clip {
  return {
    id: crypto.randomUUID(), rev: '', at: 0, parts, color, star,
    session: context?.session ?? null, note: '',
    source: context ? [titleOf(context), context.group].filter(Boolean).join(' · ') : ''
  }
}
function remove(c: Clip) {
  const body = modal(t('删除这条摘录？', 'Delete this excerpt?'))
  body.append(el('p', '', t('高亮和备注也会一起删除。原会话不受影响。', 'Its marks and note will also be removed. The original chat stays intact.')),
    el('div', 'preview', c.parts[0].text),
    row(grow(), button(cancelText, () => dialog.close()), button(removeText, () =>
      void change({ op: 'remove', id: c.id, previous: c.rev }, t('已删除', 'Deleted')), 'trash', 'danger', true)))
}
function starButton(active: boolean, toggle: () => void, label = starText) {
  const b = button(label, toggle, 'star', 'favorite')
  b.setAttribute('aria-pressed', String(active))
  b.onmousedown = e => e.preventDefault()
  return b
}
function edit(c: Clip, paste = false) {
  const body = modal(paste ? pasteText : c.rev ? editText : c.parts.length > 1 ?
    t('收藏问答', 'Save Q&A') : t('保存摘录', 'Save excerpt'))
  let color = c.color
  let star = c.star
  const raw = el('textarea')
  raw.rows = 5
  raw.maxLength = clipBudget
  if (paste) body.append(field(t('粘贴原文', 'Paste text'), raw))
  else {
    const preview = el('div', 'preview')
    for (const p of c.parts) preview.append(el('strong', '', roleName(p.role, zh)), el('p', '', p.text))
    body.append(preview)
  }
  const options = row()
  function choices() {
    options.replaceChildren(palette(color, picked => {
      color = color === picked ? null : picked
      choices()
      options.querySelector<HTMLButtonElement>('.' + picked)?.focus()
    }), el('span', 'muted', colorName(color, zh)), grow(), starButton(star, () => {
      star = !star
      choices()
      options.querySelector<HTMLButtonElement>('.favorite')?.focus()
    }))
  }
  choices()
  const source = el('input')
  source.value = c.source
  source.maxLength = 180
  source.placeholder = t('可选', 'Optional')
  const note = el('textarea')
  note.rows = 2
  note.value = c.note
  note.maxLength = 2000
  note.placeholder = t('写下想法…', 'Optional thoughts…')
  const current = () => ({ ...c, color, star, source: source.value.trim(), note: note.value })
  function save() {
    if (paste && !raw.value.trim()) {
      tell(t('请先粘贴文字。', 'Paste some text first.'), true)
      raw.focus()
      return
    }
    const parts = paste ? [{ role: 'text' as const, anchor: null, start: 0, text: raw.value }] : c.parts
    put({ ...current(), parts }, paste ? () => {
      view = 'saved'
      query = ''
      tint = null
      stars = false
      main.scrollTop = 0
    } : undefined)
  }
  const foot = row()
  const formats = el('div', 'form')
  formats.hidden = true
  if (c.rev) foot.append(button(removeText, () => remove(c), 'trash', 'danger'),
    button(exportText, () => {
      if (!formats.childElementCount) offerExport([c], { formats, current })
      formats.hidden = !formats.hidden
      if (!formats.hidden) formats.scrollIntoView({ block: 'nearest' })
    }, 'export'))
  foot.append(grow(), button(cancelText, () => dialog.close()), button(saveText, save, undefined, 'primary'))
  body.append(options, field(sourceText, source), field(noteText, note), foot, formats)
  if (paste) raw.focus()
  else note.focus({ preventScroll: true })
}
function paste() {
  edit(draft([], 'lemon', false), true)
}

function offerExport(items: Clip[], choice?: 'filtered' | { formats: HTMLElement, current: () => Clip }) {
  const editor = choice && choice !== 'filtered' ? choice : undefined
  const body = editor?.formats ?? modal(t('导出摘录', 'Export excerpts'))
  body.append(small(editor
    ? t('导出当前草稿，保留编辑框里的修改，不会改写已保存的摘录。', 'Export this draft without changing the saved excerpt. Your edits stay here.')
    : t('将保存 ' + items.length + ' 条摘录，包含来源、摘录时间和备注。', 'Save ' + items.length + ' excerpt(s) with sources, saved dates and notes.')))
  if (!orca.files?.saveAs) {
    body.append(small(t('请在 Orca 桌面版的隔离面板中导出。', 'Export requires an isolated Orca desktop panel.')))
    return
  }
  async function save(web: boolean) {
    if (exporting || writing) {
      tell(t('请等待当前操作完成。', 'Wait for the current action to finish.'), true)
      return
    }
    exporting = true
    const before = notifications
    const draft = editor?.current()
    let verified = false
    try {
      const latest = await collection(true)
      if (!dialog.open || !dialog.contains(body) || body.hidden) return
      const candidates = choice === 'filtered' ? search(latest, query, tint ?? '', stars) : latest
      const byId = new Map(candidates.map(c => [c.id, c]))
      // The user's original selection is an upper bound. Never add later matches.
      const checked = items.map(c => {
        const found = byId.get(c.id)
        if (!found || found.rev !== c.rev || found.source !== c.source || found.note !== c.note ||
            found.color !== c.color || found.star !== c.star || found.session !== c.session ||
            found.at !== c.at || !sameParts(found.parts, c.parts)) throw new Problem('conflict')
        return found
      })
      if (before !== notifications || !checked.length || (editor &&
        JSON.stringify(draft) !== JSON.stringify(editor.current()))) throw new Problem('conflict')
      if (draft && !validClip(draft)) throw new Problem('invalid')
      const output = draft ? [draft] : checked
      verified = true
      // Do not wait on another async operation between verification and saveAs.
      const result = await orca.files!.saveAs({
        suggestedName: 'chat-highlights-' + date(Date.now()).slice(0, 10) + (web ? '.html' : '.md'),
        mimeType: web ? 'text/html' : 'text/markdown',
        data: web ? html(output, zh) : markdown(output, zh)
      })
      if (editor) body.hidden = true
      else if (dialog.contains(body)) dialog.close()
      if (notifications === before) {
        ++refreshing
        synced = before
        clips = latest
        storageReady = true
        draw(true)
      }
      tell(result.status === 'saved' ? t('已导出', 'Exported') : t('已取消导出', 'Export cancelled'))
    } catch (e) {
      if (!verified) void reload()
      tell(verified ? t('导出失败，请检查桌面版保存权限后重试。', 'Export failed. Check desktop save access and retry.') : describe(e), true)
    } finally {
      exporting = false
    }
  }
  body.append(button('Markdown  ·  .md', () => void save(false), 'text', 'outline', true),
    button(t('彩色 HTML  ·  .html', 'Color HTML  ·  .html'), () => void save(true), 'nib', 'outline', true))
}

function stop() {
  pending?.abort()
  pending = undefined
}
function switchView(next: typeof view) {
  stop()
  if (!page) chat = undefined
  view = next
  draw()
}
function resetChats() {
  stop()
  list = undefined
  chat = undefined
  page = undefined
  listQuery = ''
  locating = undefined
  readError = ''
  draw()
}
async function browse(name: string, find?: Clip) {
  stop()
  view = 'chats'
  locating = find
  bot = name
  listQuery = ''
  readError = ''
  chat = undefined
  page = undefined
  list = undefined
  const controller = pending = new AbortController()
  draw()
  try {
    const result = await request({ op: 'list', bot }, controller.signal)
    if (controller === pending) list = result
  } catch (e) {
    if (controller === pending) readError = describe(e)
  } finally {
    if (controller === pending) {
      pending = undefined
      draw()
    }
  }
}
async function read(c: Chat, limit: Limit) {
  stop()
  readError = ''
  if (c.ticket !== chat?.ticket) page = undefined
  const oldPage = page
  const controller = pending = new AbortController()
  chat = c
  draw(true)
  const previous = main.querySelector<HTMLElement>('article')
  const top = previous?.getBoundingClientRect().top
  try {
    const next = await request({ op: 'read', ticket: c.ticket, limit }, controller.signal)
    if (controller !== pending) return
    if (oldPage && !extendsPage(oldPage.messages, next.messages)) {
      page = undefined
      readError = t('会话已变化，请刷新列表后重新打开。', 'Chat changed. Refresh the list and reopen it.')
    } else {
      page = next
      currentLimit = limit
    }
  } catch (e) {
    if (controller === pending) readError = describe(e)
  } finally {
    if (controller === pending) {
      pending = undefined
      draw()
      if (locating && locateLoaded(locating)) return
      if (readError || locating || main.querySelector('.unmatched, .lost-scope')) return
      if (page && oldPage && top !== undefined) {
        const first = main.querySelectorAll('article')[page.messages.length - oldPage.messages.length]
        if (first) main.scrollTop += first.getBoundingClientRect().top - top
      } else if (page && page.messages.length > 6) {
        const questions = main.querySelectorAll('article.user')
        const last = questions[questions.length - 1] || main.querySelector('article:last-of-type')
        last?.scrollIntoView({ block: 'start' })
      }
    }
  }
}
function askBot(find?: Clip) {
  const body = modal(t('本机 Bot 会话', 'Local bot chats'))
  const input = el('input')
  input.value = bot
  input.maxLength = 80
  const submit = () => {
    const name = input.value.trim()
    if (!validBot(name)) {
      tell(t('请输入有效的本机 Bot 名称。', 'Enter a valid local bot name.'), true)
      return
    }
    dialog.close()
    void browse(name, find)
  }
  input.onkeydown = event => {
    if (!event.isComposing && event.key === 'Enter') submit()
  }
  body.append(field(t('Bot 名称', 'Bot name'), input),
    small(t('只列出该 Bot 的 Home Chat 和开放的聊天。', 'Lists only Home Chat and open chats for this bot.')),
    button(t('列出会话', 'List chats'), submit, undefined, 'primary'))
  input.focus()
}

function start() {
  const intro = el('section', 'intro')
  const symbol = el('div', 'symbol')
  symbol.append(icon('nib'))
  intro.append(symbol, el('h2', '', t('从一段对话开始', 'Choose a conversation')),
    small(t('在面板中给整条消息或一段话划线，保存喜欢的问答。', 'Highlight a message or a passage in this panel, or keep a question with its answer.')),
    button(t('选择本机会话', 'Choose a local chat'), () => void browse(''), 'chat', 'primary', true),
    button(t('Bot 与 Home Chat', 'Bots & Home Chat'), () => askBot(), 'bot', 'outline', true),
    button(pasteText, paste, 'paste', 'link', true),
    small(t('点击后才列出会话。只保存你选中的内容。', 'Chats are listed only on request. Only your selections are saved.')))
  main.append(intro)
}

function searchBox(placeholder: string, value: string, set: (v: string) => void) {
  const input = el('input')
  input.type = 'search'
  input.setAttribute('aria-label', placeholder)
  input.placeholder = placeholder
  input.value = value
  input.oninput = () => set(input.value)
  const box = el('div', 'search')
  box.append(icon('search'), input)
  return box
}
function showList() {
  if (!list) return
  const chats = locating ? list.chats.filter(c => c.session === locating!.session) : list.chats
  if (locating) {
    main.append(small(chats.length
      ? t('找到来源会话，点击后读取并核对原文。', 'Select the source chat to load it and verify the excerpt.')
      : t('来源不在这份列表里。请返回重选或打开原会话后刷新。', 'Source missing. Try another list, or open the original chat and refresh.')))
    if (!chats.length) return
  }
  const rows = el('div', 'sessions')
  function filter() {
    rows.replaceChildren()
    const matches = chats.filter(c => (titleOf(c) + ' ' + c.group).toLowerCase().includes(listQuery.trim().toLowerCase()))
    if (!matches.length) rows.append(small(chats.length ? t('没有匹配的会话。', 'No matching chat.') :
      t('没有可读的本机聊天。请打开会话后刷新，或手动摘录。', 'No local chats available. Open a chat and refresh, or paste text.')))
    matches.forEach(c => {
      const label = titleOf(c)
      const summary = el('div', 'summary')
      const duplicate = chats.filter(x => x.title === c.title && x.group === c.group)
      const ordinal = duplicate.length > 1 ? ' · ' + (duplicate.indexOf(c) + 1) : ''
      summary.append(el('strong', '', label + ordinal), el('span', 'muted',
        [c.home && label !== 'Home Chat' ? 'Home Chat' : '', c.group, date(c.updated)].filter(Boolean).join(' · ')))
      const b = button(label + ordinal, () => void read(c, 20), c.home ? 'bot' : 'chat', 'session')
      b.append(summary, icon('next'))
      rows.append(b)
    })
  }
  main.append(searchBox(t('搜索会话名称', 'Search chats'), listQuery, text => { listQuery = text; filter() }))
  if (list.truncated) main.append(small(t('列表不完整，仅显示最近可用的会话。', 'Partial list. Showing recent available chats.')))
  main.append(rows)
  filter()
}
function roleBadge(role: Part['role']) {
  const badge = el('span', 'role ' + role)
  badge.append(icon(role), roleName(role, zh))
  return badge
}
function pickLine(m: Message) {
  const area = modal(t('选择一段，再点颜色', 'Choose a line, then a color'))
  const lines = paragraphs(m.text)
  let index = 0
  const more = button(t('更多段落', 'More lines'), fill)
  function fill() {
    more.remove()
    for (const [from, to] of lines.slice(index, index + 60)) {
      const line = el('button', 'line', m.text.slice(from, to))
      line.onclick = () => {
        const target = main.querySelector<HTMLElement>('article[data-anchor="' + m.anchor + '"] .message')
        if (!target) {
          tell(t('消息已变化，请重新选择。', 'Message changed. Select again.'), true)
          return
        }
        dialog.close()
        const toolbar = target.parentElement!.querySelector<HTMLElement>('.toolbar')!
        toolbar.scrollIntoView({ block: 'nearest' })
        toolbar.querySelector<HTMLButtonElement>('.swatch')?.focus({ preventScroll: true })
        selectText(target, from, to)
        updateSelection()
      }
      area.append(line)
    }
    index += 60
    if (index < lines.length) area.append(more)
  }
  fill()
}

// DOM ranges disappear on blur or re-render. Keep the exact, session-bound part
// until it is saved or explicitly dismissed. Never infer "whole" from a lost range.
function showSelection(native = false) {
  const old = main.querySelector<HTMLElement>('article.selected')
  const part = selected && selected.session === chat?.session ? selected.part : undefined
  const card = part && main.querySelector<HTMLElement>('article[data-anchor="' + part.anchor + '"]')
  if (old && old !== card) {
    old.classList.remove('selected')
    old.querySelector('.selection-preview')!.textContent = ''
  }
  if (card && part) {
    card.classList.add('selected')
    card.querySelector('.selection-preview')!.textContent = native ? '' : part.text
  }
}
function clearSelection() {
  selected = undefined
  getSelection()?.removeAllRanges()
  main.querySelector('.lost-scope')?.remove()
  showSelection()
}
function updateSelection() {
  if (dialog.open || !chat || !page || view !== 'chats') return
  const sel = getSelection()
  if (!sel || sel.isCollapsed) return showSelection()
  const card = sel.anchorNode?.parentElement?.closest<HTMLElement>('article[data-index]')
  if (!card || !main.contains(card)) return
  const body = card.querySelector<HTMLElement>('.message')!
  const m = page.messages[Number(card.dataset.index)]
  if (!m || m.anchor !== card.dataset.anchor) return
  const part = fromSelection(body, m)
  if (!part) return
  selected = { part, session: chat.session }
  main.querySelector('.lost-scope')?.remove()
  showSelection(true)
  return card
}
document.addEventListener('selectionchange', updateSelection)
document.addEventListener('pointerup', updateSelection)
window.addEventListener('blur', () => showSelection())
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !dialog.open) {
    if (selected || !getSelection()?.isCollapsed) clearSelection()
    else if (pending) cancelRead()
  }
})

function messageCard(c: Chat, m: Message, index: number, matched: Clip[]) {
  const card = el('article', 'card ' + m.role)
  card.dataset.index = String(index)
  card.dataset.anchor = m.anchor
  const message = el('div', 'message')
  message.tabIndex = 0
  message.dir = 'auto'
  if (m.text.includes('```')) message.classList.add('code')
  for (const run of runs(m, matched)) {
    const clip = run.clip
    if (!clip) message.append(document.createTextNode(run.text))
    else {
      const mark = el('mark', clip.color!, run.text)
      mark.tabIndex = 0
      mark.setAttribute('role', 'button')
      mark.title = colorName(clip.color, zh) + ' · ' + editText
      mark.onclick = () => { if (getSelection()?.isCollapsed) edit(clip) }
      mark.onkeydown = e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          edit(clip)
        }
      }
      message.append(mark)
    }
  }
  const find = (parts: Part[]) => matched.find(x => sameParts(x.parts, parts))
  const full = find([excerpt(m)!])
  function scope() {
    if (!card.isConnected || chat?.ticket !== c.ticket || view !== 'chats') return
    const selection = getSelection()
    if (selection && !selection.isCollapsed && updateSelection() !== card) {
      tell(t('请在同一条消息里划选，或先取消选区。', 'Select within one message, or clear your selection.'), true)
      return
    }
    if (!selected || selected.session !== c.session) return [excerpt(m)!]
    const p = selected.part
    if (p.anchor === m.anchor && p.role === m.role && p.text === m.text.slice(p.start, p.start + p.text.length)) return [p]
    tell(t('请先取消原选区，或在当前消息内重新划选。', 'Clear the previous selection or select in this message.'), true)
  }
  function annotate(color: Color | null) {
    const parts = scope()
    if (!parts) return
    const old = find(parts)
    if (!old) put(draft(parts, color, !color, c))
    else if (!color) put({ ...old, star: !old.star })
    else put({ ...old, color: color === old.color ? null : color })
  }
  const choices = palette(full?.color ?? null, color => annotate(color))
  const star = starButton(!!full?.star, () => annotate(null))
  const detail = button(t('添加备注或编辑', 'Add note or edit'), () => {
    const parts = scope()
    if (parts) edit(find(parts) ?? draft(parts, 'lemon', false, c))
  }, 'note')
  detail.onmousedown = e => e.preventDefault()
  const hint = button(t('取消选区', 'Clear selection'), clearSelection, undefined, 'selection-hint compact', false)
  hint.classList.remove('square')
  hint.append(t('选区 ×', 'Part ×'))
  const toolbar = row(roleBadge(m.role), hint, grow(), choices, star,
    button(t('按段选择', 'Select a line'), () => pickLine(m), 'lines'), detail)
  toolbar.classList.add('toolbar')
  toolbar.addEventListener('click', e => { if (e.detail > 1) e.stopPropagation() }, true)
  toolbar.onkeydown = e => { if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault() }
  const preview = el('div', 'selection-preview')
  preview.tabIndex = 0
  preview.setAttribute('role', 'region')
  preview.setAttribute('aria-label', t('将保存的选区', 'Selection to save'))
  card.append(toolbar, preview, message)
  const pair = question(page!.messages, index)
  const savedPair = pair.length ? find(pair) : undefined
  const marks = matched.filter(clip => clip.parts.some(p => p.anchor === m.anchor))
  const bottom = row()
  if (pair.length) {
    bottom.append(button(savedPair ? t('已收藏问答', 'Saved Q&A') : t('收藏问答', 'Save Q&A'), () => {
      if (pair.length > 12) {
        tell(t('这组问答超过 12 条，请分条保存。', 'More than 12 messages. Save them separately.'), true)
        return
      }
      edit(savedPair ?? draft(pair, 'lemon', true, c))
    }, savedPair ? 'tick' : 'pair', 'link compact', true))
  }
  if (marks.length) {
    bottom.append(grow(), button(t(marks.length + ' 条摘录', marks.length + ' saved'), () => {
      if (marks.length === 1) return edit(marks[0])
      const options = modal(savedText)
      for (const clip of marks) {
        options.append(button(colorName(clip.color, zh) + ' · ' + clip.parts[0].text.slice(0, 80),
          () => edit(clip), undefined, 'line'))
      }
    }, 'book', 'compact', true))
  }
  if (bottom.childElementCount) {
    bottom.classList.add('bottom')
    card.append(bottom)
  }
  return card
}
function cancelRead() {
  stop()
  if (!page) chat = undefined
  draw(true)
}
function showChats() {
  if (!list && !pending && !readError) return start()
  const head = row(button(t('返回', 'Back'), chat ? () => {
    stop()
    chat = undefined
    page = undefined
    readError = ''
    draw()
  } : resetChats, 'back'), el('strong', 'truncate', chat ? titleOf(chat) :
    (bot && (list?.chats[0]?.group || bot)) || t('本机会话', 'Local chats')), grow())
  head.classList.add('breadcrumb')
  if (!pending) head.append(button(refreshText, () => void browse(bot, locating), 'refresh'))
  main.append(head)
  if (pending) {
    const loading = row(el('span', 'muted', t('正在读取…', 'Loading…')), grow(), button(cancelText, cancelRead))
    loading.setAttribute('role', 'status')
    main.append(loading)
  }
  if (readError) main.append(el('p', 'error', readError))
  if (!chat) return showList()
  if (!page) return
  if (page.limited && currentLimit < 100 && !pending) {
    const next = currentLimit === 20 ? 50 : 100
    main.append(button(t('查看更早记录 · 最近 ' + next + ' 条', 'Load earlier · latest ' + next),
      () => void read(chat!, next), undefined, 'wide outline'))
  }
  if (page.limited && currentLimit === 100) main.append(small(t('CLI 最多返回最近 100 条记录，部分历史未显示。', 'The CLI only returns the latest 100 entries. Some history is unavailable.')))
  if (page.shortened) main.append(small(t('有内容被截断，已跳过不完整的消息。', 'Incomplete messages were skipped.')))
  if (page.limited || page.shortened) main.append(small(t('记录不完整，标记仅在本次读取中定位。摘录仍会保留。', 'Partial history. Marks apply to this read only. Saved excerpts are kept.')))
  const messages = page.messages
  const related = clips.filter(c => c.session === chat!.session)
  const matched = related.filter(c => belongs(c, chat!.session, messages))
  if (related.length > matched.length || (locating && !belongs(locating, chat.session, messages))) {
    main.append(el('p', 'hint unmatched', t('有摘录无法核实范围或版本，已保留在「摘录」，未在这里标记。', 'Some excerpts could not be verified against this page or version. They remain in Saved without marks here.')))
  }
  if (selected?.session === chat.session && !messages.some(m => m.anchor === selected!.part.anchor)) {
    const lost = row(small(t('原选区已失效，请取消后重选。', 'Selection expired. Clear it and select again.')),
      button(t('取消选区', 'Clear selection'), clearSelection))
    lost.classList.add('lost-scope')
    main.append(lost)
  }
  if (!messages.length) {
    main.append(small(t('这批记录没有可展示的对话文字。', 'No visible chat text in these entries.')))
    return
  }
  main.append(small(t('点颜色标记整条，或先划选文字。', 'Pick a color for a message or select text first.')))
  messages.forEach((m, i) => main.append(messageCard(chat!, m, i, matched)))
}

function locateLoaded(c: Clip) {
  if (!page || !chat || !belongs(c, chat.session, page.messages)) return false
  const index = page.messages.findIndex(m => m.anchor === c.parts[0].anchor)
  view = 'chats'
  locating = undefined
  draw()
  const card = main.querySelectorAll('article')[index]
  const target = card.querySelector<HTMLElement>('.message')!
  target.focus({ preventScroll: true })
  card.scrollIntoView({ block: 'start' })
  if (c.parts.length === 1 && c.parts[0].text !== page.messages[index].text) {
    const { start, text } = c.parts[0]
    selectText(target, start, start + text.length)
    const rect = getSelection()?.getRangeAt(0).getBoundingClientRect()
    if (rect && rect.top > main.getBoundingClientRect().bottom - 50) {
      main.scrollTop += rect.top - main.getBoundingClientRect().top - 60
    }
  }
  return true
}

function locate(c: Clip) {
  if (locateLoaded(c)) return
  const body = modal(t('查看上下文', 'Show in chat'))
  body.append(small(t('重新列出会话后，只显示与这条摘录对应的来源。选择后才会读取聊天。', 'List chats again to find the matching source. Select it to load its messages.')),
    button(t('选择本机会话', 'Choose a local chat'), () => {
      dialog.close()
      void browse('', c)
    }, 'chat', 'primary', true),
    button(t('Bot 与 Home Chat', 'Bots & Home Chat'), () => askBot(c), 'bot', 'outline', true))
}

function savedCard(c: Clip) {
  const card = el('article', 'card saved')
  const head = row(el('span', 'dot ' + (c.color ?? 'none')), el('time', 'muted', date(c.at)), grow(),
    starButton(c.star, () => put({ ...c, star: !c.star })),
    button(editText, () => edit(c), 'note'), button(exportText, () => offerExport([c]), 'export'),
    button(removeText, () => remove(c), 'trash', 'danger'))
  head.firstElementChild!.setAttribute('title', colorName(c.color, zh))
  card.append(head)
  for (const p of c.parts) {
    const quote = el('div', 'message')
    quote.dir = 'auto'
    if (p.text.includes('```')) quote.classList.add('code')
    if (p.role !== 'text') quote.append(roleBadge(p.role))
    quote.append(el(c.color ? 'mark' : 'span', c.color ?? '', p.text))
    card.append(quote)
  }
  if (c.note) card.append(el('p', 'annotation', c.note))
  if (c.source || c.session) {
    const source = row(icon('chat'), el('span', 'truncate', c.source || sourceText))
    source.classList.add('source')
    source.title = c.source
    if (c.session) source.append(grow(), button(t('看原文', 'In chat'), () => locate(c), 'next', 'compact link', true))
    card.append(source)
  }
  return card
}

function showSaved() {
  if (!clips.length) {
    const empty = el('div', 'intro')
    empty.append(icon('book'), el('h2', '', t('还没有摘录', 'No excerpts yet')),
      small(t('给消息划线或加星标，就能在这里找到它。', 'Highlight or star a message to keep it here.')),
      button(t('查看会话', 'View chats'), () => switchView('chats'), 'chat', 'primary', true))
    main.append(empty)
    return
  }
  const results = el('section', 'results')
  const count = el('span', 'muted')
  let filtered: Clip[] = []
  const download = button(exportText, () => offerExport(filtered, 'filtered'), 'export', 'outline', true)
  const controls = row(searchBox(t('搜索原文、来源或备注', 'Search text, source, notes'), query, text => {
    query = text
    visibleCount = 30
    filter()
  }), download)
  const filters = row()
  function filter() {
    filtered = search(clips, query, tint ?? '', stars)
    count.textContent = t(filtered.length + ' 条', String(filtered.length))
    download.disabled = !filtered.length
    results.replaceChildren()
    if (!filtered.length) results.append(small(t('没有匹配的摘录。', 'No matching excerpts.')))
    for (const clip of filtered.slice(0, visibleCount)) results.append(savedCard(clip))
    if (filtered.length > visibleCount) {
      results.append(button(t('显示更多', 'Show more'), () => { visibleCount += 30; filter() }, undefined, 'wide'))
    }
  }
  function redrawFilters() {
    const all = button(t('全部', 'All'), () => { stars = false; tint = null; redrawFilters() }, undefined, 'compact')
    all.setAttribute('aria-pressed', String(!stars && !tint))
    const starred = starButton(stars, () => { stars = !stars; redrawFilters() }, t('只看星标', 'Starred only'))
    const picker = palette(tint, color => { tint = tint === color ? null : color; redrawFilters() })
    const focus = Array.from(filters.querySelectorAll('button')).indexOf(document.activeElement as HTMLButtonElement)
    filters.replaceChildren(all, picker, starred, grow(), count)
    if (focus >= 0) filters.querySelectorAll('button')[focus]?.focus()
    visibleCount = 30
    filter()
  }
  filters.classList.add('filters')
  redrawFilters()
  main.append(controls, filters, results)
}

function draw(keep = false) {
  updateSelection()
  const y = main.scrollTop
  const active = Array.from(document.querySelectorAll('header button, main button')).indexOf(document.activeElement as HTMLButtonElement)
  const brand = row(icon('nib'), el('h1', '', t('对话荧光笔', 'Chat Highlights')), grow(),
    button(pasteText, paste, 'paste'), button(t('使用与隐私', 'Usage & privacy'), info, 'info'))
  brand.classList.add('brand')
  const sessions = button(t('会话', 'Chats'), () => switchView('chats'), 'chat', 'tab', true)
  const saved = button(savedText, () => switchView('saved'), 'book', 'tab', true)
  sessions.setAttribute('aria-pressed', String(view === 'chats'))
  saved.setAttribute('aria-pressed', String(view === 'saved'))
  if (clips.length) saved.append(el('span', 'count', String(clips.length)))
  const tabs = row(sessions, saved)
  tabs.classList.add('tabs')
  header.replaceChildren(brand, tabs)
  main.replaceChildren()
  if (!storageReady) {
    main.append(row(small(t('摘录暂不可用', 'Collection unavailable')), grow(), button(refreshText, () => void reload(), 'refresh', 'outline', true)))
  }
  if (view === 'saved') showSaved()
  else showChats()
  showSelection()
  main.scrollTop = keep ? y : 0
  if (!dialog.open && keep && active >= 0) {
    document.querySelectorAll<HTMLButtonElement>('header button, main button')[active]?.focus({ preventScroll: true })
  }
}

orca.plugin.on('library.changed', e => {
  if (!uuid(e?.version)) return
  notifications++
  if (!writing) void reload()
})
main.append(small(t('正在加载摘录…', 'Loading saved excerpts…')))
void reload()
