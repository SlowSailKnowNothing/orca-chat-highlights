import { createHash, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { Problem, bytes, integer, object, str, validBot, limits } from './protocol.ts'
import type { Chat, Message, Limit, Reply } from './protocol.ts'

const executable = '/Applications/Orca.app/Contents/Resources/bin/orca'
type Command = { op: 'list', bot: string } | { op: 'read', id: string, limit: Limit }
export type Run = (command: Command, signal: AbortSignal) => Promise<unknown>
const hash = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex')
const validId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_][A-Za-z0-9_-]{7,127}$/.test(value)

export function args(command: Command): string[] {
  const local = ['--environment', 'local', '--json']
  if (command.op === 'list') {
    if (command.bot === '') return ['agent', 'list', ...local]
    if (validBot(command.bot)) return ['bot', 'chats', '--bot', command.bot, ...local]
  } else if (command.op === 'read' && validId(command.id) && limits.includes(command.limit)) {
    return ['agent', 'read', 'orca_session_id:' + command.id, '--limit', String(command.limit), ...local]
  }
  throw new Problem('invalid')
}

export function decode(stdout: string, failed: boolean): unknown {
  let response: unknown
  try {
    response = JSON.parse(stdout)
  } catch {
    throw new Problem(failed ? 'cli' : 'format')
  }
  if (failed || !object(response) || response.ok !== true) {
    const code = object(response) && object(response.error) ? response.error.code : null
    throw new Problem(code === 'method_not_found' || code === 'incompatible_runtime' ||
      code === 'unknown_command' ? 'unsupported' : 'unavailable')
  }
  return response.result
}

