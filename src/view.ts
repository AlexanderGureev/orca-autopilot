// Turns Autopilot's JSON into what the panel shows. No processes and no clock here.
import { working } from './graph.ts'
import type { Mark, Output, Question, Result, Row, Run, Task } from './protocol.ts'
import { program, span, type Story } from './story.ts'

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

/** A file name or a workflow repeats what the other one says, so a task may have only one of them. */
export function taskTitle(job: any): { key: string; name: string } {
  // A direct workflow is one job that comes from no source.
  const key: string = job.spec ?? job.source?.key ?? (/^J\d+$/.test(job.jobId) ? job.jobId : '')
  const file = String(job.path ?? job.source?.document?.path ?? '').split('/').pop() ?? ''
  const stem = file.replace(/\.[^.]+$/, '')
  if (stem && key.replace(/\.[^.]+$/, '') === stem) return { key: '', name: stem }
  const name = stem.startsWith(key) ? stem.slice(key.length).replace(/^-/, '') : stem
  if (!name && job.source) return { key: '', name: key }
  return { key, name: name || job.workflow }
}

export const taskName = (job: any): string => Object.values(taskTitle(job)).filter(Boolean).join(' ')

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
  return taskName(summary.jobs[0])
}

/** Tasks of a queue, or steps of a direct workflow. */
function progress(summary: any): { direct: boolean; ready: number; total: number } {
  const direct = !summary.queueWorkspace
  const { steps } = summary.counts
  return direct
    ? { direct, ready: steps.succeeded + steps.skipped, total: steps.total }
    : { direct, ready: tasks(summary).filter((task) => task.mark === 'done').length, total: summary.jobs.length }
}

const AGENTS = 4

export function tasks(summary: any, story?: Story): Task[] {
  const jobs: any[] = summary.jobs
  const byId = new Map(jobs.map((job) => [job.jobId, job]))
  const active = working(summary)

  return jobs.map((job) => {
    const kind = MARKS[job.progress.kind] ?? 'wait'
    // Nothing runs without a driver, whatever was dispatched before it died.
    const mark = kind === 'run' && !summary.live ? 'wait' : kind
    const after = mark === 'wait'
      ? [...new Set<string>([...job.dependencies, ...job.after])]
          .map((id) => byId.get(id))
          .filter((other) => other && other.progress.kind !== 'completed')
          .map((other) => taskTitle(other))
          .map(({ key, name }) => key || name)
      : []
    const own = [...(story?.attempts.values() ?? [])].filter((one) => one.job === job.jobId && !/^@/.test(one.node))
    const agents = [...new Set(own.filter((one) => one.kind === 'agent').map((one) => one.who))].slice(0, AGENTS)
    const git = new Set(own.filter((one) => /^git\./.test(one.uses)).map((one) => one.node))
    const conflict = own.some((one) => one.kind === 'agent' && git.has(one.node)) || undefined
    return { id: job.jobId, ...taskTitle(job), mark, after, agents, conflict, ...span(own, active), now: mark === 'run' ? now(job.jobId, summary, story) : undefined }
  })
}

/** What works in a task right now, for the line under a task that is not open. */
function now(job: string, summary: any, story: Story | undefined): Task['now'] {
  const busy = summary.executors.filter((one: any) => one.jobId === job && one.executor.kind !== 'git')
  if (!busy.length) return undefined
  const { nodeId, executor } = busy[0]
  // A Git step starts with a phase of its own. Its check and its agent come after that.
  const git = [...(story?.attempts.values() ?? [])].some((one) => one.node === nodeId && /^git\./.test(one.uses))
  return {
    kind: executor.kind === 'agent' ? (git ? 'merge' : 'agent') : git ? 'commit' : 'program',
    name: git ? '' : nodeId.replace(`${job}/`, '').replace(/\/\d+$/, ''),
    who: git && executor.kind !== 'agent' ? '' : executor.executor ?? program([executor.program]),
    more: busy.length - 1
  }
}

const TEXT = 16_000

/** What a step or a task returned. Commits and trees are not for reading. */
export function outputs(values: Record<string, any>, files: Map<string, string>): Output[] {
  return Object.entries(values).flatMap(([name, value]): Output[] => {
    if (value === undefined || value === null || value === '' || /^[0-9a-f]{40}$/.test(String(value))) return []
    if (files.has(name)) return [{ name, file: String(value).split('/').pop()!, sha: files.get(name) || undefined }]
    const flat = Array.isArray(value) && value.every((one) => typeof one !== 'object') ? value.join(', ') : value
    const json = typeof flat === 'object' || undefined
    return [{ name, text: (json ? JSON.stringify(flat, null, 1) : String(flat)).slice(0, TEXT), json }]
  })
}

/** The result of a finished task, with the files Autopilot keeps for it. */
export function taskOutputs(details: any, summary: any): Output[] {
  if (details.result?.status !== 'succeeded') return []
  const kept = new Set((summary.artifacts ?? []).map((one: any) => one.sha256))
  const all = Object.entries<any>(details.result.outputs ?? {})
  return outputs(
    Object.fromEntries(all.map(([name, one]) => [name, one.value])),
    new Map(all.filter(([, one]) => one.artifact).map(([name, one]) => [name, kept.has(one.artifact) ? one.artifact : '']))
  )
}

/** The task the panel opens until the person picks another: the only one, or the first that works now. */
export function activeTask(summary: any): string | undefined {
  if (summary.jobs.length === 1) return summary.jobs[0].jobId
  return summary.counts.requests ? undefined : tasks(summary).find((task) => task.mark === 'run')?.id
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
    task: job ? taskName(job) : shown.nodeId,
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
  extra: { story?: Story; open?: Run['open']; question?: Question; failure?: Pick<NonNullable<Run['failure']>, 'reason' | 'again'> }
    & Partial<Pick<Result, 'merged' | 'folder' | 'obstacle'>>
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
    tasks: tasks(summary, extra.story),
    open: extra.open,
    question: extra.question,
    moreQuestions: Math.max(0, summary.counts.requests - 1),
    failure: failed && {
      task: job ? taskName(job) : failed.jobId,
      node: String(failed.nodeId ?? ''),
      step: String(failed.nodeId ?? '').replace(`${failed.jobId}/`, ''),
      reason: extra.failure?.reason ?? '',
      again: extra.failure?.again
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
