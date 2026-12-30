// Shows Autopilot's runs in the panel and the status bar and runs its commands. The worker keeps no
// run state of its own: a restart reads everything again from ap.
import type { OrcaWorkerApi } from 'orca/worker'
import { ApError, call, drive, follow, quoted, shell, type Stream } from './ap.ts'
import { board, need, type Place, places, take, type Want, wants, work } from './board.ts'
import { brief } from './brief.ts'
import { CrewChoice, isEmpty, isOpen } from './crew.ts'
import { AgentChoice, orcaCli, toClipboard } from './cli.ts'
import { readFailure } from './failure.ts'
import { flowArgs, flows, preview, type Values } from './flows.ts'
import { bots, Notifications, post } from './notifications.ts'
import { installed, isUnsynced, update, updates } from './packages.ts'
import { graph, type Graph } from './graph.ts'
import type { Board, Failure, Item, Packages, Question, Reply, Row, Run as RunView, Session, Target, View } from './protocol.ts'
import { documents, folders, isMerged, merge, obstacle, openFolder, readFile, readObject, resultOf, spent, tidy, tips, type Version, versionOf } from './results.ts'
import { asks, current, Follower, type Project, type Run, short, shown } from './runs.ts'
import { SessionLog } from './sessions.ts'
import { language, speak } from './text.ts'
import { activeTask, canTake, cut, documentNames, type Failed, gist, hasResult, outputs, phase, question, questions, row, run as viewOf, tasks, taskName, taskOutputs, taskTitle, title } from './view.ts'

const HOLD_MS = 100_000
const HOLD_GAP_MS = 2_000
const LOOK_MS = 3_000
// Orca takes 200 posts in 10 seconds. A busy log would ask for more.
const POST_GAP_MS = 80
// The panel needs a moment to open after it was called.
const SUMMON_MS = 5_000
// Steps that end together write to the queue many times in a second or two.
const EDIT_MS = 8_000
const EDIT_GAP_MS = 150

// Orca passes plain JSON only and refuses a field that is present but undefined.
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value))

let stopAll = () => {}
export function deactivate(): void {
  stopAll()
}

