// Turns Autopilot's JSON into what the panel shows. No processes and no clock here.
import { halted, working } from './graph.ts'
import { firstLine } from './markdown.ts'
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

function label(job: any): string {
  const { key, name } = taskTitle(job)
  return /^\d+/.exec(key)?.[0] ?? (key || name)
}

/** The first and the last task of a run, by number where they have one. */
function ends(summary: any): string[] {
  const keys = summary.jobs.map(label)
  const sorted = [...new Set<string>(keys)].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  return [...new Set([sorted[0]!, sorted.at(-1)!])]
}

const branchName = (...parts: string[]) => parts.map((part) => part.replace(/[^\w-]+/g, '-')).join('-')

/** The name of the workspace and branch for a result: result-010-014. */
export const resultName = (summary: any): string => branchName('result', ...ends(summary))

/** The same for the version of a task that waits for an approval: version-010. */
export const versionName = (job: any): string => branchName('version', label(job))

export function title(summary: any): string {
  if (!summary.jobs.length) return ''
  if (summary.jobs.length > 1) return ends(summary).join('–')
  return taskName(summary.jobs[0])
}

/** Tasks of a queue, or steps of a direct workflow. */
export function progress(summary: any): { direct: boolean; ready: number; total: number } {
  const direct = !summary.queueWorkspace
  const { steps } = summary.counts
  return direct
    ? { direct, ready: steps.succeeded + steps.skipped, total: steps.total }
    : { direct, ready: tasks(summary).filter((task) => task.mark === 'done').length, total: summary.jobs.length }
}

/** The steps that were cut off, as far as the person has not let them start anew. */
export const cut = (summary: any): any[] => halted(summary).filter((one) => one.requestId)

/** The requests that wait for an answer. A step that was cut off only waits for the run to go on. */
export function questions(summary: any): any[] {
  const waits = new Set(cut(summary))
  return summary.attention.filter((one: any) => one.requestId && !waits.has(one))
}

const nameOf = (job: any): string => {
  const { key, name } = taskTitle(job)
  return key || name
}
const waitsFor = (job: any): string[] => [...new Set<string>([...job.dependencies, ...job.after])]

/** What the person can still change about the tasks that have not started. */
function free(jobs: any[], story: Story | undefined): Map<string, NonNullable<Task['free']>> {
  const begun = new Set([...story?.attempts.values() ?? []].map((one) => one.job))
  const waiting = jobs.filter((job) => !begun.has(job.jobId) && !/^(completed|cancelled)$/.test(job.progress.kind))
  return new Map(waiting.map((job) => [job.jobId, { holds: jobs.filter((other) => waitsFor(other).includes(job.jobId)).map(nameOf) }]))
}

const AGENTS = 4

