// The log of one step: what its agent said and did. Reading it does not touch the agent's session.
import { call, follow, type Stream } from './ap.ts'
import type { Entry, Session } from './protocol.ts'
import type { Project, Run } from './runs.ts'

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
  readonly node: string
  /** The attempt on screen, counted from zero. The last one without it. */
  attempt?: number
  private lines: Line[] = []
  private live?: { id: string; lines: Line[]; stream: Stream }
  private read = ''
  private changed: () => void

  constructor(run: string, node: string, changed: () => void) {
    this.run = run
    this.node = node
    this.changed = changed
  }

  /** Follows the working attempt, and reads the finished ones again after each engine decision. */
  async sync(command: string, project: Project, run: Run): Promise<void> {
    const active = run.summary.executors.find((e: any) => e.nodeId === this.node && e.executor.kind !== 'git')?.attemptId
    if (this.live && this.live.id !== active) this.stop()
    if (active && !this.live) {
      const lines: Line[] = []
      const args = ['logs', '--run', run.id, '--attempt', active, '--tail', String(LINES), '--follow']
      this.live = {
        id: active,
        lines,
        stream: follow(command, project.path, args, (line) => {
          lines.push(line)
          if (lines.length > LINES) lines.shift()
          this.changed()
        }, () => {})
      }
    }

    const key = active ?? `idle:${run.summary.cursor}`
    if (this.read === key) return
    this.lines = await call(command, project.path, ['logs', this.node, '--run', run.id, '--tail', String(LINES)])
    this.read = key
  }

  view(about: Pick<Session, 'task' | 'name' | 'who' | 'mark' | 'since'>): Session {
    const attempts = new Map<string, Line[]>()
    // The Git phases around an agent have nothing to say.
    for (const line of this.lines) {
      if (line.status === 'notApplicable') continue
      attempts.set(line.attemptId, [...(attempts.get(line.attemptId) ?? []), line])
    }
    if (this.live) attempts.set(this.live.id, this.live.lines)

    const last = Math.max(0, attempts.size - 1)
    const attempt = Math.min(this.attempt ?? last, last)
    const lines = [...attempts.values()][attempt] ?? []
    const live = !!this.live && attempt === last
    const all = entries(lines)
    const kept = fit(all)
    return {
      node: this.node,
      ...about,
      since: live ? about.since : undefined,
      attempt,
      attempts: attempts.size,
      live,
      cut: lines.length >= LINES || kept.length < all.length,
      entries: kept
    }
  }

  stop(): void {
    this.live?.stream.stop()
    this.live = undefined
  }
}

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
      else all.push({ kind: 'acts', items: [act], count: 0 })
    } else all.push({ kind: 'notice', code: status ?? kind, text: line.split('\n')[0]! })
  }

  for (const entry of all) {
    if (entry.kind !== 'acts') continue
    entry.count = entry.items.length
    entry.items = entry.items.slice(-ACTS)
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
