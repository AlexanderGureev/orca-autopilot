// Owner messages use the same history and watch stream as the panel. Only Orca talks to Telegram.
import type { OrcaWorkerApi } from 'orca/worker'
import { call, follow } from './ap.ts'
import { orcaCli, orcaInput } from './cli.ts'
import { readFailure } from './failure.ts'
import { halted } from './graph.ts'
import type { Bots } from './protocol.ts'
import { contains, documents } from './results.ts'
import { short, type Project, type Run } from './runs.ts'
import type { Words } from './text.ts'
import { documentNames, hasResult, question, stepOf, taskName, taskOutputs, title } from './view.ts'

// Between an answer and the resume no driver works either.
const IDLE_MS = 120_000
// Telegram takes 4096 characters with everything around the text.
const TEXT = 2_800
const OUTPUT = 600
const TASKS = 10

type Labels = Words['telegram']
type Issue = { kind: string; nodeId?: string; jobId?: string; requestId?: string; attemptId?: string; reason?: string; outcome?: string }
type Notice = { key: string; kind: 'question' | 'failed' | 'blocked' | 'lost' | 'succeeded'; issue?: Issue }

/**
 * The board prioritizes questions. Here every independent problem needs a message. What the person has
 * done, a pause, a stop or a cancellation, is no news to them.
 */
function notices(run: Run, starting: boolean): Notice[] | undefined {
  const { row, summary } = run
  const state = row.closed ? row.state : summary?.state
  if (state === 'succeeded') return [{ key: 'closed', kind: state }]
  if (state === 'cancelled') return []
  if (row.closed || !summary || run.problem) return
  if (state === 'queued') return []

  const found: Notice[] = []
  const cut = new Set(halted(summary))
  for (const issue of summary.attention as Issue[]) {
    // Steps that were cut off wait for the run to go on, and a stop cuts off all of them.
    if (cut.has(issue) || (issue.outcome === 'unknown' && summary.mode !== 'normal')) continue
    if (issue.requestId) found.push({ key: issue.requestId, kind: 'question', issue })
    else if (issue.kind === 'failed' || issue.kind === 'needsAttention') {
      const kind = issue.kind === 'failed' ? 'failed' : 'blocked'
      found.push({ key: `${kind} ${issue.attemptId ?? issue.nodeId ?? 'run'}`, kind, issue })
    }
  }
  // A driver can leave normally to wait for an answer, or disappear at an unchanged cursor.
  if (!found.length && !starting && summary.mode === 'normal' && !summary.live && summary.active) found.push({ key: 'lost', kind: 'lost' })
  return found
}

/** Whether the run has stood still for a while. A log that cannot be read is no reason to keep silent. */
async function idle(command: string, project: Project, run: Run): Promise<boolean> {
  let last = 0
  await new Promise<void>((done) => {
    follow(command, project.path, ['events', '--run', run.id, '--since', String(run.summary.cursor - 1)], ({ time }) => (last = time), done)
  })
  return Date.now() - last > IDLE_MS
}

const clean = (text: string) => text.replace(/\r\n?/g, '\n').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').trim()
const limit = (text: string, size: number) => text.length > size ? text.slice(0, size - 1).replace(/[\uD800-\uDBFF]$/, '') + '…' : text
const quote = (text: string) => text && text.split('\n').map((line) => `> ${line}`).join('\n')

/** What a message says between its heading and its code. */
interface Said {
  label: string
  body?: string
  /** One line of facts: the size of the change, or what a new start brings with it. */
  change?: string
  /** What the person can reply. */
  hint?: string
}

const changed = (words: Words, files: number, added: number, removed: number) => `${words.files(files)}, +${added} −${removed}`

async function asks(command: string, project: Project, run: Run, summary: any, request: string, words: Words): Promise<Said> {
  const say = words.telegram
  const shown = await call(command, project.path, ['show', request, '--run', run.id])
  // Without its documents the question still stands, and the bot can show them.
  const one = question(shown, summary, await documents(project, documentNames(shown)).catch(() => []))
  if (one.kind !== 'approval') return { label: say.question, body: one.text, hint: say.answer }
  if (one.retry) return { label: say.approval, body: say.repeat(one.retry), hint: say.decide }

  const { criteria, candidate } = one
  const values = (one.subject ?? []).map((value) => value.text ?? `📄 ${value.file}`)
  const checks = Object.entries<string>(shown.delivery?.checks ?? {})
    .filter(([node, status]) => status === 'succeeded' && !/\/candidate$/.test(node)).map(([node]) => stepOf({ nodeId: node, jobId: shown.jobId }))
  return {
    label: say.approval,
    body: criteria ? (criteria.text ? `${say.criteria}\n${criteria.text}` : say.noCriteria(criteria.numbers.join(', '))) : [one.text, ...values].join('\n\n'),
    change: [
      candidate && changed(words, candidate.files, candidate.added, candidate.removed),
      checks.length && say.checked(checks.join(', ')),
      candidate && say.version(candidate.version)
    ].filter(Boolean).join(' · '),
    hint: say.decide
  }
}

