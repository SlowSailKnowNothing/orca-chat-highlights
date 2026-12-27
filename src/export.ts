import type { Clip, Color, Part } from './protocol.ts'

export function colorName(color: Color | null, zh: boolean): string {
  if (!color) return zh ? '无颜色' : 'Uncolored'
  return zh
    ? { lemon: '柠檬黄', mint: '薄荷绿', sky: '晴空蓝', rose: '樱花粉' }[color]
    : { lemon: 'Yellow', mint: 'Mint', sky: 'Blue', rose: 'Pink' }[color]
}
export function roleName(role: Part['role'], zh: boolean): string {
  return zh
    ? { user: '我', assistant: '助手', text: '摘录' }[role]
    : { user: 'You', assistant: 'Assistant', text: 'Excerpt' }[role]
}
function escape(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}
// Keep even raw HTML, images and code containing Markdown fences entirely literal.
function fence(text: string): string {
  let length = 3
  for (const match of text.matchAll(/`+/g)) length = Math.max(length, match[0].length + 1)
  const ticks = '`'.repeat(length)
  return ticks + 'text\n' + text + '\n' + ticks
}
function labels(zh: boolean) {
  return zh
    ? { title: '对话摘录', source: '来源', note: '备注', saved: '摘录于', star: '星标' }
    : { title: 'Chat Highlights', source: 'Source', note: 'Note', saved: 'Saved', star: 'Starred' }
}
export function markdown(clips: Clip[], zh: boolean): string {
  const l = labels(zh)
  const blocks = ['# ' + l.title]
  clips.forEach((clip, i) => {
    blocks.push('## ' + (i + 1) + ' · ' + colorName(clip.color, zh) + (clip.star ? ' · ' + l.star : ''))
    blocks.push(l.saved + ' ' + new Date(clip.at).toISOString())
    if (clip.source) blocks.push('**' + l.source + '**', fence(clip.source))
    for (const part of clip.parts) blocks.push('**' + roleName(part.role, zh) + '**', fence(part.text))
    if (clip.note) blocks.push('**' + l.note + '**', fence(clip.note))
  })
  return blocks.join('\n\n') + '\n'
}

const styles = `
*{box-sizing:border-box}body{margin:0;background:#fafaf7;color:#202b2b;font:16px/1.85 system-ui,sans-serif}
main{max-width:46rem;margin:auto;padding:4vw 5vw 10vw}h1{font-size:1.7rem;letter-spacing:.025em}
article{padding:1.7rem 0;border-top:1px solid #d6dcd7;overflow-wrap:anywhere}
h2{font-size:1rem;display:inline;margin:0 .7rem 0 0}small{color:#50605d}p{margin:.6rem 0;white-space:pre-wrap}
section{margin:1rem 0}b{display:block;color:#46635e;font-size:.8rem;margin-bottom:.25rem}
mark{white-space:pre-wrap;background:var(--ink,transparent);color:inherit;box-decoration-break:clone;-webkit-box-decoration-break:clone;padding:.13em 0}
.lemon{--ink:#fbec9c}.mint{--ink:#b9f1d7}.sky{--ink:#c5e4ff}.rose{--ink:#ffd2dc}
aside{color:#344a47;border-left:3px solid #82aa9e;padding-left:1rem;white-space:pre-wrap}
@media print{body{background:white}article{break-inside:avoid}mark{print-color-adjust:exact;-webkit-print-color-adjust:exact}}`

export function html(clips: Clip[], zh: boolean): string {
  const l = labels(zh)
  const articles = clips.map((c, i) => {
    const sections = c.parts.map(p => '<section><b>' + roleName(p.role, zh) + '</b><mark>' +
      escape(p.text) + '</mark></section>').join('')
    return '<article class="' + (c.color ?? '') + '"><h2>' + (i + 1) + ' · ' +
      colorName(c.color, zh) + (c.star ? ' · ' + l.star : '') + '</h2><small>' + l.saved + ' ' +
      new Date(c.at).toISOString() + '</small>' +
      (c.source ? '<p>' + l.source + ' · ' + escape(c.source) + '</p>' : '') + sections +
      (c.note ? '<aside><b>' + l.note + '</b>' + escape(c.note) + '</aside>' : '') + '</article>'
  })
  return '<!doctype html><html lang="' + (zh ? 'zh-CN' : 'en') + '"><head><meta charset="utf-8">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>' + l.title + '</title><style>' + styles + '</style></head><body><main><h1>' + l.title +
    '</h1>' + articles.join('\n') + '</main></body></html>\n'
}
