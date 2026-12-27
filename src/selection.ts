import { excerpt } from './model.ts'
import type { Message } from './protocol.ts'

// Text and <mark> children are laid out directly, with no injected line breaks.
// DOM Range.toString() counts UTF-16 offsets across nested highlights and reversed drags.
export function fromSelection(body: HTMLElement, m: Message) {
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || sel.rangeCount !== 1) return null
  const range = sel.getRangeAt(0)
  if (!body.contains(range.startContainer) || !body.contains(range.endContainer)) return null
  const before = document.createRange()
  before.selectNodeContents(body)
  before.setEnd(range.startContainer, range.startOffset)
  const start = before.toString().length
  const text = range.toString()
  if (m.text.slice(start, start + text.length) !== text) return null
  return excerpt(m, start, start + text.length)
}

export function selectText(body: HTMLElement, from: number, to: number) {
  const nodes = document.createTreeWalker(body, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  let offset = 0
  while (nodes.nextNode()) {
    const n = nodes.currentNode as Text
    if (offset <= from && from < offset + n.length) range.setStart(n, from - offset)
    if (offset < to && to <= offset + n.length) {
      range.setEnd(n, to - offset)
      const sel = window.getSelection()
      sel?.removeAllRanges()
      sel?.addRange(range)
      return
    }
    offset += n.length
  }
}
