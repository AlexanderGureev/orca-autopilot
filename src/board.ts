// What goes on in all projects at once, by what it wants from the person. No processes here.
import type { Board, Calm, Mark, Need, Take, Work } from './protocol.ts'
import { current, own, type Project, type Run } from './runs.ts'
import type { Story } from './story.ts'
import { phase, progress, questions, taskName, tasks, taskTitle } from './view.ts'

export interface Place {
  project: Project
  run: Run
}

/** A question, a failure or a halt that only the person can move. */
export interface Want {
  key: string
  node?: string
  job?: string
  attempt?: string
  request?: string
  stopped?: boolean
}

/**
 * Every open run once. The worktrees of a repository all list its runs, so a run belongs to the one
 * on its branch. When nobody has that branch any more, the first of them answers for it.
 */
export function places(projects: Iterable<Project>): Place[] {
  const found = new Map<string, Place>()
  for (const project of projects) {
    for (const run of project.runs.values()) {
      if (run.row.closed || !run.summary) continue
      if (own(project, run) || !found.has(run.id)) found.set(run.id, { project, run })
    }
  }
  return [...found.values()]
}

/** `done` holds what the person has settled already: a summary may still name it for a moment. */
export function wants({ run: { id, row, summary } }: Place, done: Set<string>, starting: boolean): Want[] {
  if (row.closed || !summary) return []
  const open = questions(summary)
  if (open.length) {
    return open.filter((one: any) => !done.has(one.requestId)).map((one: any): Want =>
      ({ key: one.requestId, node: one.nodeId, job: one.jobId, attempt: one.attemptId, request: one.requestId }))
  }
  // A driver on its way takes care of the rest.
  if (starting) return []
  const failed = summary.attention.find((one: any) => one.kind === 'failed')
  const want: Want | undefined = failed ? { key: `${id} ${failed.attemptId ?? failed.nodeId}`, node: failed.nodeId, job: failed.jobId, attempt: failed.attemptId }
    // What the person has stopped waits for them quietly, like a pause.
    : phase(summary) === 'stopped' && summary.mode !== 'stopped' ? { key: `${id} ${summary.cursor}`, stopped: true } : undefined
  return want && !done.has(want.key) ? [want] : []
}

const names = ({ project, run }: Place): { project: string; name: string; branch: string; run: string } =>
  ({ project: project.id, name: project.name, branch: String(run.row.branch ?? project.branch).replace('refs/heads/', ''), run: run.id })

export function need(place: Place, want: Want, said: { kind: string; text: string }, story: Story): Need {
  const { summary } = place.run
  const job = summary.jobs.find((one: any) => one.jobId === want.job)
  const attempt = want.attempt ? story.attempts.get(want.attempt) : undefined
  const { ready, total } = progress(summary)
  return {
    ...names(place), key: want.key, kind: want.request ? (said.kind === 'approval' || said.kind === 'retry' ? said.kind : 'question') : want.stopped ? 'stopped' : 'failure',
    task: job ? taskName(job) : '', step: String(want.node ?? '').replace(`${want.job}/`, ''), text: said.text, ready, total, since: attempt?.end ?? attempt?.start
  }
}

export function work(place: Place, story: Story): Work {
  const { summary } = place.run
  const { direct, ready, total } = progress(summary)
  const all = tasks(summary, story)
  const busy = all.find((one) => one.now)
  // A direct workflow is one task, so its line is made of steps.
  const marks = direct
    ? Array.from({ length: total }, (_, i): Mark => (i < ready ? 'done' : i === ready ? 'run' : 'wait'))
    : all.map((one) => one.mark)
  return {
    ...names(place), marks, since: typeof summary.startedAt === 'number' ? summary.startedAt : undefined,
    now: busy && { ...busy.now!, task: direct ? taskTitle(summary.jobs[0]).name : busy.name }
  }
}

export function take(place: Place): Take {
  const { gitResult, jobs } = place.run.summary
  return { ...names(place), tasks: jobs.length, files: gitResult.filesChanged, added: gitResult.additions, removed: gitResult.deletions }
}

function calm(project: Project, merged: boolean | undefined): Calm {
  const run = current(project)
  const about = { project: project.id, name: project.name, branch: project.branch }
  if (project.problem || run?.problem) return { ...about, problem: true }
  if (!run?.summary) return about
  const { finishedAt, startedAt } = run.summary
  const { ready, total } = progress(run.summary)
  const at = [finishedAt, startedAt].find((one) => typeof one === 'number')
  return { ...about, phase: phase(run.summary), ready, total, at, merged }
}

/** `merged` tells about the last results of the projects, as far as they have one. */
export function board(projects: Project[], needs: Need[], works: Work[], takes: Take[], merged: Map<string, boolean>): Board {
  const shown = new Set([...needs, ...works, ...takes].map((one) => one.project))
  const kin = (one: Project) => projects.filter((other) => other !== one && other.projectId && other.projectId === one.projectId)
  // A worktree without a run of its own says nothing new, and a folder opened for a review is one too.
  const idle = projects.filter((one) => !shown.has(one.id) && (current(one) || !kin(one).some((other) => current(other) || shown.has(other.id))))
  const all: Board = {
    needs: needs.toSorted((a, b) => (a.since ?? Infinity) - (b.since ?? Infinity)),
    works, takes,
    calm: idle.map((one) => calm(one, merged.get(one.id))).sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
  }
  // The branch matters only where a project is there twice.
  const rows = [...all.needs, ...all.works, ...all.takes, ...all.calm]
  const twice = (row: { name: string; branch?: string }) => rows.some((other) => other.name === row.name && other.branch !== row.branch)
  const extra = new Set(rows.filter(twice))
  for (const row of rows) if (!extra.has(row)) row.branch = undefined
  return all
}