async function finished(command: string, project: Project, run: Run, summary: any, words: Words): Promise<Said> {
  const say = words.telegram
  const jobs: any[] = summary.jobs
  const list = jobs.length > 1 ? jobs.slice(0, TASKS).map((job) => `- ${taskName(job)}`) : []
  if (jobs.length > TASKS) list.push(`- ${words.moreNow(jobs.length - TASKS)}`)
  if (!summary.queueWorkspace && jobs[0]) {
    // What a workflow returns is what it was started for.
    const details = await call(command, project.path, ['inspect', jobs[0].jobId, '--run', run.id]).catch(() => ({}))
    for (const one of taskOutputs(details, summary)) if (!one.json) list.push(one.file ? `📄 ${one.file}` : limit(clean(one.text!), OUTPUT))
  }

  const git = hasResult(summary) ? summary.gitResult : undefined
  const branch = short(git?.sourceBranch)
  const merged = git && await contains(project.path, git.resultSha, git.sourceBranch).catch(() => false)
  return {
    label: say.succeeded,
    body: list.join('\n'),
    change: git && `${changed(words, git.filesChanged, git.additions, git.deletions)} · ${merged ? say.merged(branch) : say.unmerged(branch)}`,
    hint: git && !merged ? say.merge : undefined
  }
}

async function failure(command: string, project: Project, summary: any, { kind, issue }: Notice, words: Words): Promise<Said> {
  const say = words.telegram
  const label = kind === 'failed' ? say.failed : say.blocked
  if (!issue!.nodeId) return { label, body: quote(limit(clean(issue!.reason ?? ''), TEXT)), hint: say.help }
  // Without the terms the failure is still news, and the bot reads them anew before it does anything.
  const { reason, again, lost, wakes, operation } = await readFailure(command, project.path, summary, issue, () => {})
  const ways = Array.isArray(again) ? again : []
  const onlyNew = ways.length === 1 && ways[0]!.mode === 'new'
  const replies = [...(again === 'resume' ? [say.ways.again] : ways.map(({ mode }) => say.ways[mode ?? 'again'])), ...(operation ? [say.ways.other] : [])]
  return {
    label,
    body: lost ? words.lostSession : quote(limit(clean(reason || issue!.reason || ''), TEXT)),
    change: [onlyNew && !lost && say.noSession, ways.length && words.mayRepeat, wakes && words.alsoWakes].filter(Boolean).join(' '),
    hint: replies.length ? say.choose(replies) : say.help
  }
}

async function message(command: string, project: Project, run: Run, notice: Notice, words: Words): Promise<string> {
  const { kind, issue } = notice
  const say = words.telegram
  // The line of a closed run is newer than what was read while it worked, if that was read at all.
  const summary = run.summary?.jobs && (!run.row.closed || run.summary.state === run.row.state) ? run.summary : await call(command, project.path, ['status', '--run', run.id])
  const nameOf = (id: string | undefined) => {
    const job = summary.jobs.find((one: any) => one.jobId === id)
    return job && taskName(job)
  }
  const cut = kind === 'lost' ? halted(summary).filter((one) => one.requestId) : []

  const { label, body = '', change, hint } = kind === 'question' ? await asks(command, project, run, summary, issue!.requestId!, words)
    : kind === 'succeeded' ? await finished(command, project, run, summary, words)
    : kind === 'lost' ? { label: say.lost, body: cut.length ? say.cut(cut.map((one) => [summary.queueWorkspace && nameOf(one.jobId), stepOf(one)].filter(Boolean).join(' · '))) : '', hint: say.go } as Said
    : await failure(command, project, summary, notice, words)

  const name = limit(clean(nameOf(issue?.jobId) ?? (title(summary) || (run.row.workflow ?? ''))), 200)
  const step = issue?.nodeId && kind !== 'question' && stepOf(issue)
  const time = kind === 'succeeded' && typeof summary.durationMs === 'number' && words.span(summary.durationMs)
  const place = [project.name, short(run.row.branch), step || time].filter(Boolean).join(' · ')
  // The ID of a request ends with that of its run, so one code names both.
  const request = issue?.requestId ?? ''
  const code = (request.endsWith(run.id) ? [request] : [request, run.id]).filter(Boolean).map((one) => `\`${one}\``).join(' ')
  return [
    `${label}${name && ` · **${name}**`}\n${limit(clean(place), 200)}`,
    limit(clean(body), TEXT),
    change,
    hint && `_${hint}_`,
    code
  ].filter(Boolean).join('\n\n')
}

