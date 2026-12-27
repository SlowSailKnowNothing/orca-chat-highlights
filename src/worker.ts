import type { OrcaWorkerApi, PanelRequestContext } from 'orca/worker'
import { Problem, validRequest, validReply } from './protocol.ts'
import type { Reply } from './protocol.ts'
import { chatService, run, type Run } from './chats.ts'
import { library } from './library.ts'

export function service(orca: Pick<OrcaWorkerApi, 'storage' | 'panels'>, execute: Run) {
  const chats = chatService(execute)
  const store = library(orca.storage, version => orca.panels.post('library.changed', { version }))
  return async (input: unknown, { panel, signal }: PanelRequestContext): Promise<Reply> => {
    if (panel.surface !== 'panel' || panel.contributionId !== 'chat-highlights' ||
        !validRequest(input)) return { op: 'error', code: 'invalid' }
    try {
      const reply = input.op === 'list' || input.op === 'read'
        ? await chats(panel.id, input, signal)
        : await store(input, signal)
      return validReply(reply) ? reply : { op: 'error', code: 'format' }
    } catch (e) {
      return { op: 'error', code: e instanceof Problem ? e.code : 'cli' }
    }
  }
}

export default function activate(orca: OrcaWorkerApi): void {
  orca.panels.handle('highlights', service(orca, run))
}