export default function activate(orca: OrcaWorkerApi): void {
  // Terminals with ap watch by run.
  const screens = new Map<string, string>()
  const voices = new Map<string, { node: string; stream: Stream; text?: string }>()
  /** As set in Orca. Empty for the installed one. */
  let ap = ''
  let orcaLocale = Intl.DateTimeFormat().resolvedOptions().locale
  let words = speak(orcaLocale)
  let focused: string | undefined
  /** A project opened from the board while Orca stands in another one. */
  let away: string | undefined
  let boarding = false
  /** What needs the person, in the order of the board, and which of it is open. */
  let tour: { key?: string; place: number; order: string[] } | undefined
  let seen: string[] = []
  /** When the person asked for the board from outside the panel. */
  let summoned = 0
  let focusName = ''
  let focusBranch = ''
  let holds = 0
  let listing = false
  /** The task the person opened or closed (null) in a run. */
  let chosen: { run: string; task: string | null } | undefined
  let asked: { id: string; question: Question; shown: any } | undefined
  // The summary may still name a question for a moment after its answer.
  const answered = new Set<string>()
  /** The words of a question or a failure by its key: they do not change. */
  const said = new Map<string, { kind: string; text: string }>()
  let session: SessionLog | undefined
  let details: { job: string; cursor: number; data: any } | undefined
  /** The failure on screen, read once for every version of the run. */
  let failed: { version: string; job: string; attempt?: string; shown: Failed } | undefined
  let shape: Graph = { rows: [], logs: new Map() }
  let posted = ''
  let latest: View | undefined
  let forced = false
  /** Grows when the panel turns to something else, so that a view of the old thing is not posted. */
  let turn = 0
  let passing: Promise<void> | undefined
  let queued: Promise<void> | undefined
  let closed = false
  const stopping = new AbortController()

  const runs = new Follower(orca, (project) => {
    if (project) alerts.observe(project)
    void refresh()
  }, (project) =>
    !holds ? undefined : boarding ? 'board' : project.id !== (away ?? focused) ? undefined : listing ? 'list' : 'run', settle)
  const crew = new CrewChoice(orca.settings, () => ap)
  const agents = new AgentChoice(orca.settings)
  const inFocus = () => runs.projects.get(away ?? focused ?? '')
  const log = (what: string, error: unknown) =>
    orca.log(`${what}: ${error instanceof Error ? error.message : String(error)}`)

  let bot = ''
  let rediscover: ReturnType<typeof setInterval> | undefined
  const alerts = new Notifications(orca.storage, () => words, () => ap,
    (project, run) => runs.starting(project, run), (message) => log('Telegram', message))

  function notify(id: string): void {
    clearInterval(rediscover)
    bot = id
    alerts.select(id)
    if (bot) {
      // A new project or its autopilot.toml can appear while the panel stays closed.
      rediscover = setInterval(() => void runs.discover().catch((error) => log('projects', error)), 30_000)
      for (const project of runs.projects.values()) void runs.check(project)
    }
  }

  async function focus(context: { workspaceId?: string; branch: string; displayName: string } | null) {
    await runs.discover()
    const previous = focused
    focused = context?.workspaceId
    focusName = context?.displayName ?? ''
    focusBranch = short(context?.branch)
    if (previous === focused) return

    leave()
    const project = inFocus()
    if (project) await runs.check(project)
    else await refresh()
  }

  /** Every project opens on its current run. */
  function leave(): void {
    for (const project of runs.projects.values()) project.picked = undefined
    away = undefined
    tour = undefined
    listing = false
    closeSession()
  }

  /** New runs start with the agents the person chose for them. */
  async function settle(project: Project): Promise<{ changed: Run[]; soon: boolean }> {
    try {
      return { changed: await crew.settle(project, (run) => runs.story(project, run)), soon: await crew.waits(project) }
    } catch (error) {
      log('agents of a new run', error)
      return { changed: [], soon: false }
    }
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

  // ---- all projects

  const wanted = (place: Place): Want[] => wants(place, answered, runs.starting(place.project, place.run))
  const all = () => places(runs.projects.values())

  /** What the person has to know before opening it. Each is asked for once. */
  async function saidOf({ project, run }: Place, want: Want): Promise<{ kind: string; text: string }> {
    const known = said.get(want.key)
    if (known || want.stopped) return known ?? { kind: 'stopped', text: '' }
    const found = want.request
      ? await call(ap, project.path, ['show', want.request, '--run', run.id]).then((shown) => ({ kind: shown.retry ? 'retry' : shown.kind, text: gist(shown) }))
      : await call(ap, project.path, ['inspect', '--run', run.id, '--', want.node!]).then(({ result }) => ({ kind: 'failure', text: String(result?.reason ?? '') }))
    said.set(want.key, found)
    return found
  }

  async function boardOf(): Promise<Board> {
    const open = all().map((place) => ({ place, list: wanted(place) }))
    const stories = new Map(await Promise.all(open.map(async ({ place }) => [place.run, await runs.story(place.project, place.run)] as const)))
    const needs = await Promise.all(open.flatMap(({ place, list }) => list.map(async (want) =>
      need(place, want, await saidOf(place, want).catch((error) => (log('board', error), { kind: '', text: '' })), stories.get(place.run)!))))
    const works = open.filter(({ place, list }) => !list.length && phase(place.run.summary) === 'running').map(({ place }) => work(place, stories.get(place.run)!))

    const projects = [...runs.projects.values()]
    const merged = new Map<string, boolean>()
    await Promise.all(projects.map(async (project) => {
      const run = current(project)
      if (run?.summary && hasResult(run.summary)) merged.set(project.id, run.merged?.value || await isMerged(project, run, await tips(project)))
    }))
    const takes = projects.filter((one) => merged.get(one.id) === false).map((project) => take({ project, run: current(project)! }))
    return board(projects, needs, works, takes, merged)
  }

  /** The way through all that needs the person. What has come since the board was left goes to its end. */
  function onTour(): View['tour'] {
    if (!tour) return undefined
    const now = all().flatMap(wanted).map((one) => one.key)
    tour.order = [...tour.order.filter((key) => now.includes(key)), ...now.filter((key) => !tour!.order.includes(key))]
    const at = tour.key === undefined ? -1 : tour.order.indexOf(tour.key)
    if (at >= 0) tour.place = at
    return { at: at < 0 ? undefined : at + 1, of: tour.order.length }
  }

  function visit(project: Project, key?: string): void {
    const place = key === undefined ? undefined : all().find((one) => wanted(one).some((want) => want.key === key))
    const order = tour?.order ?? seen
    leave()
    boarding = false
    if (project.id !== focused) away = project.id
    if (place && place.run !== current(project)) project.picked = place.run.id
    tour = { key, place: 0, order }
  }

  async function openBoard(open: boolean): Promise<View> {
    leave()
    boarding = open
    if (open) {
      for (const project of runs.projects.values()) void runs.check(project)
      void runs.discover().catch((error) => log('projects', error))
    }
    return fresh()
  }

  async function view(): Promise<View> {
    const project = inFocus()
    const run = project && shown(project)
    const base = {
      id: project?.id,
      project: project?.name ?? focusName,
      branch: project?.branch ?? focusBranch,
      projects: runs.projects.size,
      elsewhere: all().filter((one) => one.project !== project).flatMap(wanted).length,
      tour: boarding ? undefined : onTour(),
      away: !!away || undefined,
      runs: project?.runs.size ?? 0,
      asks: [...(project?.runs.values() ?? [])]
        .filter((one) => one !== run && asks(one) && one.summary.attention.some((a: any) => a.requestId && !answered.has(a.requestId)))
        .map((one) => ({ id: one.id, title: title(one.summary) }))
    }
    if (boarding) {
      const now = await boardOf()
      // The way through starts in the order the person has seen.
      seen = now.needs.map((one) => one.key)
      return { kind: 'board', ...base, board: now }
    }
    if (!project) return { kind: 'none', ...base }
    const problem = project.problem ?? run?.problem
    if (problem) return { kind: 'problem', problem: { code: problem.code, message: problem.message }, ...base }

    const at = listing || canTake(run?.summary ?? {}) ? await tips(project) : new Map()
    const rows = listing
      ? await Promise.all([...project.runs.values()].map(async ({ row: line, summary }): Promise<Row> =>
          row(line, summary, project.branch, summary && hasResult(summary)
            ? await isMerged(project, project.runs.get(line.runId)!, at)
            : undefined)))
      : undefined
    if (!run?.summary) return { kind: run ? 'reading' : 'empty', ...base, rows }
    if (isEmpty(run)) return { kind: 'empty', ...base, rows, queue: run.id }
    const now = await shapeOf(project, run, at)
    return {
      kind: 'run', ...base, rows, picked: run !== current(project), starting: runs.starting(project, run) || undefined,
      outdated: (run.outdated && isOpen(run) && phase(run.summary) !== 'stopping') || undefined,
      run: now, session: await sessionOf(project, run, now), refused: isOpen(run) ? crew.refused.get(run.id) : undefined
    }
  }

  const partOf = (key: string) => {
    for (const row of shape.rows) {
      if (row.log === key) return { row, name: row.name, mark: row.mark }
      const part = row.parts?.find((one) => one.log === key)
      if (part) return { row, name: `${row.name} · ${part.name}`, mark: part.mark }
    }
    return undefined
  }

  async function sessionOf(project: Project, run: Run, view: RunView): Promise<Session | undefined> {
    const open = session
    if (open?.run !== run.id) return undefined
    const found = partOf(open.key)
    const attempts = shape.logs.get(open.key)
    if (!found || !attempts) return undefined
    await open.sync(ap, project, run, attempts)
    const one = attempts[open.index(attempts)]!
    const task = view.tasks.find((each) => each.id === view.open!.task)!
    const { row } = found
    // Files of a step are named by the operation, and Autopilot keeps those the task returned.
    const kept = new Map<string, string>()
    for (const [name, { format }] of Object.entries(run.story.definitions[one.uses]?.outputs ?? {})) {
      const sha = details!.data.nodes[one.node]?.state.outputs?.[name]?.artifact
      if (format === 'artifact' || sha) kept.set(name, (run.summary.artifacts ?? []).some((file: any) => file.sha256 === sha) ? sha : '')
    }
    return open.view(attempts, {
      task: [task.key, task.name].filter(Boolean).join(' '),
      name: found.name,
      kind: row.kind,
      who: row.kind === 'commit' ? '' : one.who || row.who,
      mark: found.mark,
      outputs: row.kind === 'commit' || row.kind === 'merge' ? [] : outputs(one.outputs ?? {}, kept)
    })
  }

  /** Why the run has stopped and how Autopilot lets the step run again. */
  async function failureOf(project: Project, run: Run): Promise<typeof failed> {
    const issue = run.summary.attention.find((one: any) => one.kind === 'failed')
    if (!issue?.nodeId || run.row.closed) return undefined
    const version = `${run.id}/${issue.nodeId}/${run.summary.cursor}/${run.summary.live}`
    if (failed?.version === version) return failed
    const { attempt, ...shown } = await readFailure(ap, project.path, run.summary, issue, log)
    const known = attempt !== undefined && run.story.attempts.has(attempt) && !/(^|\/)@/.test(issue.nodeId)
    return { version, job: issue.jobId, attempt, shown: { ...shown, log: known || undefined } }
  }

  async function shapeOf(project: Project, run: Run, at: Map<string, string>): Promise<RunView> {
    const { summary } = run
    const requests: string[] = questions(summary).map((one) => one.requestId).filter((id) => !answered.has(id))
    const open = requests.find((id) => id === tour?.key) ?? requests[0]
    if (!open || run.row.closed) asked = undefined
    else if (asked?.id !== open) {
      const shown = await call(ap, project.path, ['show', open, '--run', run.id])
      // Without its documents the question still stands, and its details say how to read them.
      const files = await documents(project, documentNames(shown)).catch((error) => (log('documents', error), []))
      asked = { id: open, question: question(shown, summary, files), shown }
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
    const story = await runs.story(project, run)
    const said = new Map([...voices.values()].filter((v) => v.text).map((v) => [v.node, v.text!]))
    shape = job && details ? graph(job, details.data.nodes, summary, story, said) : { rows: [], logs: new Map() }
    failed = await failureOf(project, run).catch((error) => (log('failure', error), undefined))

    const merged = canTake(summary) && (await isMerged(project, run, at))
    const opened = merged ? await folders(orca, project, run) : []
    const clean = await Promise.all(opened.map((one) => spent(project, one)))
    return viewOf(summary, {
      story,
      // ap move and ap remove work on the open queue of the branch and on no other.
      arrange: run === current(project) && !run.row.closed && !!summary.queueWorkspace && phase(summary) !== 'stopping',
      question: asked?.question,
      failure: failed?.shown,
      merged,
      folder: !opened.length ? undefined : clean.every(Boolean) ? 'clean' : 'changed',
      obstacle: canTake(summary) && !merged ? await obstacle(project, run, at) : undefined,
      open: job && details ? { task: job, steps: shape.rows, outputs: taskOutputs(details.data, summary) } : undefined
    })
  }

  // One pass at a time. Whoever asks during one gets the next: it has seen the change.
  function refresh(): Promise<void> {
    // A read that was under way when the worker stopped ends here.
    if (closed) return Promise.resolve()
    if (!passing) return (passing = pass().finally(() => (passing = undefined)))
    return (queued ??= passing.then(() => new Promise<void>((next) => setTimeout(next, POST_GAP_MS))).then(() => {
      queued = undefined
      return refresh()
    }))
  }

  async function pass(): Promise<void> {
    const at = turn
    try {
      bar()
      if (!holds && !forced) return
      forced = false
      const next = await view()
      if (at !== turn) return
      latest = next
      const text = JSON.stringify(next)
      if (text === posted) return
      posted = text
      orca.panels.post('view', plain(next))
    } catch (error) {
      log('refresh', error)
    }
  }

  /** The panel has turned to something else and waits for it. */
  async function fresh(): Promise<View> {
    let mine = ++turn
    forced = true
    latest = undefined
    await refresh()
    // It has turned once more meanwhile, and the last turn counts for everybody.
    while (!latest && mine !== turn && !closed) {
      mine = turn
      await refresh()
    }
    if (!latest) throw new Error('Autopilot could not be read')
    return plain(latest)
  }

  function bar(): void {
    const open = all().map((place) => ({ place, list: wanted(place) }))
    const waiting = open.filter((one) => one.list.length)
    const working = open.filter((one) => !one.list.length && one.place.run.summary.live)
    const count = waiting.flatMap((one) => one.list).length
    const project = inFocus()
    const own = project && current(project)
    // A lone run is worth its name. More of them are only counted.
    const one = [...waiting, ...working][0]?.place ?? (own?.summary && own.summary.state !== 'cancelled' && !isEmpty(own) ? { project: project!, run: own } : undefined)
    const asked = waiting.some((one) => one.list.some((want) => want.request))
    const now = one && viewOf(one.run.summary, {})

    void orca.host.call('statusBar.update', !now ? { id: 'run', visible: false } : {
      id: 'run',
      visible: true,
      tone: asked ? 'warning' : count ? 'danger' : 'neutral',
      text: (count + working.length > 1 ? words.bar.counts(count, working.length)
        : `${one.project.name} · ${asked ? words.bar.asks : count ? words.bar.stopped : words.bar.of(now.ready, now.total)}`).slice(0, 64)
    }).catch((error) => log('status bar', error))
  }

  // ---- commands

  const done: Reply = { ok: true }
  const refuse = (code: string, message: string): Failure => ({ ok: false, code, message })
  const moved = () => refuse('moved', 'The run on screen is no longer the shown one')
  const failure = (error: unknown): Failure => isUnsynced(error) ? refuse('unsynced', (error as Error).message) :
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

  /** Starts a driver and throws only when it refuses. */
  const driver = (project: Project, args: string[], expected?: Project['expected']) => new Promise<never>((_, fail) => {
    drive(ap, project.path, args).catch((error) => {
      log('driver', error)
      fail(error)
    }).finally(() => {
      if (expected && project.expected === expected) project.expected = undefined
      void runs.check(project)
    })
  })

  // The driver needs a moment, and a second press must not start a second one.
  async function launch(project: Project, run: Run, args: string[]): Promise<void> {
    if (runs.starting(project, run)) return
    // A run that was added a moment ago may still wait for its agents.
    await settle(project)
    if (runs.starting(project, run)) return
    runs.expect(project, run, run.summary.cursor)
    void runs.check(project)
    await Promise.race([driver(project, args, project.expected), runs.started(project, run)])
  }

  const resume = (project: Project, run: Run) => launch(project, run, ['resume', '--run', run.id])
  /** The driver has ended because only the person could move the run on. What they do now starts the next one. */
  const waited = ({ summary }: Run) => !summary.live && summary.mode === 'normal' && summary.state === 'attention'

  // The graph in a terminal, one per run.
  async function screen(project: Project, run: Run): Promise<void> {
    const { terminals } = await orca.host.call('terminal.list', { workspaceId: project.id })
    const old = screens.get(run.id)
    if (terminals.some((one) => one.id === old)) await orca.host.call('terminal.close', { terminalId: old! })
    const { terminalId } = await orca.host.call('terminal.create', {
      workspaceId: project.id, title: 'Autopilot', command: shell(ap, ['watch', '--run', run.id])
    })
    screens.set(run.id, terminalId)
    await orca.host.call('terminal.focus', { terminalId })
  }

  async function answer(project: Project, run: Run, args: string[], input?: string): Promise<void> {
    const reply = await call(ap, project.path, ['answer', ...args], input)
    answered.add(reply.requestId)
    asked = undefined
    if (!reply.needsResume) return
    // The answer has moved the run on, and only a driver should look like one.
    await runs.status(project, run)
    // The other questions may belong to other tasks, and this one can go on without them.
    if (waited(run) || !reply.remainingRequests) await resume(project, run)
  }

  orca.panels.handle('view.get', async ({ locale }) => {
    orcaLocale = locale
    await readLanguage()
    leave()
    boarding = Date.now() - summoned < SUMMON_MS
    return fresh()
  })
  orca.panels.handle('panel.hold', async (_input, { signal }) => {
    if (++holds === 1) {
      const project = inFocus()
      if (project) void runs.check(project)
      void refresh()
    }
    // A project may get its autopilot.toml while the panel says that it has none.
    const look = setInterval(() => {
      if (!inFocus()) void runs.discover().catch((error) => log('projects', error))
    }, LOOK_MS)
    await new Promise<void>((end) => {
      const timer = setTimeout(end, HOLD_MS)
      for (const one of [signal, stopping.signal]) one.addEventListener('abort', () => {
        clearTimeout(timer)
        end()
      })
    })
    clearInterval(look)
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
    if (node === undefined) {
      if (!failed) return moved()
      // The steps of its task are known only once the task is open.
      chosen = { run: run.id, task: failed.job }
      const { attempt: id } = failed
      await refresh()
      const [key, attempts] = [...shape.logs].find(([, all]) => all.some((one) => one.id === id)) ?? []
      if (!key) return refuse('noLog', 'The attempt has no log')
      node = key
      attempt = attempts!.findIndex((one) => one.id === id)
    }
    if (session?.run !== run.id || session.key !== node) {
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
  orca.panels.handle('run.continue', ({ again = [], ...target }) =>
    act(target, async (project, run) => {
      if (run.summary.live) return void (await call(ap, project.path, ['resume', '--run', run.id]))
      // Only the steps the person has seen on the button start anew.
      const agreed = cut(run.summary).filter((one) => again.includes(one.requestId))
      for (const { requestId } of agreed) await call(ap, project.path, ['answer', requestId, '--run', run.id, '--approve'])
      // The answers have moved the run on, and only a driver should look like one.
      if (agreed.length) await runs.status(project, run)
      await resume(project, run)
    }))
  orca.panels.handle('run.stop', (target) =>
    act(target, async (project, run) => void (await call(ap, project.path, ['stop', '--run', run.id]))))
  orca.panels.handle('run.cancel', (target) =>
    act(target, async (project, run) => void (await call(ap, project.path, ['cancel', '--run', run.id]))))
  orca.panels.handle('run.start', (target) => act(target, (project, run) => launch(project, run, ['run'])))
  orca.panels.handle('run.screen', (target) => act(target, screen))

  orca.panels.handle('run.again', ({ node, token, ...target }) =>
    act(target, async (project, run) => {
      if (!token) return resume(project, run)
      const args = ['retry', '--run', run.id, '--confirm', token]
      const [want] = wanted({ project, run })
      // Somebody may have moved the run on since, and only a driver should look like one.
      if (!run.summary.live) await runs.status(project, run)
      if (run.summary.live) {
        await call(ap, project.path, [...args, '--', node])
        if (want) answered.add(want.key)
      }
      else await launch(project, run, [...args, '--', node])
    }))

  async function briefOf(project: Project, run: Run, key?: string): Promise<string> {
    const now = await shapeOf(project, run, hasResult(run.summary) ? await tips(project) : new Map())
    const step = key === undefined ? undefined : partOf(key)
    return brief({
      words, ap: shell(ap, []), quoted, project: project.name, path: project.path, branch: project.branch, run: now,
      step: step && { name: step.name || words[step.row.kind === 'merge' ? 'merging' : 'commit'], task: taskName(run.summary.jobs.find((one: any) => one.jobId === now.open!.task)), node: shape.logs.get(key!)!.at(-1)!.node }
    })
  }
  orca.panels.handle('run.brief', async ({ node, ...target }) => {
    const project = aimed(target)
    const run = project && shown(project)
    if (!run?.summary) return moved()
    try {
      return { text: await briefOf(project!, run, node) }
    } catch (error) {
      return failure(error)
    }
  })
  orca.panels.handle('clipboard.write', async ({ text }) => {
    try {
      await toClipboard(text)
      return done
    } catch (error) {
      log('clipboard', error)
      return refuse('clipboard', 'No clipboard program')
    }
  })

  orca.panels.handle('run.discuss', ({ node, ...target }) =>
    act(target, async (project, run) => {
      const facts = await briefOf(project, run, node)
      const step = node === undefined ? undefined : partOf(node)
      const task = step ? words.helpStep(step.name || words[step.row.kind === 'merge' ? 'merging' : 'commit'])
        : asked ? (asked.question.kind === 'approval' ? words.helpApprove : words.helpAnswer) : run.row.closed ? words.helpPast : failed ? words.helpFailure : words.helpNow
      const { chosen: agent } = await agents.list()
      if (!agent) throw new ApError('no_agent', 'Orca found no installed agent')
      // The way a new agent tab opens: a chat or a terminal, as the person set in Orca.
      await orcaCli('agent', 'launch', '--agent', agent, ...(await agents.flags(agent)), '--worktree', project.id,
        '--prompt', `${task}\n\n${facts}`, '--focus')
    }))

  /** A change of the agents, then the agents as they are after it. */
  async function crewOf(target: Target, change?: (project: Project, run: Run | undefined) => Promise<void>) {
    const project = aimed(target)
    if (!project) return moved()
    const open = shown(project)
    // Nobody works in a queue without tasks, so the choice is for those that will come.
    const run = open && !isEmpty(open) ? open : undefined
    try {
      await change?.(project, run)
      const now = plain(await crew.read(project, run))
      if (change) void runs.check(project)
      return now
    } catch (error) {
      if (!(error instanceof ApError)) log('agents', error)
      return failure(error)
    }
  }
  orca.panels.handle('crew.get', (target) => crewOf(target))
  orca.panels.handle('crew.choose', ({ operation, choice, keep, ...target }) =>
    crewOf(target, (project, run) => crew.choose(project, run, operation, choice, keep)))
  orca.panels.handle('crew.keep', ({ operation, keep, ...target }) =>
    crewOf(target, (project, run) => crew.keep(project, run, operation, keep)))
  orca.panels.handle('crew.models', async ({ executor }) => plain(await agents.models(executor)))

  orca.panels.handle('bots.get', async () => {
    try {
      return { ...await bots(bot), problem: alerts.problem }
    } catch (error) {
      // Even with no working CLI the person can turn alerts off.
      return { chosen: bot, list: [], problem: failure(error).message }
    }
  })
  orca.panels.handle('bots.choose', async ({ id }) => {
    try {
      const choices = id ? await bots(id) : { chosen: '', list: [] }
      if (id && !choices.list.some((one) => one.id === id)) return refuse('bot', words.telegram.connect)
      await orca.settings.set('telegramBot', id)
      notify(id)
      return choices
    } catch (error) {
      return failure(error)
    }
  })
  orca.panels.handle('bots.test', async () => {
    try {
      await post(bot, words.telegram.sample, words.telegram)
      alerts.problem = ''
      return done
    } catch (error) {
      return failure(error)
    }
  })

  orca.panels.handle('agents.get', async () => plain(await agents.list()))
  orca.panels.handle('agents.choose', async ({ id }) => plain(await agents.choose(id)))
  orca.panels.handle('agents.tuning', async ({ agent }) => plain(await agents.tuning(agent)))
  orca.panels.handle('agents.tune', async ({ agent, model, effort }) => plain(await agents.tune(agent, model, effort)))

  async function review(project: Project, version: Version): Promise<void> {
    const workspaceId = await openFolder(orca, project, version)
    await orca.host.call('workspace.open', { workspaceId })
    await orca.host.call('commands.run', { action: 'sidebar.sourceControl.toggle' })
  }
  orca.panels.handle('question.review', (target) =>
    act(target, async (project, run) => {
      const version = asked && (await versionOf(project, run, asked.shown))
      if (!version) throw new ApError('stale_request', 'The question has no version to show')
      await review(project, version)
    }))
  orca.panels.handle('result.review', (target) =>
    act(target, async (project, run) => review(project, await resultOf(project, run))))
  orca.panels.handle('result.merge', (target) => act(target, merge))
  orca.panels.handle('result.tidy', (target) => act(target, (project, run) => tidy(orca, project, run)))

  orca.panels.handle('file.read', async ({ sha, from, ...target }) => {
    const project = aimed(target)
    const file = project && shown(project)?.summary?.artifacts?.find((one: any) => one.sha256 === sha)
    const document = project && asked?.question.criteria && asked.question.subject!.some((one) => one.sha === sha)
    if (!file && !document) return moved()
    try {
      return document ? await readObject(project, sha, from) : await readFile(file.path, from)
    } catch (error) {
      return refuse('no_file', error instanceof Error ? error.message : String(error))
    }
  })

  const from = (source: string | undefined) => (source === undefined ? [] : ['--source', source])
  orca.panels.handle('queue.items', async ({ source: wanted, ...target }) => {
    const project = aimed(target)
    if (!project) return moved()
    try {
      // An open queue keeps its own sources, so it is the queue that names them. Before 1.6.2 it did not. A
      // closed one is read by the Autopilot that ran it, which may not know the settings of today.
      let { sources }: { sources?: string[] } = await call(ap, project.path, ['queue']).catch((error) => {
        if (current(project) && !current(project)!.row.closed) throw error
        return {}
      })
      if (sources && !sources.length) return { items: [], sources }
      const choose = () => (sources && sources.length > 1 ? sources.find((one) => one === wanted) ?? sources[0] : undefined)
      const read = () => call(ap, project.path, ['available', ...from(choose())])
      const { items } = await read().catch((error) => {
        // Without a name Autopilot refuses to guess and lists them all.
        const names = /choose --source from (\[.*\])/.exec(error.message)?.[1]
        if (sources || !names) throw error
        sources = JSON.parse(names)
        return read()
      })
      const source = choose()
      const free = items.filter((one: any) => !one.jobId).map((one: any): Item => {
        const { key, name } = taskTitle({ source: { key: one.key, document: { path: one.path } } })
        return {
          key: one.key,
          number: (one.title ? one.key : key) || undefined,
          title: one.title ?? name,
          references: one.references ?? [],
          problem: one.problem && String(one.problem.message ?? one.problem)
        }
      })
      return plain({ items: free, sources, source })
    } catch (error) {
      return failure(error)
    }
  })

  const add = (keys: string[], source: string | undefined, ...flags: string[]) => ['add', '--with-deps', ...from(source), ...flags, '--', ...keys]
  orca.panels.handle('queue.preview', async ({ keys, source, ...target }) => {
    const project = aimed(target)
    if (!project) return moved()
    try {
      const { plan, change } = await call(ap, project.path, add(keys, source, '--dry-run'))
      const known = new Set(change.before.jobs.map((job: any) => job.jobId))
      const added = plan.queue.jobs.filter((job: any) => !known.has(job.jobId))
      return { added: added.map((job: any) => taskName(job)) }
    } catch (error) {
      return failure(error)
    }
  })
  orca.panels.handle('queue.add', async ({ keys, source, ...target }) => {
    const project = aimed(target)
    if (!project) return moved()
    try {
      await edit(project, add(keys, source))
      await runs.check(project)
      const run = shown(project)
      if (run) await runs.status(project, run)
      if (run?.summary && waited(run)) await resume(project, run)
      return done
    } catch (error) {
      return failure(error)
    }
  })

  /**
   * Changes the queue. A working driver writes to it all the time, and Autopilot refuses a change of a
   * version that is no longer the last one, so the change waits for a quiet moment. `check` looks at
   * the queue anew before every try.
   */
  async function edit(project: Project, args: string[], check?: () => Promise<void>): Promise<void> {
    for (const until = Date.now() + EDIT_MS; ; ) {
      await check?.()
      try {
        return void (await call(ap, project.path, args))
      } catch (error) {
        if (!(error instanceof ApError) || error.code !== 'version_conflict' || Date.now() > until) throw error
      }
      await new Promise((next) => setTimeout(next, EDIT_GAP_MS))
    }
  }
  /** ap move and ap remove name no run, so the queue of the branch has to be the one on screen. */
  const arrange = (target: Target, edits: (jobs: string[], run: Run) => string[][]) =>
    act(target, async (project, run) => {
      const jobsOf = async (): Promise<string[]> => {
        const { runId, jobs } = await call(ap, project.path, ['queue'])
        if (runId !== run.id) throw new ApError('moved', 'The branch has another queue now')
        return jobs.map((job: any) => job.jobId)
      }
      try {
        for (const args of edits(await jobsOf(), run)) await edit(project, args, async () => void (await jobsOf()))
      } catch (error) {
        throw error instanceof ApError && /already issued/.test(error.message) ? new ApError('begun', error.message) : error
      }
      await runs.check(project)
    })
  orca.panels.handle('queue.move', ({ id, before, ...target }) => arrange(target, (jobs, run) => {
    if (before) return [['move', id, '--before', before]]
    // Autopilot only puts one task before another, so on the way to the end the others pass this one.
    const free = new Set(tasks(run.summary, run.story, true).filter((one) => one.free).map((one) => one.id))
    return jobs.slice(jobs.indexOf(id) + 1).filter((other) => free.has(other)).map((other) => ['move', other, '--before', id])
  }))
  orca.panels.handle('queue.remove', ({ id, ...target }) => arrange(target, () => [['remove', id]]))

  // ---- packages

  /** Two at once would only refuse each other. */
  const syncing = new Map<string, Promise<Packages>>()
  const packages = (id: string, work: (ap: string, path: string) => Promise<Packages>) => flowOf(id, async (project) => {
    const read = syncing.get(id) ?? work(ap, project.path).finally(() => syncing.delete(id))
    syncing.set(id, read)
    const now = await read
    const run = current(project)
    return { ...now, queue: isOpen(run) && !isEmpty(run) && !!run.summary.queueWorkspace }
  })
  orca.panels.handle('packages.get', ({ project: id }) => packages(id, installed))
  orca.panels.handle('packages.check', ({ project: id }) => packages(id, updates))
  orca.panels.handle('packages.update', async ({ project: id }) => {
    const reply = await packages(id, update)
    const project = runs.projects.get(id)
    if (project) void runs.check(project)
    return reply
  })

  // ---- workflows beside the queue

  async function flowOf<T>(id: string, work: (project: Project) => Promise<T>): Promise<T | Failure> {
    const project = inFocus()
    if (!project || project.id !== id) return moved()
    try {
      return plain(await work(project))
    } catch (error) {
      if (!(error instanceof ApError)) log('workflow', error)
      return failure(error)
    }
  }
  orca.panels.handle('flows.list', ({ project: id }) => flowOf(id, async ({ path }) =>
    ({ flows: await flows(ap, path, (args) => shell(ap, args)) })))
  orca.panels.handle('flow.plan', ({ project: id, name, values }) => flowOf(id, async ({ path }) =>
    ({ steps: preview(await call(ap, path, ['plan', ...(await flowArgs(ap, path, name, values))])) })))

  /** The projects where a workflow is on its way, so a second press does not start it twice. */
  const starts = new Map<string, Promise<Reply>>()
  async function startFlow(project: Project, name: string, values: Values): Promise<Reply> {
    const args = await flowArgs(ap, project.path, name, values)
    const { runs: before } = await call(ap, project.path, ['history'])
    const run = await Promise.race([driver(project, ['run', ...args]), runs.appeared(project, name, new Set(before.map((one: any) => one.runId)))])
    if (!run) throw new ApError('noStart', 'The run did not show itself')
    // The queue keeps the screen, so a workflow beside it has to be picked.
    if (project === inFocus()) {
      project.picked = run === current(project) ? undefined : run.id
      listing = false
      closeSession()
    }
    await runs.read(project)
    await refresh()
    return done
  }
  orca.panels.handle('flow.start', ({ project: id, name, values }) => flowOf(id, (project) => {
    const start = starts.get(id) ?? startFlow(project, name, values).finally(() => starts.delete(id))
    starts.set(id, start)
    return start
  }))

  orca.panels.handle('board.open', ({ open }) => openBoard(open))
  orca.panels.handle('board.visit', async ({ project: id, need: key }) => {
    const project = runs.projects.get(id)
    if (!project) return moved()
    visit(project, key)
    await runs.read(project)
    return fresh()
  })
  orca.panels.handle('board.next', () => {
    const place = tour?.place ?? 0
    const now = onTour()
    const others = (tour?.order ?? []).filter((key) => key !== tour!.key)
    const key = now && (others[place] ?? others[0])
    const next = all().find((one) => wanted(one).some((want) => want.key === key))
    if (!key || !next) return openBoard(true)
    visit(next.project, key)
    return fresh()
  })
  orca.panels.handle('project.open', async ({ id }) => {
    boarding = false
    await orca.host.call('workspace.open', { workspaceId: id })
    return done
  })

  orca.commands.register('open', async () => {
    // The key starts with the publisher, which depends on where the plugin was installed from.
    const { plugins } = await orcaCli('plugin', 'list')
    const own = plugins.find((one: any) => one.pluginKey.endsWith('.autopilot') && one.status !== 'disabled')
    if (!own) return
    // One project has nothing to choose from.
    if (runs.projects.size > 1) {
      summoned = Date.now()
      if (holds) await openBoard(true)
    }
    await orcaCli('plugin', 'open', own.pluginKey, '--panel', 'autopilot')
  })

  // ---- start and stop

  orca.events.on('workspace.changed', ({ context }) => focus(context))
  const settings = orca.settings.onDidChange(({ key }) => {
    if (key === 'command') void start()
    if (key === 'language') void readLanguage()
  })

  async function start(): Promise<void> {
    await readLanguage()
    ap = String((await orca.settings.get('command')) ?? '')
    runs.command = ap
    runs.clear()
    const selected = await orca.settings.get('telegramBot')
    if (closed) return
    notify(typeof selected === 'string' ? selected : '')
    focused = undefined
    await focus(await orca.host.call('workspace.readContext'))
  }
  void start().catch((error) => log('start', error))

  stopAll = () => {
    closed = true
    stopping.abort()
    settings.dispose()
    notify('')
    runs.stop()
    session?.stop()
    for (const voice of voices.values()) voice.stream.stop()
  }
}
