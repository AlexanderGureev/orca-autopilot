// Who does which step. An open run is changed by `ap switch`, and Autopilot decides what that touches.
// The choice for the next runs lives in the settings of the plugin, by project. A new run gets it with
// the same command, so autopilot.toml stays as it is and the journal of the run tells the whole story.
import type { OrcaWorkerApi } from 'orca/worker'
import { ApError, call, each } from './ap.ts'
import { graph } from './graph.ts'
import type { Choice, Crew, Hand, Post } from './protocol.ts'
import { own, type Project, type Run } from './runs.ts'

type Kept = {
  /** By operation. */
  choices: Record<string, Choice>
  /** The open runs that have it already, or were there before the choice. */
  runs: string[]
}

export const isOpen = (run: Run | undefined): run is Run =>
  !!run?.summary && !run.row.closed && !/^(succeeded|cancelled)$/.test(run.summary.state)

/** A queue whose tasks were all removed. Whoever comes next is as new to it as to a new run. */
export const isEmpty = (run: Run): boolean => run.summary?.jobs.length === 0

const handOf = ({ name, executor, model, effort }: any): Hand => ({ name, executor, model, effort })
const same = (a: Choice | undefined, b: Choice | undefined) =>
  !!a && !!b && a.agent === b.agent && a.model === b.model && a.effort === b.effort

/** What the person has changed about an agent. The rest stays with the project and follows its edits. */
function choiceOf(hand: Hand, agents: Hand[]): Choice {
  const declared = agents.find((one) => one.name === hand.name)
  return {
    agent: hand.name,
    ...(hand.model && hand.model !== declared?.model && { model: hand.model }),
    ...(hand.effort && hand.effort !== declared?.effort && { effort: hand.effort })
  }
}

interface Step {
  operation: string
  /** Missing for the agent that resolves merge conflicts. */
  step?: string
  hand?: Hand
}

/** The nodes of a task that call agents, in the order a person sees them. */
function stepsOf(job: string, nodes: Record<string, any>, run: Run): Step[] {
  const { rows } = graph(job, nodes, run.summary, run.story, new Map())
  const place = (id: string) => rows.findIndex((row) => id === row.id || id.startsWith(`${row.id}/`))
  return Object.entries(nodes).flatMap(([id, { planned, operation, executor, nextAgent }]) => {
    const git = /^git\./.test(operation)
    // Older versions of Autopilot tell the agent of a Git step only once it has worked.
    const past = git ? [...run.story.attempts.values()].find((one) => one.node === id && one.kind === 'agent')?.uses : undefined
    const called = planned.agentCall?.operation ?? past ?? (executor.kind === 'agent' ? operation : undefined)
    if (!called) return []
    // The items of a foreach are one step for a person.
    const step = git ? undefined : id.replace(`${job}/`, '').replace(/\/\d+(?=\/|$)/g, '')
    return [{ at: place(id), operation: called, step, hand: nextAgent && handOf(nextAgent) }]
  }).sort((a, b) => a.at - b.at)
}

export class CrewChoice {
  private settings: Pick<OrcaWorkerApi['settings'], 'get' | 'set'>
  private command: () => string
  private saving: Promise<unknown> = Promise.resolve()
  /** Choices that a run did not take, for the person to see. */
  readonly refused = new Map<string, { agent: string; operation: string; message: string }>()

  constructor(settings: Pick<OrcaWorkerApi['settings'], 'get' | 'set'>, command: () => string) {
    this.settings = settings
    this.command = command
  }

  async read(project: Project, run: Run | undefined): Promise<Crew> {
    const live = isOpen(run)
    const ap = this.command()
    const [declared, kept, tasks, plan] = await Promise.all([
      call(ap, project.path, ['get', 'agents']).catch((error) => {
        // Before 1.6.2 there was no such list, and nothing to switch with.
        throw error.code === 'invalid_request' ? new ApError('noCrew', error.message) : error
      }),
      this.kept(project),
      run?.summary ? this.steps(project, run) : [],
      live ? undefined : call(ap, project.path, ['plan'])
    ])
    const agents: Hand[] = declared.map(handOf)

    const posts = new Map<string, Post>()
    for (const { operation, step, hand } of tasks) {
      const post = posts.get(operation) ?? { operation, steps: [], hands: [], kept: false }
      posts.set(operation, post)
      if (step === undefined) post.merge = true
      else if (!post.steps.includes(step)) post.steps.push(step)
      if (hand && !post.hands.some((one) => same(choiceOf(one, []), choiceOf(hand, [])))) post.hands.push(hand)
    }

    if (live) {
      // A run of an older Autopilot has no agents to switch.
      const list = [...posts.values()].filter((post) => post.hands.length)
      for (const post of list) {
        post.choice = post.hands.length === 1 ? choiceOf(post.hands[0]!, agents) : undefined
        post.declared = run.story.operations[post.operation]
        post.kept = same(post.choice, kept.choices[post.operation])
      }
      return { live, posts: list.sort(last), agents }
    }

    // The next run follows the project as it is now. The last one only lends the names of its steps.
    const operations = Object.entries<string>(plan.agentOperations ?? {})
    const list = operations.map(([operation, name]): Post => {
      const { steps = [], merge } = posts.get(operation) ?? {}
      const choice = kept.choices[operation] ?? { agent: name }
      const agent = agents.find((one) => one.name === choice.agent) ?? { name: choice.agent, executor: choice.agent }
      return {
        operation, steps, merge, choice, declared: name, kept: !!kept.choices[operation],
        hands: [{ ...agent, model: choice.model ?? agent.model, effort: choice.effort ?? agent.effort }]
      }
    })
    const place = [...posts.keys()]
    const at = ({ operation }: Post) => (place.indexOf(operation) + 1 || place.length + 1)
    return { live, posts: list.sort((a, b) => at(a) - at(b)).sort(last), agents }
  }

