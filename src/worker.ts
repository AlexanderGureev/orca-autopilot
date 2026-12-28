// Shows Autopilot's runs in the panel and the status bar and runs its commands. The worker keeps no
// run state of its own: a restart reads everything again from ap.
import type { OrcaWorkerApi } from 'orca/worker'
import { ApError, call, follow, resolve, type Stream } from './ap.ts'
import { AgentChoice, orcaCli } from './cli.ts'
import type { Failure, Item, Question, Reply, Row, Run as RunView, Session, Target, View } from './protocol.ts'
import { folder, isMerged, merge, obstacle, openFolder, spent, tidy, tips } from './results.ts'
import { asks, current, Follower, type Project, type Run, short, shown } from './runs.ts'
import { SessionLog } from './sessions.ts'
import { language, speak } from './text.ts'
import { activeTask, hasResult, question, row, run as viewOf, steps, taskTitle, title } from './view.ts'

const HOLD_MS = 100_000
const HOLD_GAP_MS = 2_000
// Orca takes 200 posts in 10 seconds. A busy log would ask for more.
const POST_GAP_MS = 80

const quoted = (text: string) => (/^[\w./:@-]+$/.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`)
// Orca passes plain JSON only and refuses a field that is present but undefined.
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value))

let stopAll = () => {}
export function deactivate(): void {
  stopAll()
}

export default function activate(orca: OrcaWorkerApi): void {
  // Terminals of this plugin by run.
  const drivers = new Map<string, string>()
  const screens = new Map<string, string>()
  const voices = new Map<string, { node: string; stream: Stream; text?: string }>()
  let ap = resolve('')
  let orcaLocale = Intl.DateTimeFormat().resolvedOptions().locale
  let words = speak(orcaLocale)
  let focused: string | undefined
  let focusName = ''
  let focusBranch = ''
  let holds = 0
  let listing = false
  /** The task the person opened or closed (null) in a run. */
  let chosen: { run: string; task: string | null } | undefined
  let asked: { id: string; question: Question } | undefined
  // The summary may still name a question for a moment after its answer.
  let answeredId: string | undefined
  let session: SessionLog | undefined
  let details: { job: string; cursor: number; data: any } | undefined
  let posted = ''
  let busy = false
  let again = false
  let closed = false

  const runs = new Follower(orca, () => void refresh(), (project) =>
    project.id !== focused || !holds ? undefined : listing ? 'list' : 'run')
  const agents = new AgentChoice(orca.settings)
  const inFocus = () => (focused ? runs.projects.get(focused) : undefined)
  const log = (what: string, error: unknown) =>
    orca.log(`${what}: ${error instanceof Error ? error.message : String(error)}`)

  async function focus(context: { workspaceId?: string; branch: string; displayName: string } | null) {
    await runs.discover()
    const previous = focused
    focused = context?.workspaceId
    focusName = context?.displayName ?? ''
    focusBranch = short(context?.branch)
    if (previous === focused) return

    // Every project opens on its current run.
    const left = previous && runs.projects.get(previous)
    if (left) left.picked = undefined
    listing = false
    closeSession()
    const project = inFocus()
    if (project) await runs.check(project)
    else await refresh()
  }

  function closeSession(): void {
    session?.stop()
    session = undefined
  }

  async function readLanguage(): Promise<void> {
    words = speak(language(await orca.settings.get('language'), orcaLocale))
    bar()
  }

  // ---- what the panel shows

  function openTask(run: Run): string | undefined {
    const pick = chosen?.run === run.id ? chosen.task : undefined
    if (pick === null) return undefined
    if (pick && run.summary.jobs.some((job: any) => job.jobId === pick)) return pick
    return activeTask(run.summary)
  }

  function listen(project: Project, run: Run, job: string | undefined): void {
    const active = holds && job
      ? run.summary.executors.filter((e: any) => e.jobId === job && e.executor.kind === 'agent')
      : []
    for (const [id, voice] of voices) {
      if (active.some((e: any) => e.attemptId === id)) continue
      voice.stream.stop()
      voices.delete(id)
    }
    for (const { attemptId, nodeId } of active) {
      if (voices.has(attemptId)) continue
      const voice: { node: string; stream: Stream; text?: string } = {
        node: nodeId,
        stream: follow(ap, project.path,
          ['logs', '--run', run.id, '--attempt', attemptId, '--tail', '10', '--follow'],
          (line) => {
            if (line.kind !== 'message') return
            voice.text = String(line.line).split('\n').map((one) => one.trim()).find(Boolean) ?? voice.text
            void refresh()
          }, () => {})
      }
      voices.set(attemptId, voice)
    }
  }

  async function view(): Promise<View> {
    const others = [...runs.projects.values()]
      .filter((one) => one.id !== focused && [...one.runs.values()].some(asks))
      .map(({ id, name }) => ({ id, name }))
    const project = inFocus()
    const run = project && shown(project)
    const base = {
      id: project?.id,
      project: project?.name ?? focusName,
      branch: project?.branch ?? focusBranch,
      others,
      runs: project?.runs.size ?? 0,
      asks: [...(project?.runs.values() ?? [])]
        .filter((one) => one !== run && asks(one) && one.summary.attention.some((a: any) => a.requestId !== answeredId))
        .map((one) => ({ id: one.id, title: title(one.summary) }))
    }
    if (!project) return { kind: 'none', ...base }
    const problem = project.problem ?? run?.problem
    if (problem) return { kind: 'problem', problem: { code: problem.code, message: problem.message }, ...base }

    const at = listing || hasResult(run?.summary ?? {}) ? await tips(project) : new Map()
    const rows = listing
      ? await Promise.all([...project.runs.values()].map(async ({ row: line, summary }): Promise<Row> =>
          row(line, summary, project.branch, summary && hasResult(summary)
            ? await isMerged(project, project.runs.get(line.runId)!, at)
            : undefined)))
      : undefined
    if (!run?.summary) return { kind: run ? 'reading' : 'empty', ...base, rows }
    const shape = await shapeOf(project, run, at)
    return {
      kind: 'run', ...base, rows, picked: run !== current(project), run: shape, session: await sessionOf(project, run, shape)
    }
  }

  async function sessionOf(project: Project, run: Run, shape: RunView): Promise<Session | undefined> {
    const open = session
    if (open?.run !== run.id) return undefined
    const row = shape.open?.steps.find((step) => step.log === open.node)
    if (!row) return undefined
    await open.sync(ap, project, run)
    const task = shape.tasks.find((one) => one.id === shape.open!.task)!
    return open.view({
      task: [task.key, task.name].filter(Boolean).join(' '),
      name: row.name,
      who: row.who,
      mark: row.mark,
      since: row.since
    })
  }

  async function shapeOf(project: Project, run: Run, at: Map<string, string>): Promise<RunView> {
    const { summary } = run
    const open = summary.attention.find((one: any) => one.requestId && one.requestId !== answeredId)?.requestId
    if (!open || run.row.closed) asked = undefined
    else if (asked?.id !== open) {
      asked = { id: open, question: question(await call(ap, project.path, ['show', open, '--run', run.id]), summary) }
    }

    const job = openTask(run)
    listen(project, run, job)
    if (job && (details?.job !== `${run.id}/${job}` || details.cursor !== summary.cursor)) {
      details = {
        job: `${run.id}/${job}`,
        cursor: summary.cursor,
        // Without its steps the run is still worth showing.
        data: await call(ap, project.path, ['inspect', job, '--run', run.id]).catch((error) => {
          log('steps', error)
          return { nodes: {} }
        })
      }
    }
    const nodes = job && details ? Object.values<any>(details.data.nodes) : []
    const plan = await runs.definitions(project, run, nodes.map((node) => node.operation))
    const said = new Map([...voices.values()].filter((v) => v.text).map((v) => [v.node, v.text!]))

    const merged = hasResult(summary) && (await isMerged(project, run, at))
    const extra = merged ? await folder(orca, project, run) : undefined
    return viewOf(summary, {
      question: asked?.question,
      merged,
      folder: extra && ((await spent(project, extra)) ? 'clean' : 'changed'),
      obstacle: hasResult(summary) && !merged ? await obstacle(project, run, at) : undefined,
      open: job && details ? { task: job, steps: steps(job, details.data, summary, plan, said) } : undefined
    })
  }

  // One refresh at a time. A change that arrives meanwhile asks for one more.
  async function refresh(): Promise<void> {
    // A read that was under way when the worker stopped ends here.
    if (closed) return
    if (busy) {
      again = true
      return
    }
    busy = true
    do {
      again = false
      try {
        bar()
        if (holds) {
          const next = await view()
          const text = JSON.stringify(next)
          if (text !== posted) {
            posted = text
            orca.panels.post('view', plain(next))
          }
        }
      } catch (error) {
        log('refresh', error)
      }
      if (again) await new Promise((next) => setTimeout(next, POST_GAP_MS))
    } while (again && !closed)
    busy = false
  }

  function bar(): void {
    const all = [...runs.projects.values()].flatMap((project) =>
      [...project.runs.values()].filter((run) => run.summary && !run.row.closed).map((run) => ({ project, run })))
    const waiting = all.find((one) => asks(one.run))
    const failed = all.find((one) => one.run.summary.state === 'attention')
    const project = inFocus()
    const own = project && current(project)
    const working = own?.summary && own.summary.state !== 'cancelled'
      ? { project: project!, run: own }
      : all.find((one) => one.run.summary.live)
    const one = waiting ?? failed ?? working
    const now = one && viewOf(one.run.summary, {})

    void orca.host.call('statusBar.update', !now ? { id: 'run', visible: false } : {
      id: 'run',
      visible: true,
      tone: waiting ? 'warning' : failed ? 'danger' : 'neutral',
      text: `${one.project.name} · ${
        waiting ? words.bar.asks : failed ? words.bar.stopped : words.bar.of(now.ready, now.total)
      }`.slice(0, 64)
    }).catch((error) => log('status bar', error))
  }

  // ---- commands

  const done: Reply = { ok: true }
  const refuse = (code: string, message: string): Failure => ({ ok: false, code, message })
  const moved = () => refuse('moved', 'The run on screen is no longer the shown one')
  const failure = (error: unknown): Failure =>
    refuse(String((error as { code?: unknown }).code ?? 'failed'), error instanceof Error ? error.message : String(error))

  /** The project a command is meant for, unless its panel has shown another run since. */
  function aimed({ project: id, run }: Target): Project | undefined {
    const project = runs.projects.get(id)
    return project && shown(project)?.id === run ? project : undefined
  }

  async function act(target: Target, work: (project: Project, run: Run) => Promise<void>): Promise<Reply> {
    const project = aimed(target)
    const run = project && shown(project)
    if (!run?.summary) return moved()
    try {
      await work(project!, run)
      void runs.check(project!)
      return done
    } catch (error) {
      // The panel shows a refusal to the person. The log is for what nobody expected.
      if (!(error instanceof ApError)) log('command', error)
      void runs.check(project!)
      return failure(error)
    }
  }

  // The driver lives in an Orca terminal, so neither a plugin reload nor the panel can end it.
  async function drive(project: Project, run: Run, args: string[]): Promise<void> {
    drivers.set(run.id, await terminal(project, args))
  }

  async function terminal(project: Project, args: string[]): Promise<string> {
    const command = [ap, ...args].map(quoted).join(' ')
    const opened = await orca.host.call('terminal.create', { workspaceId: project.id, title: 'Autopilot', command })
    return opened.terminalId
  }

  // A working driver already shows the graph. Otherwise ap watch opens it, one terminal per run.
  async function screen(project: Project, run: Run): Promise<void> {
    const { terminals } = await orca.host.call('terminal.list', { workspaceId: project.id })
    const open = (id: string | undefined) => terminals.some((one) => one.id === id)
    const driver = drivers.get(run.id)
    if (run.summary.live && open(driver)) {
      await orca.host.call('terminal.focus', { terminalId: driver! })
      return
    }

    const old = screens.get(run.id)
    if (open(old)) await orca.host.call('terminal.close', { terminalId: old! })
    const id = await terminal(project, ['watch', '--run', run.id])
    screens.set(run.id, id)
    await orca.host.call('terminal.focus', { terminalId: id })
  }

  async function answer(project: Project, run: Run, args: string[], input?: string): Promise<void> {
    const reply = await call(ap, project.path, ['answer', ...args], input)
    answeredId = reply.requestId
    asked = undefined
    if (reply.needsResume && !reply.remainingRequests) await drive(project, run, ['resume', '--run', run.id])
  }

  orca.panels.handle('view.get', async ({ locale }) => {
    orcaLocale = locale
    await readLanguage()
    listing = false
    closeSession()
    return plain(await view())
  })
  orca.panels.handle('panel.hold', async (_input, { signal }) => {
    if (++holds === 1) {
      const project = inFocus()
      if (project) void runs.check(project)
      void refresh()
    }
    await new Promise<void>((end) => {
      const timer = setTimeout(end, HOLD_MS)
      signal.addEventListener('abort', () => {
        clearTimeout(timer)
        end()
      })
    })
    setTimeout(() => {
      holds--
      if (holds) return
      posted = ''
      for (const voice of voices.values()) voice.stream.stop()
      voices.clear()
      session?.stop()
    }, HOLD_GAP_MS)
    return null
  })

  orca.panels.handle('runs.list', async ({ open, ...target }) => {
    const project = inFocus()
    if (!project || project.id !== target.project) return moved()
    listing = open
    await refresh()
    // Old runs arrive one by one, the list is on screen meanwhile.
    if (open) void runs.read(project).then(() => refresh())
    return done
  })
  orca.panels.handle('runs.pick', async ({ project: id, run }) => {
    const project = inFocus()
    if (!project || project.id !== id || (run && !project.runs.has(run))) return moved()
    project.picked = run && run !== current(project)?.id ? run : undefined
    listing = false
    closeSession()
    await runs.read(project)
    await refresh()
    return done
  })
  orca.panels.handle('task.open', async ({ id, ...target }) => {
    const project = aimed(target)
    if (!project || project !== inFocus()) return moved()
    chosen = { run: target.run!, task: id }
    await refresh()
    return done
  })

  orca.panels.handle('session.open', async ({ node, attempt, ...target }) => {
    const project = aimed(target)
    const run = project && shown(project)
    if (!run?.summary || project !== inFocus()) return moved()
    if (session?.run !== run.id || session.node !== node) {
      closeSession()
      session = new SessionLog(run.id, node, () => void refresh())
    }
    session.attempt = attempt
    // The task stays open behind its session even when the work moves on to another one.
    chosen = { run: run.id, task: openTask(run) ?? null }
    await refresh()
    return done
  })
  orca.panels.handle('session.close', async () => {
    closeSession()
    await refresh()
    return done
  })

  orca.panels.handle('run.answer', ({ question: id, text, ...target }) =>
    act(target, (project, run) => answer(project, run, [id, '--run', run.id, '--file', '-'], text)))
  orca.panels.handle('run.decide', ({ question: id, approve, ...target }) =>
    act(target, (project, run) => answer(project, run, [id, '--run', run.id, approve ? '--approve' : '--reject'])))
  orca.panels.handle('run.pause', (target) =>
    act(target, async (project, run) => void (await call(ap, project.path, ['pause', '--run', run.id]))))
  orca.panels.handle('run.continue', (target) =>
    act(target, async (project, run) => {
      if (run.summary.live) await call(ap, project.path, ['resume', '--run', run.id])
      else await drive(project, run, ['resume', '--run', run.id])
    }))
  orca.panels.handle('run.start', (target) => act(target, (project, run) => drive(project, run, ['run'])))
  orca.panels.handle('run.screen', (target) => act(target, screen))

  orca.panels.handle('run.discuss', ({ node, ...target }) =>
    act(target, async (project, run) => {
      const command = quoted(ap)
      const step = node ?? (run.row.closed ? undefined : run.summary.attention[0]?.nodeId)
      const read = [
        node && `${command} logs ${quoted(node)} --run ${run.id} --tail 200`,
        asked && !node && `${command} show ${quoted(asked.id)} --run ${run.id}`,
        step && `${command} inspect ${quoted(step)} --run ${run.id}`,
        `${command} status --run ${run.id}`
      ].filter(Boolean).map((line) => `- ${line}`).join('\n')
      const task = node ? words.helpStep(node) : asked ? words.helpAnswer(asked.question.text) : run.row.closed ? words.helpPast : words.helpFailure
      const { chosen: agent } = await agents.list()
      if (!agent) throw new ApError('no_agent', 'Orca found no installed agent')
      // The way a new agent tab opens: a chat or a terminal, as the person set in Orca.
      await orcaCli('agent', 'launch', '--agent', agent, ...(await agents.flags(agent)), '--worktree', project.id,
        '--prompt', `${task}\n\n${words.helpRules(read)}`, '--focus')
    }))

  orca.panels.handle('agents.get', async () => plain(await agents.list()))
  orca.panels.handle('agents.choose', async ({ id }) => plain(await agents.choose(id)))
  orca.panels.handle('agents.tuning', async ({ agent }) => plain(await agents.tuning(agent)))
  orca.panels.handle('agents.tune', async ({ agent, model, effort }) => plain(await agents.tune(agent, model, effort)))

  orca.panels.handle('result.review', (target) =>
    act(target, async (project, run) => {
      const workspaceId = await openFolder(orca, project, run)
      await orca.host.call('workspace.open', { workspaceId })
      await orca.host.call('commands.run', { action: 'sidebar.sourceControl.toggle' })
    }))
  orca.panels.handle('result.merge', (target) => act(target, merge))
  orca.panels.handle('result.tidy', (target) => act(target, (project, run) => tidy(orca, project, run)))

  orca.panels.handle('queue.items', async (target) => {
    const project = aimed(target)
    if (!project) return moved()
    try {
      const { items } = await call(ap, project.path, ['available'])
      const free: Item[] = items.filter((one: any) => !one.jobId).map((one: any) => ({
        key: one.key,
        title: one.title ?? taskTitle(one).name,
        references: one.references ?? [],
        problem: one.problem && String(one.problem.message ?? one.problem)
      }))
      return plain({ items: free })
    } catch (error) {
      return failure(error)
    }
  })

  const add = (keys: string[], ...flags: string[]) => ['add', '--with-deps', ...flags, '--', ...keys]
  orca.panels.handle('queue.preview', async ({ keys, ...target }) => {
    const project = aimed(target)
    if (!project) return moved()
    try {
      const { plan, change } = await call(ap, project.path, add(keys, '--dry-run'))
      const known = new Set(change.before.jobs.map((job: any) => job.jobId))
      const added = plan.queue.jobs.filter((job: any) => !known.has(job.jobId))
      return { added: added.map((job: any) => Object.values(taskTitle(job)).join(' ')) }
    } catch (error) {
      return failure(error)
    }
  })
  orca.panels.handle('queue.add', async ({ keys, ...target }) => {
    const project = aimed(target)
    if (!project) return moved()
    try {
      await call(ap, project.path, add(keys))
      await runs.check(project)
      return done
    } catch (error) {
      return failure(error)
    }
  })
  orca.panels.handle('project.open', async ({ id }) => {
    await orca.host.call('workspace.open', { workspaceId: id })
    return done
  })

  orca.commands.register('open', async () => {
    // The key starts with the publisher, which depends on where the plugin was installed from.
    const { plugins } = await orcaCli('plugin', 'list')
    const own = plugins.find((one: any) => one.pluginKey.endsWith('.autopilot') && one.status !== 'disabled')
    if (own) await orcaCli('plugin', 'open', own.pluginKey, '--panel', 'autopilot')
  })

  // ---- start and stop

  orca.events.on('workspace.changed', ({ context }) => focus(context))
  const settings = orca.settings.onDidChange(({ key }) => {
    if (key === 'command') void start()
    if (key === 'language') void readLanguage()
  })

  async function start(): Promise<void> {
    await readLanguage()
    ap = resolve(String((await orca.settings.get('command')) ?? ''))
    runs.command = ap
    runs.clear()
    focused = undefined
    await focus(await orca.host.call('workspace.readContext'))
  }
  void start().catch((error) => log('start', error))

  stopAll = () => {
    closed = true
    settings.dispose()
    runs.stop()
    session?.stop()
    for (const voice of voices.values()) voice.stream.stop()
  }
}
