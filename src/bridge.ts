import { Problem, validReply, validRequest } from './protocol.ts'
import type { Request, Reply, Clip, Failure } from './protocol.ts'
import { t } from './ui.ts'

export async function request<R extends Request>(action: R, signal?: AbortSignal) {
  if (!validRequest(action)) throw new Problem('invalid')
  const result = await orca.plugin.request('highlights', action, { signal, timeoutMs: 18000 })
  if (!validReply(result)) throw new Problem('format')
  if (result.op === 'error') throw new Problem(result.code)
  if (result.op !== action.op) throw new Problem('format')
  return result as Extract<Reply, { op: R['op'] }>
}

export async function collection(fresh = false): Promise<Clip[]> {
  const clips: Clip[] = []
  let version: string | null = null
  for (let page = 0; page < 1024; page++) {
    const chunk: Extract<Reply, { op: 'load' }> = await request({ op: 'load', page, version,
      ...(fresh && !page ? { fresh: true as const } : {}) })
    if (version && version !== chunk.version) throw new Problem('conflict')
    version = chunk.version
    clips.push(...chunk.clips)
    if (!chunk.more) return clips.sort((a, b) => b.at - a.at)
  }
  throw new Problem('size')
}

export function describe(e: unknown) {
  const code: Failure = e instanceof Problem ? e.code : 'unavailable'
  return {
    invalid: t('请检查输入内容。', 'Check your input.'),
    cli: t('找不到本机 Orca CLI。请检查 macOS 安装位置，或手动粘贴。', 'Local Orca CLI unavailable. Check your macOS installation or paste text.'),
    unavailable: t('暂时无法访问。请检查 Orca、会话或 Bot 名称后重试。', 'Unavailable. Check Orca, the chat or the bot name and retry.'),
    unsupported: t('此版本不支持读取聊天。请更新 Orca 或手动粘贴。', 'Update Orca to read chats or paste an excerpt.'),
    size: t('内容超出读取范围。请手动粘贴较短的片段。', 'Content too large. Paste a shorter excerpt.'),
    expired: t('会话列表已过期，请重新列出会话。', 'Session list expired. List chats again.'),
    changed: t('会话已变化，请重新打开以免错位。', 'The chat changed. Reopen it to avoid misplaced highlights.'),
    conflict: t('摘录有更新，请刷新后重试。', 'The collection changed. Refresh and try again.'),
    storage: t('无法读写摘录。请检查存储空间与权限后重试。', 'Could not access saved excerpts. Check storage space and access.'),
    full: t('存储空间不足。请导出并清理部分摘录，或缩短备注。', 'Out of space. Export and delete some excerpts, or shorten the note.'),
    cancelled: t('已取消', 'Cancelled'),
    timeout: t('读取超时，请稍后重试。', 'Read timed out. Try again.'),
    format: t('返回格式不受支持。请更新插件或手动粘贴。', 'Unsupported response. Update the plugin or paste text.')
  }[code]
}
