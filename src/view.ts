// Turns Autopilot's JSON into what the panel shows. No processes and no clock here.
import type { Mark, Question, Result, Row, Run, StepRow, Task } from './protocol.ts'

const MARKS: Record<string, Mark> = {
  completed: 'done',
  running: 'run',
  needsAttention: 'ask',
  failed: 'fail',
  cancelled: 'cancel'
}

function number(value: unknown): number | undefined {
  return typeof value === 'number' ? value : undefined
}

export function taskTitle(job: any): { key: string; name: string } {
  // A direct workflow is one job that comes from no source.
  const key: string = job.spec ?? job.source?.key ?? (/^J\d+$/.test(job.jobId) ? job.jobId : '')
  const file = String(job.path ?? job.source?.document?.path ?? '').split('/').pop() ?? ''
  const stem = file.replace(/\.[^.]+$/, '')
  const name = stem.startsWith(key) ? stem.slice(key.length).replace(/^-/, '') : stem
  return { key, name: name || job.workflow }
}

/** The first and the last task of a run, by number where they have one. */
function ends(summary: any): string[] {
  const keys = summary.jobs.map((job: any) => {
    const { key, name } = taskTitle(job)
    return /^\d+/.exec(key)?.[0] ?? (key || name)
  })
  const sorted = [...new Set<string>(keys)].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  return [...new Set([sorted[0]!, sorted.at(-1)!])]
}

/** The name of the workspace and branch for a result: result-010-014. */
export const resultName = (summary: any): string =>
  ['result', ...ends(summary)].map((part) => part.replace(/[^\w-]+/g, '-')).join('-')

export function title(summary: any): string {
  if (!summary.jobs.length) return ''
  if (summary.jobs.length > 1) return ends(summary).join('–')
  return Object.values(taskTitle(summary.jobs[0])).filter(Boolean).join(' ')
}

/** Tasks of a queue, or steps of a direct workflow. */
function progress(summary: any): { direct: boolean; ready: number; total: number } {
  const direct = !summary.queueWorkspace
  const { steps } = summary.counts
  return direct
    ? { direct, ready: steps.succeeded + steps.skipped, total: steps.total }
    : { direct, ready: tasks(summary).filter((task) => task.mark === 'done').length, total: summary.jobs.length }
}

export function tasks(summary: any): Task[] {
  const jobs: any[] = summary.jobs
  const byId = new Map(jobs.map((job) => [job.jobId, job]))

  return jobs.map((job) => {
    const mark = MARKS[job.progress.kind] ?? 'wait'
    const after = mark === 'wait'
      ? [...new Set<string>([...job.dependencies, ...job.after])]
          .map((id) => byId.get(id))
          .filter((other) => other && other.progress.kind !== 'completed')
          .map((other) => taskTitle(other).key)
      : []
    return { id: job.jobId, ...taskTitle(job), mark, after }
  })
}

/** The task the panel opens until the person picks another: the only one, or the first that works now. */
export function activeTask(summary: any): string | undefined {
  if (summary.jobs.length === 1) return summary.jobs[0].jobId
  return summary.counts.requests ? undefined : tasks(summary).find((task) => task.mark === 'run')?.id
}

function stepMark(node: any): Mark {
  const status = node.state.status
  if (status === 'succeeded' || status === 'skipped') return 'done'
  if (node.requestId) return 'ask'
  if (status === 'running') return 'run'
  if (status === 'failed' || status === 'rejected') return 'fail'
  if (status === 'cancelled') return 'cancel'
  return 'wait'
}

const OWN = new Set(['agent', 'external', 'command', 'approval'])

/** What the plan says about an operation. inspect only names the executor of its last phase. */
export type Definitions = Record<string, { kind: string; executor?: string }>

/**
 * The steps a person follows: agents, programs and approvals. Snapshot, check, merge and delivery
 * are one row, because they come as a unit and only matter when they work or fail.
 */
export function steps(
  job: string,
  details: any,
  summary: any,
  definitions: Definitions,
  said: Map<string, string>
): StepRow[] {
  const nodes: Record<string, any> = details.nodes
  const kind = (id: string) => definitions[nodes[id].operation]?.kind ?? nodes[id].executor.kind
  // Steps of a queue job start with its ID, steps of a direct workflow do not.
  const prefix = Object.keys(nodes).some((id) => id.startsWith(`${job}/`)) ? `${job}/` : ''
  const leaf = Object.keys(nodes).filter(
    (id) => id.startsWith(prefix) && !/^@|^$/.test(id.slice(prefix.length)) && id !== job && kind(id) !== 'workflow'
  )
  const own = leaf.filter((id) => OWN.has(kind(id)))
  const service = leaf.filter((id) => !own.includes(id))
  const started = new Map<string, number>(summary.executors.map((e: any) => [e.nodeId, e.issuedAt]))

  // The nearest visible steps before this one, looking through the hidden ones.
  const before = (id: string, seen = new Set<string>()): string[] =>
    (nodes[id]?.planned.needs ?? []).flatMap((need: string) => {
      if (seen.has(need)) return []
      seen.add(need)
      return own.includes(need) ? [need] : before(need, seen)
    })
  const nearest = (id: string): string[] => {
    const all = [...new Set(before(id))]
    return all.filter((one) => !all.some((other) => other !== one && before(other).includes(one)))
  }

  const depth = new Map<string, number>()
  const level = (id: string): number => {
    const known = depth.get(id)
    if (known !== undefined) return known
    const value = Math.max(-1, ...nearest(id).map(level)) + 1
    depth.set(id, value)
    return value
  }
  own.sort((a, b) => level(a) - level(b) || a.localeCompare(b))

  const rows: StepRow[] = own.map((id) => ({
    id,
    name: id.slice(prefix.length),
    who: definitions[nodes[id].operation]?.executor ?? '',
    mark: stepMark(nodes[id]),
    lane: Math.min(own.filter((other) => level(other) === level(id)).indexOf(id), 3),
    from: nearest(id).map((other) => own.indexOf(other)),
    since: started.get(id),
    log: nodes[id].attemptIds.length ? id : undefined,
    said: said.get(id),
    returns: summary.counts.repairs[id] ?? 0
  }))

  if (service.length) {
    const marks = service.map((id) => stepMark(nodes[id]))
    const late = service.filter((id) => nearest(id).length === 0 || rows.every((row) => row.mark === 'done'))
    const working = late.find((id) => stepMark(nodes[id]) === 'run')
    // The project check is what there is to read, unless another part works or has failed.
    const speaks = working ?? service.find((id) => stepMark(nodes[id]) === 'fail')
      ?? service.find((id) => nodes[id].operation === 'git.verify@1' && nodes[id].attemptIds.length)
    const last = own.filter((id) => !own.some((other) => nearest(other).includes(id)))
    rows.push({
      id: `${job}/`,
      name: '',
      who: '',
      mark: marks.includes('fail') ? 'fail'
        : marks.includes('ask') ? 'ask'
        : marks.every((mark) => mark === 'done') ? 'done'
        : working ? 'run' : 'wait',
      lane: 0,
      from: last.map((id) => own.indexOf(id)),
      since: working ? started.get(working) : undefined,
      log: speaks,
      returns: 0
    })
  }
  return rows
}

