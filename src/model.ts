import type { Clip, Message, Part } from './protocol.ts'

// Offsets are UTF-16 code units, just like DOM Range. Reject split surrogate pairs.
export function excerpt(m: Message, start = 0, end = m.text.length): Part | null {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > m.text.length || start >= end) return null
  const text = m.text.slice(start, end)
  return text.trim() && !/[\uD800-\uDFFF]/u.test(text)
    ? { anchor: m.anchor, role: m.role, start, text } : null
}

export function question(messages: Message[], index: number): Part[] {
  if (messages[index]?.role !== 'user') return []
  const parts = [excerpt(messages[index])!]
  for (const m of messages.slice(index + 1)) {
    if (m.role !== 'assistant' || m.barrier) break
    parts.push(excerpt(m)!)
  }
  return parts.length > 1 ? parts : []
}

export function paragraphs(text: string): [number, number][] {
  const ranges: [number, number][] = []
  for (const match of text.matchAll(/[^\r\n]+/g)) {
    if (match[0].trim()) ranges.push([match.index!, match.index! + match[0].length])
  }
  return ranges
}

export function sameParts(a: Part[], b: Part[]): boolean {
  return a.length === b.length && a.every((p, i) => p.anchor === b[i].anchor &&
    p.start === b[i].start && p.role === b[i].role && p.text === b[i].text)
}

export function belongs(c: Clip, session: string, messages: Message[]): boolean {
  if (c.session !== session) return false
  const first = messages.findIndex(m => m.anchor === c.parts[0].anchor)
  return first >= 0 && c.parts.every((p, i) => {
    const m = messages[first + i]
    return m && m.anchor === p.anchor && m.role === p.role && (!i || !m.barrier) &&
      p.text === m.text.slice(p.start, p.start + p.text.length)
  })
}

// A shorter annotation takes precedence over the tint of the whole message or Q&A.
export function runs(m: Message, matches: Clip[]) {
  const ranges = matches.flatMap(clip => clip.parts.filter(p => p.anchor === m.anchor).map(p => ({
    clip, from: p.start, to: p.start + p.text.length
  }))).sort((a, b) => a.to - a.from - (b.to - b.from) ||
    a.clip.parts.length - b.clip.parts.length || b.clip.at - a.clip.at)
  const ends = [...new Set([0, m.text.length, ...ranges.flatMap(r => [r.from, r.to])])].sort((a, b) => a - b)
  return ends.slice(1).map((to, i) => ({
    text: m.text.slice(ends[i], to),
    clip: ranges.find(r => r.from <= ends[i] && r.to >= to && r.clip.color)?.clip
  }))
}

export function search(clips: Clip[], query: string, color: string, stars: boolean) {
  const words = query.trim().toLowerCase().split(/\s+/)
  return clips.filter(c => {
    if ((color && c.color !== color) || (stars && !c.star)) return false
    const body = [c.source, c.note, ...c.parts.map(p => p.text)].join('\n').toLowerCase()
    return words.every(word => body.includes(word))
  })
}

// This compares the visible suffix for scroll continuity only. It must never authorize
// reattaching a clip. A page boundary may have hidden the barrier before its first row.
export function extendsPage(previous: Message[], next: Message[]): boolean {
  return next.length >= previous.length && previous.every((m, i) => {
    const incoming = next[next.length - previous.length + i]
    return incoming.role === m.role && incoming.text === m.text && (!i || incoming.barrier === m.barrier)
  })
}
