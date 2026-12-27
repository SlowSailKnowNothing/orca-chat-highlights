import { randomUUID } from 'node:crypto'
import type { StorageApi } from 'orca/host'
import { bytes, Problem, validClip } from './protocol.ts'
import type { Clip, Request, Reply } from './protocol.ts'
import { sameParts } from './model.ts'

type Bucket = { key: string, clips: Clip[] }
const prefix = 'clips.v1.'
const bucketSize = 230 * 1024
const totalSize = 4900 * 1024

// One write per transaction. Each value stays below Orca's 256 KiB ceiling with
// headroom for edits. Only swap the private snapshot after the host acknowledges it.
export function library(storage: Pick<StorageApi, 'get' | 'set' | 'keys' | 'delete'>, notify: (version: string) => void) {
  let snapshot: Bucket[] | undefined
  let version: string = randomUUID()
  let queue = Promise.resolve()
  async function read(signal: AbortSignal): Promise<Bucket[]> {
    const buckets: Bucket[] = []
    const ids = new Set<string>()
    for (const key of (await storage.keys()).sort()) {
      if (!key.startsWith(prefix)) continue
      if (signal.aborted) throw new Problem('cancelled')
      const clips = await storage.get(key)
      if (!Array.isArray(clips) || !clips.length || clips.length > 300 || !clips.every(validClip)) throw new Problem('storage')
      for (const clip of clips) {
        if (ids.has(clip.id)) throw new Problem('storage')
        ids.add(clip.id)
      }
      buckets.push({ key, clips })
    }
    return buckets
  }
  async function apply(action: Exclude<Request, { op: 'list' | 'read' }>, signal: AbortSignal): Promise<Reply> {
    if (signal.aborted) throw new Problem('cancelled')
    // An explicit export must see the host's latest data even if a panel missed
    // a notification. Refuse mixed pages if a write changed the snapshot.
    if (action.op === 'load' && action.fresh) {
      const latest = await read(signal)
      if (JSON.stringify(latest) !== JSON.stringify(snapshot)) version = randomUUID()
      snapshot = latest
    }
    const buckets = snapshot ??= await read(signal)
    if (action.op === 'load') {
      if (action.page && action.version !== version) throw new Problem('conflict')
      if (action.page && !buckets[action.page]) throw new Problem('invalid')
      return { op: 'load', clips: buckets[action.page]?.clips ?? [], version, more: action.page + 1 < buckets.length }
    }
    const id = action.op === 'remove' ? action.id : action.clip.id
    const all = buckets.flatMap(b => b.clips)
    const old = all.find(c => c.id === id)
    if ((old?.rev ?? null) !== action.previous) throw new Problem('conflict')
    let bucket = buckets.find(b => b.clips.includes(old!))
    if (action.op === 'put') {
      const { clip } = action
      if (old && (clip.session !== old.session || clip.at !== old.at || !sameParts(clip.parts, old.parts))) {
        throw new Problem('invalid')
      }
      if (clip.session && all.some(c => c.id !== id && c.session === clip.session && sameParts(c.parts, clip.parts))) {
        throw new Problem('conflict')
      }
      if (!old) {
        bucket = buckets.find(b => b.clips.length < 300 && bytes(b.clips) + bytes(clip) + 1 <= bucketSize)
        if (!bucket) bucket = { key: prefix + randomUUID(), clips: [] }
      }
    }
    if (!bucket) throw new Problem('conflict')
    const clips = bucket.clips.filter(c => c.id !== id)
    if (action.op === 'put') clips.push(action.clip)
    const next = buckets.filter(b => b !== bucket)
    if (clips.length) next.push({ key: bucket.key, clips })
    if (action.op === 'put' && (bytes(clips) > 255 * 1024 || bytes(next) > totalSize)) throw new Problem('full')
    if (signal.aborted) throw new Problem('cancelled')
    if (clips.length) await storage.set(bucket.key, clips)
    else await storage.delete(bucket.key)
    snapshot = next.sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
    version = randomUUID()
    notify(version)
    return { op: action.op }
  }
  return (action: Parameters<typeof apply>[0], signal: AbortSignal) => {
    const task = queue.then(() => apply(action, signal)).catch((e: unknown) => {
      if (e instanceof Problem && e.code !== 'storage') throw e
      snapshot = undefined
      version = randomUUID()
      throw new Problem('storage')
    })
    queue = task.then(() => {}, () => {})
    return task
  }
}