// An approval names full commits and the commands to read them. The first line carries the decision.
function approval(shown: any): Pick<Question, 'text' | 'candidate' | 'details'> {
  const short = (text: string) => text.replace(/\b[0-9a-f]{40}\b/g, (sha) => sha.slice(0, 7))
  const change = shown.delivery
  return {
    text: short(shown.message.split('\n')[0]),
    candidate: change?.candidateSha && {
      version: short(change.candidateSha),
      files: change.filesChanged,
      added: change.additions,
      removed: change.deletions
    },
    details: `${shown.message}\n\n${shown.subject}\n${shown.revision}`
  }
}

export function question(shown: any, summary: any): Question {
  const job = summary.jobs.find((one: any) => one.jobId === shown.jobId)
  return {
    id: shown.requestId,
    jobId: shown.jobId,
    task: job ? Object.values(taskTitle(job)).filter(Boolean).join(' ') : shown.nodeId,
    kind: shown.kind,
    ...(shown.kind === 'approval' ? approval(shown) : { text: shown.message })
  }
}

function phase(summary: any): Run['phase'] {
  switch (summary.state) {
    case 'queued': return 'queued'
    case 'succeeded': return 'done'
    case 'cancelled': return 'cancelled'
    default:
      if (!summary.live) return 'stopped'
      return summary.mode === 'normal' ? 'running' : 'paused'
  }
}

export const hasResult = (summary: any): boolean =>
  summary.state === 'succeeded' && !!summary.gitResult?.resultSha && summary.gitResult.resultSha !== summary.gitResult.baseSha

const STATES: Record<string, Mark> = { succeeded: 'done', cancelled: 'cancel', running: 'run' }

/** A line of the list. Until the summary is read, it says only what ap history knows. */
export function row(line: any, summary: any, branch: string, merged: boolean | undefined): Row {
  const from = String(line.branch ?? '').replace('refs/heads/', '')
  const base = {
    id: line.runId,
    open: !line.closed,
    branch: from && from !== branch ? from : undefined
  }
  if (!summary) return { ...base, title: line.workflow ?? '', mark: STATES[line.state] ?? 'wait' }

  const now = phase(summary)
  const { ready, total } = progress(summary)
  return {
    ...base,
    title: title(summary),
    phase: now,
    mark: summary.counts.requests && !line.closed ? 'ask' : summary.state === 'attention' ? 'fail' : STATES[summary.state] ?? 'wait',
    ready,
    total,
    at: number(summary.finishedAt) ?? number(summary.startedAt),
    merged
  }
}

export function run(
  summary: any,
  extra: { open?: Run['open']; question?: Question } & Partial<Pick<Result, 'merged' | 'folder' | 'obstacle'>>
): Run {
  const failed = summary.attention.find((one: any) => one.kind === 'failed')
  const job = failed && summary.jobs.find((one: any) => one.jobId === failed.jobId)
  const git = summary.gitResult
  const now = phase(summary)

  return {
    id: summary.runId,
    title: title(summary),
    ...progress(summary),
    phase: now,
    live: summary.live,
    since: number(summary.startedAt),
    finishedAt: number(summary.finishedAt),
    durationMs: number(summary.durationMs),
    tasks: tasks(summary),
    open: extra.open,
    question: extra.question,
    moreQuestions: Math.max(0, summary.counts.requests - 1),
    failure: failed && {
      task: job ? Object.values(taskTitle(job)).filter(Boolean).join(' ') : failed.jobId,
      step: String(failed.nodeId ?? '').replace(`${failed.jobId}/`, ''),
      reason: failed.reason ?? ''
    },
    result: hasResult(summary) ? {
      files: git.filesChanged,
      added: git.additions,
      removed: git.deletions,
      branch: String(git.sourceBranch).replace('refs/heads/', ''),
      complete: git.complete,
      merged: extra.merged ?? false,
      folder: extra.folder,
      obstacle: extra.obstacle
    } : undefined
  }
}
