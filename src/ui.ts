import type { Color } from './protocol.ts'
import { colors } from './protocol.ts'
import { colorName } from './export.ts'

export const zh = !/^en(?:-|$)/i.test(orca.locale || '')
export const t = (cn: string, en: string) => zh ? cn : en
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string) {
  const node = document.createElement(tag)
  if (cls) node.className = cls
  if (text) node.textContent = text
  return node
}
export function row(...children: Node[]) {
  const r = el('div', 'row')
  r.append(...children)
  return r
}
const paths = {
  nib: 'M4 15L8 11L13 16L9 20H4Z M7 10L15 2L22 9L14 17Z M3 22H21',
  chat: 'M7 18L3 21V6Q3 3 6 3H18Q21 3 21 6V15Q21 18 18 18Z M8 9H16 M8 13H13',
  book: 'M5 5Q5 3 7 3H17Q19 3 19 5V21L12 17L5 21Z',
  star: 'M12 2.5L15 8.6L21.8 9.6L16.9 14.4L18 21L12 17.9L6 21L7.1 14.4L2.2 9.6L9 8.6Z',
  info: 'M21 12A9 9 0 1 1 3 12A9 9 0 1 1 21 12 M12 16V11H11 M12 7.6V7.9',
  plus: 'M4 12H20 M12 4V20',
  paste: 'M9 5H6Q4 5 4 7V19Q4 21 6 21H18Q20 21 20 19V7Q20 5 18 5H15 M9 3H15V7H9Z M9 12H15 M9 16H13',
  search: 'M17 10.5A6.5 6.5 0 1 1 4 10.5A6.5 6.5 0 1 1 17 10.5 M15.5 15.5L21 21',
  down: 'M6 9L12 15L18 9',
  next: 'M9 6L15 12L9 18',
  back: 'M10 5L3 12L10 19 M3 12H21',
  refresh: 'M20 10A8 8 0 1 0 19 17 M20 4V10H14',
  close: 'M6 6L18 18 M18 6L6 18',
  tick: 'M4 12L10 18L20 6',
  quote: 'M4 6H10V12L6 18H4L6 12H4Z M14 6H20V12L16 18H14L16 12H14Z',
  export: 'M12 15V3 M7 8L12 3L17 8 M4 13V18Q4 20 6 20H18Q20 20 20 18V13',
  user: 'M16 8A4 4 0 1 1 8 8A4 4 0 1 1 16 8 M4 21C4 13 20 13 20 21',
  assistant: 'M10 3Q11 11 19 12Q11 13 10 21Q9 13 1 12Q9 11 10 3Z M19 2V8 M16 5H22',
  text: 'M5 4H19 M12 4V20 M8 20H16',
  pair: 'M8 4H5Q3 4 3 6V11Q3 13 5 13H8L11 16V4Z M15 9H19Q21 9 21 11V16Q21 18 19 18H17L14 21V9Z',
  note: 'M5 5H11 M5 5V20H20V14 M9 15L10 11L18 3L21 6L13 14Z',
  lines: 'M9 6H21 M9 12H21 M9 18H16 M3 6H4 M3 12H4 M3 18H4',
  trash: 'M3 6H21 M9 6V3H15V6 M6 6L7 21H17L18 6 M10 10V17 M14 10V17',
  bot: 'M12 3V7 M5 7H19Q21 7 21 9V17Q21 19 19 19H5Q3 19 3 17V9Q3 7 5 7 M8 12V14 M16 12V14',
  more: 'M5 12h.2 M12 12h.2 M19 12h.2'
}
export type Icon = keyof typeof paths
export function icon(name: Icon) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('class', 'icon ' + name)
  const path = document.createElementNS(ns, 'path')
  path.setAttribute('d', paths[name])
  svg.append(path)
  return svg
}
export function button(label: string, onClick: () => void, name?: Icon, cls = '', show = !name) {
  const b = el('button', 'btn ' + cls + (show ? '' : ' square'))
  b.type = 'button'
  b.title = label
  b.setAttribute('aria-label', label)
  if (name) b.append(icon(name))
  if (show) b.append(label)
  b.onclick = onClick
  return b
}
export function palette(selected: Color | null, onPick: (color: Color) => void) {
  const p = el('div', 'palette')
  for (const color of colors) {
    const b = button(colorName(color, zh), () => onPick(color), undefined, 'swatch ' + color, false)
    b.setAttribute('aria-pressed', String(color === selected))
    b.onmousedown = e => e.preventDefault()
    if (color === selected) b.append(icon('tick'))
    p.append(b)
  }
  return p
}
export function date(at: number) {
  const d = new Date(at)
  const pad = (n: number) => String(n).padStart(2, '0')
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
    ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes())
}
export function field(title: string, control: HTMLElement) {
  const label = el('label', 'field', title)
  label.append(control)
  return label
}
