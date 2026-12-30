// The log of one step: what its agent said and did, or what its program printed. Reading it does
// not touch the agent's session.
import { call, follow, type Stream } from './ap.ts'
import { working } from './graph.ts'
import type { Act, Entry, Session } from './protocol.ts'
import type { Project, Run } from './runs.ts'
import { type Attempt } from './story.ts'

const LINES = 600
const TEXT = 16_000
const ACTS = 60
// Orca takes posts of up to 256 KiB, and the rest of the view needs room.
const BYTES = 150_000

interface Line {
  attemptId: string
  kind: string
  line: string
  status?: string
  callId?: string
  success?: boolean
}

export class SessionLog {
  readonly run: string
  /** The key of the log in the graph. */
  readonly key: string
  /** The attempt on screen, counted from zero. The last one without it. */
  attempt?: number
  private lines: Line[] = []
  private live?: { id: string; stream: Stream }
  private read = ''
  private changed: () => void

  constructor(run: string, key: string, changed: () => void) {
    this.run = run
    this.key = key
    this.changed = changed
  }

  /** Follows a working attempt and reads a finished one once. */
  async sync(command: string, project: Project, run: Run, attempts: Attempt[]): Promise<void> {
    const { id } = attempts[this.index(attempts)]!
    const active = working(run.summary).has(id)
    if (this.live && (this.live.id !== id || !active)) this.stop()
    const args = ['logs', '--run', run.id, '--attempt', id, '--tail', String(LINES)]
    if (active) {
      if (this.live) return
      const lines: Line[] = (this.lines = [])
      this.read = ''
      this.live = {
        id,
        stream: follow(command, project.path, [...args, '--follow'], (line) => {
          lines.push(line)
          if (lines.length > LINES) lines.shift()
          this.changed()
        }, () => {})
      }
    } else if (this.read !== id) {
      this.lines = await call(command, project.path, args)
      this.read = id
    }
  }

  view(attempts: Attempt[], about: Pick<Session, 'task' | 'name' | 'kind' | 'who' | 'mark' | 'outputs'>): Session {
    const index = this.index(attempts)
    const one = attempts[index]!
    const live = this.live?.id === one.id
    const all = entries(this.lines.filter((line) => line.status !== 'notApplicable'))
    const kept = fit(all)
    const lost = all.some((entry) => entry.kind === 'notice' && entry.code === 'lost')
    // The exit code of a command says nothing that the mark does not, and a lost session has its own notice.
    const message = live || lost || /^exit \d+$/.test(one.message ?? '') ? undefined : one.message?.trim()
    // The panel has its own words for a notice, so the reason inside one has not been said yet.
    const said = message && (all.some((entry) => (entry.kind === 'message' || entry.kind === 'output') && entry.text.includes(message.slice(0, TEXT)))
      || about.outputs.some((output) => output.text?.trim() === message))
    return {
      node: this.key,
      ...about,
      since: live ? one.start : undefined,
      ms: one.end === undefined ? undefined : one.end - one.start,
      model: one.model,
      effort: one.effort,
      command: one.argv?.map((part) => (/\s/.test(part) ? `'${part}'` : part)).join(' ').slice(0, 300),
      message: said ? undefined : message?.slice(0, TEXT),
      way: one.way,
      attempt: index,
      attempts: attempts.length,
      live,
      cut: this.lines.length >= LINES || kept.length < all.length,
      // What a step returned speaks for a program that printed nothing.
      entries: message || lost || about.outputs.length ? kept.filter((entry) => !(entry.kind === 'notice' && entry.code === 'empty')) : kept
    }
  }

  index(attempts: Attempt[]): number {
    return Math.min(this.attempt ?? attempts.length - 1, attempts.length - 1)
  }

  stop(): void {
    this.live?.stream.stop()
    this.live = undefined
  }
}

const KINDS: [Act, RegExp][] = [
  ['run', /^(\$|bash|shell|exec|run|command|terminal)/i],
  ['edit', /^(edit|write|multiedit|notebookedit|create|apply|patch|replace|str_replace|delete|move)/i],
  ['read', /^(read|view|open|cat|grep|glob|search|find|list|ls|fetch|web)/i]
]
const kindOf = (name: string): Act => KINDS.find(([, words]) => words.test(name))?.[0] ?? 'other'

/** Joins calls that follow each other into one entry, and the output of a program into another. */
export function entries(lines: Line[]): Entry[] {
  const all: Entry[] = []
  const calls = new Map<string, { name: string; ok?: boolean }>()

  for (const { kind, line, callId, success, status } of lines) {
    const last = all.at(-1)
    if (kind === 'message') all.push({ kind, text: line.slice(0, TEXT) })
    else if (kind === 'stdout' || kind === 'stderr') {
      if (last?.kind === 'output') last.text = `${last.text}\n${line}`.slice(-TEXT)
      else all.push({ kind: 'output', text: line.slice(0, TEXT) })
    } else if (kind === 'tool' || kind === 'result') {
      const known = callId === undefined ? undefined : calls.get(callId)
      if (kind === 'result' && known) {
        known.ok = success ?? true
        continue
      }
      const act = { name: line.split('\n')[0]!.slice(0, 200), ok: kind === 'result' ? success ?? true : undefined }
      if (callId !== undefined) calls.set(callId, act)
      if (last?.kind === 'acts') last.items.push(act)
      else all.push({ kind: 'acts', items: [act], count: 0, hidden: 0, failed: 0, kinds: { read: 0, run: 0, edit: 0, other: 0 } })
    } else all.push({ kind: 'notice', code: status ?? kind, text: line.split('\n')[0]! })
  }

  for (const entry of all) {
    if (entry.kind !== 'acts') continue
    entry.count = entry.items.length
    entry.failed = entry.items.filter((item) => item.ok === false).length
    for (const { name } of entry.items) entry.kinds[kindOf(name)]++
    // Some agents name only the tool, and the same word sixty times over says nothing.
    const rows: typeof entry.items = []
    for (const item of entry.items) {
      const last = rows.at(-1)
      if (last && last.name === item.name && last.ok === item.ok) last.times = (last.times ?? 1) + 1
      else rows.push(item)
    }
    entry.items = rows.slice(-ACTS)
    entry.hidden = rows.slice(0, -ACTS).reduce((sum, item) => sum + (item.times ?? 1), 0)
  }
  return all
}

/** The end of the log matters most, so a long one loses its beginning. */
function fit(all: Entry[]): Entry[] {
  let size = 0
  let from = all.length
  while (from > 0 && (size += Buffer.byteLength(JSON.stringify(all[from - 1]))) < BYTES) from--
  return all.slice(from)
}
