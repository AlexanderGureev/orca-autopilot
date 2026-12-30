// Projects and their runs. Open runs are followed all the time, closed ones are read once on demand:
// they do not change any more.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import { ApError, call, each, follow, type Stream } from './ap.ts'
import { newStory, type Story, tell } from './story.ts'
import { canTake, questions } from './view.ts'

const NEAR_MS = 3_000
const BOARD_MS = 10_000
const FAR_MS = 30_000
// A driver takes a moment to start, and the person who started it is looking.
const SOON_MS = 400
const START_MS = 10_000

export interface Run {
  id: string
  /** The line of ap history. Its state may be null while the run is being written. */
  row: any
  summary?: any
  problem?: ApError
  story: Story
  reading?: Promise<void>
  stream?: Stream
  /** Of an open queue on screen: the project has other definitions by now. */
  outdated?: boolean
  merged?: { key: string; value: boolean }
}

export interface Project {
  id: string
  name: string
  path: string
  branch: string
  projectId?: string | null
  /** Newest first, as ap history lists them. */
  runs: Map<string, Run>
  /** The run the person picked in the list. Without it the panel shows the current one. */
  picked?: string
  problem?: ApError
  checking?: boolean
  /** A new run has to be noticed at once even while nobody looks. */
  soon?: boolean
  /** A driver was started for a run that stood at this cursor. It has until then to show itself. */
  expected?: { run: string; cursor?: number; until: number }
  timer?: ReturnType<typeof setTimeout>
}

export const short = (branch: string | null | undefined) => (branch ?? '').replace('refs/heads/', '')
const known = (error: unknown) => (error instanceof ApError ? error : new ApError('reply', String(error)))

/** Every worktree of a repository lists the runs of all branches. */
export const own = (project: Project, run: Run) => !run.row.branch || short(run.row.branch) === project.branch

/** Cancelled with nothing to take. A person can do nothing more with it, so only the list of runs keeps it. */
const gone = ({ summary }: Run): boolean => summary?.state === 'cancelled' && !canTake(summary)

export function current(project: Project): Run | undefined {
  const runs = [...project.runs.values()].filter((run) => own(project, run))
  const open = runs.filter((run) => !run.row.closed && !gone(run))
  // A cancelled queue leaves a clean screen. A cancelled workflow gives it back to the run before.
  const last = runs.find((run) => run.row.queueWorkspace || !gone(run))
  // The queue is the main work. A direct workflow beside it does not take the screen over.
  return open.find((run) => run.row.queueWorkspace) ?? open[0] ?? (last && !gone(last) ? last : undefined)
}

export const shown = (project: Project): Run | undefined =>
  (project.picked && project.runs.get(project.picked)) || current(project)

export const asks = (run: Run): boolean => !run.row.closed && !!run.summary && questions(run.summary).length > 0

/** What of a project is on screen: all its runs, one run, or its line among all projects. */
export type Watched = 'list' | 'run' | 'board' | undefined

export class Follower {
  readonly projects = new Map<string, Project>()
  command = ''
  private stopped = false
  private orca: OrcaWorkerApi
  private changed: (project?: Project) => void
  private watched: (project: Project) => Watched
  private settle: (project: Project) => Promise<{ changed: Run[]; soon: boolean }>

  /**
   * `watched` says what of the project is on screen now. `settle` prepares the runs that have just
   * appeared, names those it changed and asks to look for new ones sooner.
   */
  constructor(
    orca: OrcaWorkerApi, changed: (project?: Project) => void, watched: (project: Project) => Watched,
    settle: (project: Project) => Promise<{ changed: Run[]; soon: boolean }>
  ) {
    this.orca = orca
    this.changed = changed
    this.watched = watched
    this.settle = settle
  }

  async discover(): Promise<void> {
    const { workspaces } = await this.orca.host.call('workspace.list')
    const seen = new Set<string>()
    for (const one of workspaces) {
      if (one.hostId && one.hostId !== 'local') continue
      // Orca also lists the detached worktrees in which Autopilot's own agents work.
      if (one.kind === 'worktree' && !one.branch) continue
      if (!existsSync(join(one.path, 'autopilot.toml'))) continue
      seen.add(one.id)

      const info = { name: one.project ?? one.name, branch: short(one.branch), projectId: one.projectId }
      const project = this.projects.get(one.id)
      if (project) Object.assign(project, info)
      else {
        this.projects.set(one.id, { id: one.id, path: one.path, runs: new Map(), ...info })
        void this.check(this.projects.get(one.id)!)
      }
    }
    for (const project of [...this.projects.values()]) if (!seen.has(project.id)) this.forget(project)
  }

  async check(project: Project): Promise<void> {
    if (this.stopped || project.checking) return
    project.checking = true
    clearTimeout(project.timer)

    try {
      const { runs } = await call(this.command, project.path, ['history'])
      const before = project.runs
      project.runs = new Map(runs.map((row: any) => {
        const run = before.get(row.runId) ?? { id: row.runId, row, story: newStory() }
        run.row = row
        return [run.id, run]
      }))
      for (const [id, run] of before) if (!project.runs.has(id)) run.stream?.stop()
      project.problem = undefined
      await this.read(project)
      await this.compare(project)
      const { changed, soon } = await this.settle(project)
      project.soon = soon
      for (const run of changed) await this.status(project, run)
    } catch (error) {
      project.problem = known(error)
    }

    project.checking = false
    this.schedule(project)
    if (this.projects.get(project.id) === project) this.changed(project)
  }