  /** The agent steps of the unfinished tasks, or of all of them once none is left. */
  private async steps(project: Project, run: Run): Promise<Step[]> {
    const jobs: any[] = run.summary.jobs
    const waiting = jobs.filter((job) => !/^(completed|cancelled)$/.test(job.progress.kind))
    const all: string[] = (waiting.length ? waiting : jobs).map((job) => job.jobId)
    const found = await each(all, async (job) => {
      const { nodes } = await call(this.command(), project.path, ['inspect', job, '--run', run.id])
      return stepsOf(job, nodes, run)
    })
    return found.flat()
  }

  async choose(project: Project, run: Run | undefined, operation: string, choice: Choice, keep: boolean): Promise<void> {
    if (isOpen(run)) {
      await this.change(project, run, operation, choice)
      this.refused.delete(run.id)
      if (keep) await this.save(project, operation, choice)
      return
    }
    const { agentOperations } = await call(this.command(), project.path, ['plan'])
    const plain = !choice.model && !choice.effort && agentOperations[operation] === choice.agent
    await this.save(project, operation, plain ? undefined : choice)
  }

  /** Remembers what the operation has now, or forgets it. */
  async keep(project: Project, run: Run | undefined, operation: string, keep: boolean): Promise<void> {
    const { posts } = keep ? await this.read(project, run) : { posts: [] }
    await this.save(project, operation, posts.find((one) => one.operation === operation)?.choice)
  }

  /** Gives a run that has appeared since the last look what the person chose for the next runs. */
  async settle(project: Project, story: (run: Run) => Promise<unknown>): Promise<Run[]> {
    const { choices, runs } = await this.kept(project)
    if (!Object.keys(choices).length) return []
    const fresh = [...project.runs.values()].filter((run) => own(project, run) && isOpen(run) && !isEmpty(run) && !runs.includes(run.id))
    for (const run of fresh) {
      await story(run)
      for (const [operation, choice] of Object.entries(choices)) {
        if (!(operation in run.story.operations)) continue
        await this.change(project, run, operation, choice).catch((error) =>
          this.refused.set(run.id, { agent: choice.agent, operation, message: error instanceof Error ? error.message : String(error) }))
      }
    }
    // Whatever came of it, the run is the person's from here on.
    if (fresh.length) await this.update(project, (kept) => void kept.runs.push(...fresh.map((run) => run.id)))
    return fresh
  }

  /** Projects with a choice for the next runs are looked at more often. */
  async waits(project: Project): Promise<boolean> {
    return Object.keys((await this.kept(project)).choices).length > 0
  }

  private async change(project: Project, run: Run, operation: string, { agent, model, effort }: Choice): Promise<void> {
    await call(this.command(), project.path, [
      'switch', agent, '--operation', operation, ...(model ? ['--model', model] : []), ...(effort ? ['--effort', effort] : []), '--run', run.id
    ])
  }

  private save(project: Project, operation: string, choice: Choice | undefined): Promise<void> {
    return this.update(project, (kept) => {
      // The first choice is for the runs to come and leaves those that are open now alone.
      if (!Object.keys(kept.choices).length) kept.runs = [...project.runs.values()].filter((run) => !isEmpty(run)).map((run) => run.id)
      if (choice) kept.choices[operation] = choice
      else delete kept.choices[operation]
    })
  }

  private async all(): Promise<Record<string, Kept>> {
    return ((await this.settings.get('crew')) ?? {}) as Record<string, Kept>
  }

  private async kept(project: Project): Promise<Kept> {
    return (await this.all())[keyOf(project)] ?? { choices: {}, runs: [] }
  }

  // One change at a time: every one of them reads the settings and writes them back.
  private update(project: Project, edit: (kept: Kept) => void): Promise<void> {
    const work = this.saving.then(async () => {
      const { [keyOf(project)]: old = { choices: {}, runs: [] }, ...others } = await this.all()
      const kept: Kept = { choices: { ...old.choices }, runs: [...old.runs] }
      edit(kept)
      const open = (id: string) => project.runs.get(id)?.row.closed === false
      kept.runs = [...new Set(kept.runs)].filter(open)
      await this.settings.set('crew', Object.keys(kept.choices).length ? { ...others, [keyOf(project)]: kept } : others)
    })
    this.saving = work.catch(() => {})
    return work
  }
}

/** The worktrees of one project share its autopilot.toml, so they share the choice too. */
const keyOf = (project: Project): string => project.projectId ?? project.id
const last = (a: Post, b: Post): number => Number(!!a.merge) - Number(!!b.merge)
