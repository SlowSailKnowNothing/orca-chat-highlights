// Only opaque tickets cross the frame boundary. Session addresses never do.
export const colors = ['lemon', 'mint', 'sky', 'rose'] as const
export type Color = typeof colors[number]
export type Role = 'user' | 'assistant'
export type Part = {
  role: Role | 'text'
  anchor: string | null
  start: number
  text: string
}
export type Clip = {
  id: string
  rev: string
  at: number
  source: string
  note: string
  color: Color | null
  star: boolean
  session: string | null
  parts: Part[]
}
export type Chat = {
  ticket: string
  session: string
  title: string
  group: string
  updated: number
  home: boolean
}
export type Message = {
  role: Role
  anchor: string
  text: string
  // A barrier prevents a pair crossing an omitted prompt, divider or broken message.
  barrier: boolean
}
export const limits = [20, 50, 100] as const
export type Limit = typeof limits[number]
export type Request =
  | { op: 'list', bot: string }
  | { op: 'read', ticket: string, limit: Limit }
  | { op: 'load', page: number, version: string | null, fresh?: true }
  | { op: 'put', clip: Clip, previous: string | null }
  | { op: 'remove', id: string, previous: string }
export const errors = ['invalid', 'cli', 'unavailable', 'unsupported', 'size', 'expired',
  'changed', 'conflict', 'storage', 'full', 'cancelled', 'timeout', 'format'] as const
export type Failure = typeof errors[number]
export type Reply =
  | { op: 'list', chats: Chat[], truncated: boolean }
  | { op: 'read', messages: Message[], limited: boolean, shortened: boolean }
  | { op: 'load', clips: Clip[], version: string, more: boolean }
  | { op: 'put' | 'remove' }
  | { op: 'error', code: Failure }

declare module 'orca' {
  interface PluginRequests {
    highlights: { input: Request, output: Reply }
  }
  interface PluginPanelEvents {
    'library.changed': { version: string }
  }
}

const encoder = new TextEncoder()
export function bytes(data: unknown): number {
  return encoder.encode(JSON.stringify(data)).length
}
export const clipBudget = 48 * 1024
export function object(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === 'object' && !Array.isArray(x)
}
function keys(x: Record<string, unknown>, names: string): boolean {
  const fields = names.split(' ')
  return Object.keys(x).length === fields.length && fields.every(k => Object.hasOwn(x, k))
}
export function str(x: unknown, max: number): x is string {
  return typeof x === 'string' && x.length <= max && !/[\u0000\uD800-\uDFFF]/u.test(x)
}
export function integer(x: unknown, max = Number.MAX_SAFE_INTEGER): x is number {
  return typeof x === 'number' && Number.isSafeInteger(x) && x >= 0 && x <= max
}
export function uuid(x: unknown): x is string {
  return typeof x === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(x)
}
function digest(x: unknown): x is string {
  return typeof x === 'string' && /^[0-9a-f]{64}$/.test(x)
}
export function validBot(name: unknown): name is string {
  return str(name, 80) && /^[\p{L}\p{N}_][\p{L}\p{M}\p{N}_. -]*$/u.test(name) && name.trim() === name
}
export function isColor(value: unknown): value is Color {
  return colors.some(c => value === c)
}
function role(value: unknown): value is Role {
  return value === 'user' || value === 'assistant'
}

export function validClip(x: unknown): x is Clip {
  if (!object(x) || !keys(x, 'id rev at source note color star session parts') ||
      !uuid(x.id) || !uuid(x.rev) || !integer(x.at, 8640000000000000) ||
      !str(x.source, 180) || !str(x.note, 2000) || typeof x.star !== 'boolean' ||
      (x.color !== null && !isColor(x.color)) || (x.session !== null && !digest(x.session)) ||
      !Array.isArray(x.parts) || x.parts.length < 1 || x.parts.length > 12 ||
      (x.session === null && x.parts.length !== 1)) return false
  return x.parts.every((p, i) => object(p) && keys(p, 'role anchor start text') &&
    integer(p.start, 1048576) && str(p.text, clipBudget) && !!p.text.trim() &&
    (x.session === null
      ? p.anchor === null && p.role === 'text' && p.start === 0
      : digest(p.anchor) && role(p.role) &&
        ((x.parts as unknown[]).length === 1 || (p.start === 0 && p.role === (i === 0 ? 'user' : 'assistant'))))) &&
    bytes(x) <= clipBudget
}
export function validRequest(x: unknown): x is Request {
  if (!object(x)) return false
  switch (x.op) {
    case 'list': return keys(x, 'op bot') && (x.bot === '' || validBot(x.bot))
    case 'read': return keys(x, 'op ticket limit') && uuid(x.ticket) && limits.some(n => n === x.limit)
    case 'load': return (keys(x, 'op page version') ||
      (keys(x, 'op page version fresh') && x.page === 0 && x.fresh === true)) && integer(x.page, 1024) &&
      (x.page === 0 ? x.version === null : uuid(x.version))
    case 'put': return keys(x, 'op clip previous') && validClip(x.clip) &&
      (x.previous === null || (uuid(x.previous) && x.previous !== x.clip.rev))
    case 'remove': return keys(x, 'op id previous') && uuid(x.id) && uuid(x.previous)
    default: return false
  }
}
export function validReply(x: unknown): x is Reply {
  if (!object(x) || bytes(x) > 900 * 1024) return false
  switch (x.op) {
    case 'error': return keys(x, 'op code') && errors.some(e => e === x.code)
    case 'list': return keys(x, 'op chats truncated') && typeof x.truncated === 'boolean' &&
      Array.isArray(x.chats) && x.chats.length <= 500 && x.chats.every(c => object(c) &&
        keys(c, 'ticket session title group updated home') && uuid(c.ticket) && digest(c.session) &&
        str(c.title, 100) && str(c.group, 70) && integer(c.updated, 8640000000000000) && typeof c.home === 'boolean')
    case 'read': return keys(x, 'op messages limited shortened') && typeof x.limited === 'boolean' &&
      typeof x.shortened === 'boolean' && Array.isArray(x.messages) && x.messages.length <= 100 &&
      x.messages.every(m => object(m) && keys(m, 'role anchor text barrier') &&
        role(m.role) && digest(m.anchor) && str(m.text, 900 * 1024) && !!m.text.trim() && typeof m.barrier === 'boolean') &&
      new Set(x.messages.map(m => m.anchor)).size === x.messages.length
    case 'load': return keys(x, 'op clips version more') && uuid(x.version) && typeof x.more === 'boolean' &&
      Array.isArray(x.clips) && x.clips.length <= 300 && x.clips.every(validClip)
    case 'put': case 'remove': return keys(x, 'op')
    default: return false
  }
}

export class Problem extends Error {
  readonly code: Failure
  constructor(code: Failure) {
    super(code)
    this.code = code
  }
}