export async function bots(chosen: string): Promise<Bots> {
  const { bots } = await orcaCli('bot', 'list', '--environment', 'local')
  const list = bots.filter((one: any) => !one.server).map((one: any) => ({
    id: one.id, name: one.name, ready: !one.paused && one.linked?.length === 1 && one.linked[0].startsWith('Telegram ')
  }))
  return { list, chosen }
}

export async function post(bot: string, text: string, words: Labels, active = () => true): Promise<void> {
  // --to owner picks the most recently used messenger. Use a dedicated bot and never fall back to another bot.
  const selected = (await bots(bot)).list.find((one) => one.id === bot)
  if (!active() || !selected?.ready) throw new Error(words.connect)
  const result = await orcaInput(text, 'bot', 'post', '--environment', 'local', '--bot', bot, '--to', 'owner', '--text-file', '-')
  if (result?.status !== 'queued' || result.source !== 'telegram') throw new Error(words.unconfirmed)
}

// Keep only identities. In particular no question, answer, diagnostic or output goes into the store.
type Receipts = { roots: string[]; sent: Record<string, string[]> }

export class Notifications {
  private bot = ''
  private pending = new Set<Project>()
  private busy = false
  private receipts?: Receipts
  private previous = new Map<string, Set<string>>()
  private generation = 0
  problem = ''

  constructor(
    private readonly storage: OrcaWorkerApi['storage'],
    private readonly words: () => Words,
    private readonly command: () => string,
    private readonly starting: (project: Project, run: Run) => boolean,
    private readonly report: (message: string) => void
  ) {}

  select(bot: string): void {
    this.generation++
    this.bot = bot
    this.pending.clear()
    this.receipts = undefined
    this.previous.clear()
    this.problem = ''
  }

  observe(project: Project): void {
    if (!this.bot || project.checking || project.problem) return
    this.pending.add(project)
    if (!this.busy) void this.flush()
  }

  private async flush(): Promise<void> {
    this.busy = true
    try {
      for (const project of this.pending) {
        this.pending.delete(project)
        const generation = this.generation
        try {
          await this.sync(project, generation)
        } catch (error) {
          if (generation !== this.generation) continue
          const message = error instanceof Error ? error.message : String(error)
          if (this.problem !== message) this.report(message)
          this.problem = message
          // Leave unconfirmed items for the next history check. Other projects still get their turn.
        }
      }
    } finally {
      this.busy = false
    }
  }

  private async sync(project: Project, generation: number): Promise<void> {
    const bot = this.bot
    const key = 'telegram-' + bot
    const saved = this.receipts ?? await this.storage.get(key) as Receipts | null
    if (generation !== this.generation) return
    const state: Receipts = saved ?? { roots: [], sent: {} }
    const root = project.id
    const first = !state.roots.includes(root)
    if (first) state.roots.push(root)
    let dirty = first
    for (const id of this.previous.get(root) ?? []) {
      if (!project.runs.has(id)) {
        delete state.sent[id]
        dirty = true
      }
    }
    this.previous.set(root, new Set(project.runs.keys()))

    const save = async () => {
      try {
        await this.storage.set(key, state)
        if (generation === this.generation) this.receipts = state
      } catch (error) {
        if (generation === this.generation) this.receipts = undefined
        throw error
      }
    }
    const queue: { run: Run; item: Notice }[] = []
    for (const run of project.runs.values()) {
      const sent = state.sent[run.id]
      if (sent?.includes('closed')) continue
      const current = notices(run, !!run.summary && this.starting(project, run))
      if (first && run.row.closed && !sent) {
        state.sent[run.id] = ['closed']
        dirty = true
      } else if (current) {
        const keep = (sent ?? []).filter((id) => current.some((item) => item.key === id))
        if (!sent || keep.length !== sent.length) {
          state.sent[run.id] = keep
          dirty = true
        }
        for (const item of current) if (!keep.includes(item.key)) queue.push({ run, item })
      }
    }
    if (dirty) await save()
    let readError: unknown
    for (const { run, item } of queue) {
      if (generation !== this.generation) return
      const words = this.words()
      let text: string
      try {
        // Not sent and not noted, so the next check looks again.
        if (item.kind === 'lost' && !await idle(this.command(), project, run)) continue
        text = await message(this.command(), project, run, item, words)
      } catch (error) {
        if ((error as { code?: string }).code !== 'stale_request') readError = error
        continue
      }
      if (generation !== this.generation || project.runs.get(run.id) !== run || !notices(run, false)?.some((one) => one.key === item.key)) continue
      await post(bot, text, words.telegram, () => generation === this.generation)
      state.sent[run.id]!.push(item.key)
      await save()
      if (generation === this.generation) this.problem = ''
    }
    if (readError) throw readError
  }
}