export function tasks(summary: any, story?: Story, open = false): Task[] {
  const jobs: any[] = summary.jobs
  const byId = new Map(jobs.map((job) => [job.jobId, job]))
  const active = working(summary)
  const idle = new Set(halted(summary).map((one) => one.jobId))
  for (const one of questions(summary)) idle.delete(one.jobId)
  const places = open ? free(jobs, story) : undefined

  return jobs.map((job) => {
    const kind = MARKS[job.progress.kind] ?? 'wait'
    // Nothing runs without a driver, whatever was dispatched before it died.
    const mark = (kind === 'run' && !summary.live) || (kind === 'ask' && idle.has(job.jobId)) ? 'wait' : kind
    const after = mark === 'wait'
      ? waitsFor(job).map((id) => byId.get(id)).filter((other) => other && other.progress.kind !== 'completed').map(nameOf)
      : []
    const own = [...(story?.attempts.values() ?? [])].filter((one) => one.job === job.jobId && !/^@/.test(one.node))
    const agents = [...new Set(own.filter((one) => one.kind === 'agent').map((one) => one.who))].slice(0, AGENTS)
    const git = new Set(own.filter((one) => /^git\./.test(one.uses)).map((one) => one.node))
    const conflict = own.some((one) => one.kind === 'agent' && git.has(one.node)) || undefined
    return { id: job.jobId, ...taskTitle(job), mark, after, agents, conflict, ...span(own, active), now: mark === 'run' ? now(job.jobId, summary, story) : undefined, free: places?.get(job.jobId) }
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
  return questions(summary).length ? undefined : tasks(summary).find((task) => task.mark === 'run')?.id
}

/** A document of the version under approval, by its Git object. */
export interface Document {
  file: string
  sha: string
  text: string
}

const ACCEPT = 'accept-criteria'

/** The documents that an approval of criteria tells the owner to read, as Git names them. */
export const documentNames = (shown: any): string[] => shown.subject !== ACCEPT ? []
  : [...shown.message.matchAll(/ cat-file blob (['"]?)([0-9a-f]{40}:.+)\1$/gm)].map((match) => match[2])

/**
 * Items of a spec by their numbers, word for word. A spec numbers its requirements too, so only the
 * section of criteria counts, or the only numbered section there is. Nobody should approve a wrong
 * line: when the place is not clear, there is no text and the person reads the whole spec.
 */
export function criteria(spec: string, numbers: number[]): string | undefined {
  const sections = [{ named: false, items: new Map<number, string[]>(), twice: false }]
  let item: string[] | undefined
  let fence = ''
  for (const line of spec.replace(/^\+\+\+\r?\n[^]*?\n\+\+\+\r?\n/, '').split(/\r?\n/)) {
    const section = sections.at(-1)!
    const mark = /^ *(```+|~~~+)/.exec(line)?.[1]
    if (mark && (!fence || mark.startsWith(fence))) fence = fence ? '' : mark
    else if (!fence) {
      const heading = /^(#{1,6})\s+(.*)/.exec(line)
      const start = /^(\d+)[.)]\s/.exec(line)
      if (heading) {
        item = undefined
        // Smaller headings only divide their section.
        if (heading[1]!.length > 2) continue
        sections.push({ named: heading[1] === '##' && /criteri|критери/i.test(heading[2]!), items: new Map(), twice: false })
        continue
      }
      if (start) {
        const number = Number(start[1])
        section.twice ||= section.items.has(number)
        section.items.set(number, (item = []))
      } else if (/^\S/.test(line) && item?.at(-1) === '') item = undefined
    }
    item?.push(line)
  }

  const listed = sections.filter((one) => one.items.size)
  const named = listed.filter((one) => one.named)
  const [only, more] = named.length ? named : listed
  if (!only || more || only.twice || !numbers.length || !numbers.every((one) => only.items.has(one))) return undefined
  return numbers.map((one) => only.items.get(one)!.join('\n').trimEnd()).join('\n')
}

const short = (text: string) => text.replace(/\b[0-9a-f]{40}\b/g, (sha) => sha.slice(0, 7))

/** What a person has to see before the answer: the criteria with their documents, or the approved value itself. */
function subject(shown: any, summary: any, documents: Document[]): Pick<Question, 'criteria' | 'subject'> {
  if (shown.subject === ACCEPT) {
    const numbers = (/\[([\d, ]+)\]/.exec(shown.message)?.[1] ?? '').split(',').map(Number)
    return {
      criteria: { numbers, text: documents.map((one) => criteria(one.text, numbers)).find(Boolean) },
      subject: documents.map(({ file, sha }) => ({ name: file, file, sha }))
    }
  }
  const { value, artifact } = shown.inputs?.subject ?? {}
  const kept = (summary.artifacts ?? []).some((one: any) => one.sha256 === artifact)
  return { subject: outputs({ subject: value }, new Map(artifact ? [['subject', kept ? artifact : '']] : [])) }
}

// An approval names full commits and the commands to read them. They are in the details.
function approval(shown: any, summary: any, documents: Document[]): Omit<Question, 'id' | 'jobId' | 'task' | 'kind'> {
  const change = shown.delivery
  return {
    text: short(shown.subject === ACCEPT ? shown.message.split('\n')[0] : shown.message),
    ...subject(shown, summary, documents),
    candidate: change?.candidateSha && {
      version: short(change.candidateSha),
      files: change.filesChanged,
      added: change.additions,
      removed: change.deletions
    },
    details: `${shown.message}\n\n${shown.subject}\n${shown.revision}`
  }
}

/** A question in one line. The criteria of an approval say nothing without their spec. */
export const gist = (shown: any): string => (shown.subject === ACCEPT || shown.retry ? '' : firstLine(shown.message))

/** The path of a step without its task. */
const stepOf = ({ nodeId, jobId }: any): string => String(nodeId ?? '').replace(`${jobId}/`, '')

export function question(shown: any, summary: any, documents: Document[] = []): Question {
  const job = summary.jobs.find((one: any) => one.jobId === shown.jobId)
  return {
    id: shown.requestId,
    jobId: shown.jobId,
    task: job ? taskName(job) : shown.nodeId,
    kind: shown.kind,
    retry: shown.retry ? stepOf(shown) : undefined,
    ...(shown.kind === 'approval' ? approval(shown, summary, documents) : { text: shown.message })
  }
}

export function phase(summary: any): Run['phase'] {
  switch (summary.state) {
    case 'queued': return 'queued'
    case 'succeeded': return 'done'
    case 'cancelled': return 'cancelled'
    default:
      if (!summary.live) return 'stopped'
      if (summary.mode === 'stopped' || summary.mode === 'abandon') return 'stopping'
      return summary.mode === 'normal' ? 'running' : 'paused'
  }
}

export const hasResult = (summary: any): boolean =>
  summary.state === 'succeeded' && !!summary.gitResult?.resultSha && summary.gitResult.resultSha !== summary.gitResult.baseSha

/** The same, or what a cancelled queue had finished by then. It is there to take but asks for nothing. */
export const canTake = (summary: any): boolean =>
  hasResult(summary) || (summary.state === 'cancelled' && !!summary.gitResult?.partial && summary.gitResult.resultSha !== summary.gitResult.baseSha)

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
    mark: questions(summary).length && !line.closed ? 'ask' : summary.state === 'attention' ? 'fail' : STATES[summary.state] ?? 'wait',
    ready,
    total,
    at: number(summary.finishedAt) ?? number(summary.startedAt),
    merged
  }
}

export function run(
  summary: any,
  extra: { story?: Story; arrange?: boolean; open?: Run['open']; question?: Question; failure?: Pick<NonNullable<Run['failure']>, 'reason' | 'again' | 'operation' | 'next'> }
    & Partial<Pick<Result, 'merged' | 'folder' | 'obstacle'>>
): Run {
  const failed = summary.attention.find((one: any) => one.kind === 'failed')
  const job = failed && summary.jobs.find((one: any) => one.jobId === failed.jobId)
  const git = summary.gitResult
  const now = phase(summary)
  const names = new Map<string, string>(summary.jobs.map((one: any) => [one.jobId, summary.queueWorkspace ? nameOf(one) : '']))
  const again = cut(summary).map((one) => ({ request: one.requestId, task: names.get(one.jobId) ?? '', step: stepOf(one) }))

  return {
    id: summary.runId,
    title: title(summary),
    ...progress(summary),
    phase: now,
    live: summary.live,
    since: number(summary.startedAt),
    finishedAt: number(summary.finishedAt),
    durationMs: number(summary.durationMs),
    tasks: tasks(summary, extra.story, extra.arrange),
    open: extra.open,
    question: extra.question,
    moreQuestions: Math.max(0, questions(summary).length - 1),
    cut: again.length ? again : undefined,
    failure: failed && {
      task: job ? taskName(job) : failed.jobId,
      node: String(failed.nodeId ?? ''),
      step: stepOf(failed),
      reason: extra.failure?.reason ?? '',
      again: extra.failure?.again,
      operation: extra.failure?.operation,
      next: extra.failure?.next
    },
    result: canTake(summary) ? {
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