export const run: Run = (command, signal) => new Promise((resolve, reject) => {
  const { HOME, USER, TMPDIR, ORCA_USER_DATA_PATH } = process.env
  execFile(executable, args(command), {
    cwd: '/', env: { HOME, USER, TMPDIR, ORCA_USER_DATA_PATH, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'en_US.UTF-8' },
    shell: false, signal, timeout: 12000, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8'
  }, (error, stdout) => {
    // Never return a child error, stderr or an unfiltered reply to the frame or the logs.
    if (signal.aborted) return reject(new Problem('cancelled'))
    if (error?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return reject(new Problem('size'))
    if (error?.killed) return reject(new Problem('timeout'))
    try {
      resolve(decode(stdout, !!error))
    } catch (e) {
      reject(e)
    }
  })
})

// Reject whole envelopes. Showing a tail is unsafe when a hidden block is incomplete.
const internalMarkers = [
  // Structured control blocks and provider-specific wrappers.
  /<\/?(?:system(?:-reminder)?|developer|instructions?|permissions(?:_instructions)?|turn_context|environment_context|context|collaboration_mode)\b/iu,
  /<\/?(?:(?:user|system|agent|skills|injected)[_-]instructions|(?:user_info|context_summary|agent_context|session_context|untrusted_text))\b/iu,
  /<\/?(?:system_message|system_prompt|developer_message|assistant_analysis|analysis|thinking|think|reasoning(?:_content)?)\b/iu,
  /<\/?(?:tool(?:_call|_result|_response)?|function_(?:calls|results)|command(?:-name|-message|-args)?|local-command-(?:stdout|stderr|caveat))\b/iu,
  /<\/?(?:orchestration|task[-_]notification|subagent_notification|agent-notification|orca[-_:][\w:-]+|codex_[\w-]+)\b/iu,
  /<\|(?:im_start|channel|start|end|message|assistant|system)\|>/iu,
  // Worker preambles, mail banners and embedded protocol fields.
  /(?:orca_session_id|dispatch_id|task_id|terminal_handle):/iu,
  /===\s*(?:CLI COMMANDS|SUB-DISPATCH|AFTER YOU SEND|TASK)\s*===/iu,
  /You are working inside Orca|You are a dispatched worker|Your coordinator.s Orca session|# AGENTS\.md instructions/iu,
  /^Message Type:[ \t]*(?:MESSAGE|FINAL_ANSWER)|─{3,}[ \t]*From:|---[ \t]*Orchestration Messages/imu,
  /^[ \t]*You have \d+ (?:new )?orchestration messages?\b|\[Reply:.*orchestration reply\b|\[Payload:/imu,
  /^[ \t]*\{[\s\S]{0,80}"(?:tool_calls|tool_call_id|recipient_name|dispatchId|from_handle|orcaSessionId|worktreeId)"\s*:/imu,
  // Hidden roles, bot setup and status notices.
  /^[ \t]*You are (?:Codex|Claude Code|an? .*Orca bot|an AI assistant|[^\n]+, a bot that runs in Orca)\b/imu,
  /^## (?:SOUL|MEMORY)\.md\b|^[ \t]*\[Orca(?:\]|:| )|^[ \t]*\[image\][ \t]*$/imu,
  /^[ \t]*\[(?:system|tool|internal|orchestration|agent mail|worker(?:_done)?|metadata|agent_message|context|instructions|hidden|system-reminder)\b/imu,
  /^[ \t]*::(?:browser-complete|orchestration|orca[-_:])|^[ \t]*(?:system|developer|tool|reasoning|analysis)[ \t]*:/imu,
  /^[ \t]*#[ \t]*(?:Developer|System) (?:instructions|message)\b|^[ \t]*This session is being continued from a previous conversation/imu
]
export function publicText(value: unknown): value is string {
  return str(value, 900 * 1024) && !!value.trim() &&
    !/[\u0001-\u0008\u000B\u000C\u000E-\u001F]/u.test(value) &&
    !internalMarkers.some(marker => marker.test(value))
}
function label(value: unknown, max: number): string {
  if (!publicText(value) || /(?:^|\s)(?:\/|~\/|[A-Za-z]:\\)|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/i.test(value)) return ''
  return value.replace(/\s+/g, ' ').trim().slice(0, max).replace(/[\uD800-\uDBFF]$/, '')
}
type Target = { id: string, updated: number, session: string }
type Ticket = Target & { chat: Chat }

export function listing(data: unknown, bot: string): { items: Ticket[], truncated: boolean } {
  if (!object(data)) throw new Problem('format')
  const rows = bot ? data.chats : data.agents
  if (!Array.isArray(rows) || (!bot && typeof data.truncated !== 'boolean') ||
    (bot && typeof data.bot !== 'string')) throw new Problem('format')
  const unique = new Map<string, Ticket>()
  for (const row of rows) {
    if (!object(row) || (row.hostId != null && row.hostId !== 'local')) continue
    if (bot ? row.closed !== false || row.reason != null || typeof row.home !== 'boolean' : row.kind !== 'chat') continue
    const id = bot ? row.id : row.orcaSessionId
    const updated = bot ? row.lastActivityAt : row.updatedAt
    if (!validId(id) || !integer(updated, 8640000000000000)) continue
    if ((unique.get(id)?.updated ?? -1) >= updated) continue
    const session = hash(['chat', id])
    const chat: Chat = {
      ticket: randomUUID(), session, updated,
      title: label(row.title, 100),
      group: bot ? label(bot, 70) : label(row.workspace, 70),
      home: !!bot && row.home === true
    }
    unique.set(id, { id, session, updated, chat })
  }
  const sorted = [...unique.values()].sort((a, b) => b.updated - a.updated)
  return { items: sorted.slice(0, 500), truncated: data.truncated === true || sorted.length > 500 }
}

export function reading(data: unknown, target: Target, limit: Limit): Extract<Reply, { op: 'read' }> {
  if (!object(data) || data.orcaSessionId !== target.id || data.kind !== 'chat' ||
    data.source !== 'chat' || !Array.isArray(data.entries) || data.entries.length > limit ||
    typeof data.limited !== 'boolean') throw new Problem('format')
  let shortened = false
  const messages: Message[] = []
  // CLI v1.4.322 exposes no stable message ids. Bind each visible row to its position
  // and to the contents of the smallest supported tail window that contains it.
  // A wider read preserves the previous window. An edited prompt invalidates even
  // an unchanged answer in the same window. No hidden content enters the digest.
  let suffix = hash([target.session, target.updated])
  const positions: number[] = []
  let size = 0
  let barrier = false
  for (const [offset, entry] of data.entries.entries()) {
    if (!object(entry) || entry.kind !== 'message' || (entry.role !== 'user' && entry.role !== 'assistant') ||
        Object.keys(entry).some(key => !['kind', 'role', 'text', 'tools'].includes(key)) ||
        !publicText(entry.text)) {
      if (object(entry) && (entry.shortened === true ||
          (typeof entry.text === 'string' && entry.text.length > 900 * 1024))) shortened = true
      if (!object(entry) || entry.kind !== 'tool') barrier = true
      continue
    }
    positions.push(data.entries.length - offset)
    messages.push({ role: entry.role, text: entry.text, barrier, anchor: '' })
    barrier = false
  }
  let cursor = messages.length
  for (const edge of limits) {
    const end = cursor
    while (cursor > 0 && positions[cursor - 1] <= edge) cursor--
    const window = messages.slice(cursor, end)
    suffix = hash([suffix, positions.slice(cursor, end), window.map(m => [m.role, m.text])])
    window.forEach((m, j) => { m.anchor = hash([suffix, positions[cursor + j]]) })
  }
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    size += bytes(m) + 1
    if (size > 880 * 1024) {
      messages.splice(0, i + 1)
      if (!messages.length) throw new Problem('size')
      shortened = true
      break
    }
  }
  return { op: 'read', messages, limited: data.limited, shortened }
}

type Grant = { expires: number, targets: Map<string, Target> }
export function chatService(execute: Run) {
  const grants = new Map<string, Grant>()
  return async (panel: string, request: { op: 'list', bot: string } |
    { op: 'read', ticket: string, limit: Limit }, signal: AbortSignal): Promise<Reply> => {
    if (signal.aborted) throw new Problem('cancelled')
    if (request.op === 'list') {
      const grant: Grant = { expires: Date.now() + 30 * 60 * 1000, targets: new Map() }
      grants.delete(panel)
      if (grants.size >= 12) grants.delete(grants.keys().next().value!)
      grants.set(panel, grant)
      const { items, truncated } = listing(await execute(request, signal), request.bot)
      if (signal.aborted || grants.get(panel) !== grant) throw new Problem('cancelled')
      for (const { chat, id, updated, session } of items) {
        grant.targets.set(chat.ticket, { id, updated, session })
      }
      return { op: 'list', chats: items.map(item => item.chat), truncated }
    }
    const grant = grants.get(panel)
    const target = grant?.targets.get(request.ticket)
    if (!grant || !target || grant.expires < Date.now()) throw new Problem('expired')
    const result = await execute({ op: 'read', id: target.id, limit: request.limit }, signal)
    if (signal.aborted || grants.get(panel) !== grant) throw new Problem('cancelled')
    return reading(result, target, request.limit)
  }
}