  /** Reads the summaries that the screen and the status bar need and do not have. */
  async read(project: Project): Promise<void> {
    const all = this.watched(project) === 'list'
    const onScreen = shown(project)
    const some = [...project.runs.values()].filter((run) => {
      if (run.stream || (run.row.closed && run.summary?.runId && !run.summary.active)) return false
      return all || run === onScreen || (!run.row.closed && (own(project, run) || this.lost(run)))
    })
    await each(some, async (run) => {
      await this.status(project, run)
      if (all) this.changed()
    })
  }

  /** Only the queue of the branch is compared with the project, and only while the person looks at it. */
  private async compare(project: Project): Promise<void> {
    const run = shown(project)
    if (this.watched(project) !== 'run' || run !== current(project) || !run?.row.queueWorkspace || run.row.closed) return
    // Before 1.6.2 a queue did not tell, and not knowing is no reason to worry anybody.
    const queue = await call(this.command, project.path, ['queue']).catch(() => undefined)
    run.outdated = queue?.runId === run.id && queue.definitionsChanged === true
  }

  /** The branch of the run is in no workspace any more, but its questions still wait. */
  private lost(run: Run): boolean {
    return ![...this.projects.values()].some((one) => own(one, run) && one.runs.has(run.id))
  }

  async status(project: Project, run: Run): Promise<void> {
    try {
      run.summary = await call(this.command, project.path, ['status', '--run', run.id])
      run.problem = undefined
    } catch (error) {
      run.problem = known(error)
      return
    }
    if (run.summary.live && !run.stream && this.holds(project, run)) this.watch(project, run)
  }

  private watch(project: Project, run: Run): void {
    run.stream = follow(this.command, project.path, ['watch', '--run', run.id], (summary) => {
      run.summary = summary
      if (this.holds(project, run)) this.changed(project)
    }, () => {
      run.stream = undefined
      void this.check(project)
    })
  }

  private holds(project: Project, run: Run): boolean {
    return !this.stopped && this.projects.get(project.id) === project && project.runs.get(run.id) === run
  }

  private schedule(project: Project): void {
    clearTimeout(project.timer)
    if (this.stopped || this.projects.get(project.id) !== project) return
    const { expected } = project
    if (expected && (Date.now() > expected.until || project.runs.get(expected.run)?.summary?.live)) project.expected = undefined
    const watched = this.watched(project)
    const pause = project.expected ? SOON_MS : project.soon || (watched && watched !== 'board') ? NEAR_MS : watched ? BOARD_MS : FAR_MS
    project.timer = setTimeout(() => void this.check(project), pause)
  }

  /** Reads what the event log has gained since the last time. */
  async story(project: Project, run: Run): Promise<Story> {
    while (run.reading || run.story.cursor < run.summary.cursor) {
      const from = run.story.cursor
      run.reading ??= new Promise<void>((done) => {
        follow(this.command, project.path, ['events', '--run', run.id, '--since', String(from)], (record) => tell(run.story, record), done)
      }).finally(() => (run.reading = undefined))
      await run.reading
      if (run.story.cursor === from) break
    }
    return run.story
  }

  /**
   * Looks more often until the driver that was just started works. With a cursor, any new event of the
   * run also tells that it has started.
   */
  expect(project: Project, run: Run, cursor?: number): void {
    project.expected = { run: run.id, cursor, until: Date.now() + START_MS }
  }

  /** Whether a driver is on its way, so another one would only find the run taken. */
  starting(project: Project, run: Run): boolean {
    const { expected } = project
    return !!expected && expected.run === run.id && Date.now() < expected.until && !run.summary.live
      && (expected.cursor === undefined || expected.cursor === run.summary.cursor)
  }

  /** Resolves once the driver on its way shows itself or has had its time. */
  async started(project: Project, run: Run): Promise<void> {
    while (this.starting(project, run) && !this.stopped) await new Promise((next) => setTimeout(next, SOON_MS))
  }

  /** The run of a workflow that was just started, once it shows itself among the known ones. */
  async appeared(project: Project, workflow: string, known: Set<string>): Promise<Run | undefined> {
    for (const until = Date.now() + START_MS; Date.now() < until && !this.stopped; ) {
      await this.check(project)
      const run = [...project.runs.values()].find((one) => !known.has(one.id) && one.row.workflow === workflow)
      if (run) return run
      await new Promise((next) => setTimeout(next, SOON_MS))
    }
    return undefined
  }

  private forget(project: Project): void {
    clearTimeout(project.timer)
    for (const run of project.runs.values()) run.stream?.stop()
    this.projects.delete(project.id)
  }

  clear(): void {
    for (const project of [...this.projects.values()]) this.forget(project)
  }

  stop(): void {
    this.stopped = true
    this.clear()
  }
}
