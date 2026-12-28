// Follows Autopilot in every open project and runs its commands for the panel. The worker keeps no
// run state of its own: a restart reads everything again from ap.
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { OrcaWorkerApi } from 'orca/worker'
import { ApError, call, follow, resolve, type Stream } from './ap.ts'
import type { Failure, Item, Question, Reply, Target, View } from './protocol.ts'
import { speak } from './text.ts'
import { activeTask, type Definitions, question, resultName, run, steps, taskTitle } from './view.ts'

const exec = promisify(execFile)
const FOCUSED_MS = 3_000
const OTHERS_MS = 30_000
const HOLD_MS = 100_000
const HOLD_GAP_MS = 2_000

interface Project {
  id: string
  name: string
  path: string
  branch: string
  projectId?: string | null
  runId?: string
  summary?: any
  definitions?: Definitions
  stream?: Stream
  timer?: ReturnType<typeof setTimeout>
  problem?: { code: string; message: string }
  checking?: boolean
}

const short = (branch: string | null | undefined) => (branch ?? '').replace('refs/heads/', '')
const quoted = (text: string) => (/^[\w./:@-]+$/.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`)
// Orca passes plain JSON only and refuses a field that is present but undefined.
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value))
const git = (cwd: string, ...args: string[]) => exec('git', args, { cwd }).then((r) => r.stdout.trim())
const contains = (cwd: string, sha: string, ref: string) =>
  git(cwd, 'merge-base', '--is-ancestor', sha, ref).then(() => true, () => false)
const cli = () => process.env.ORCA_CLI_COMMAND ?? 'orca'

let stopAll = () => {}
export function deactivate(): void {
  stopAll()
}

export default function activate(orca: OrcaWorkerApi): void {
  const projects = new Map<string, Project>()
  // Terminals of this plugin by run.
  const drivers = new Map<string, string>()
  const screens = new Map<string, string>()
  const voices = new Map<string, { node: string; stream: Stream; text?: string }>()
  let ap = resolve('')
  let words = speak(Intl.DateTimeFormat().resolvedOptions().locale)
  let focused: string | undefined
  let focusName = ''
  let focusBranch = ''
  let holds = 0
  let chosen: string | null | undefined
  let shown: { id: string; question: Question } | undefined
  // The summary may still name a question for a moment after its answer.
  let answeredId: string | undefined
  let details: { job: string; cursor: number; data: any } | undefined
  let merged: { key: string; value: boolean } | undefined
  let posted = ''
  let busy = false
  let again = false
  let closed = false

  const current = () => (focused ? projects.get(focused) : undefined)
  const log = (what: string, error: unknown) =>
    orca.log(`${what}: ${error instanceof Error ? error.message : String(error)}`)

  // ---- following runs

  async function check(project: Project): Promise<void> {
    if (closed || project.checking) return
    project.checking = true
    clearTimeout(project.timer)

    try {
      const { runs } = await call(ap, project.path, ['history'])
      // Every worktree of a repository lists the runs of all branches.
      const own = runs.filter((one: any) => !one.branch || short(one.branch) === project.branch)
      const latest = own.find((one: any) => !one.closed) ?? own[0]

      if (latest?.runId !== project.runId) {
        project.stream?.stop()
        project.stream = undefined
        project.runId = latest?.runId
        project.summary = undefined
        project.definitions = undefined
        if (project.id === focused) chosen = undefined
      }
      if (latest && !project.stream) {
        project.summary = await call(ap, project.path, ['status', '--run', latest.runId])
        if (project.summary.live && !closed && projects.get(project.id) === project) watch(project)
      }
      project.problem = undefined
    } catch (error) {
      const known = error instanceof ApError ? error : new ApError('reply', String(error))
      project.problem = { code: known.code, message: known.message }
    }

    project.checking = false
    schedule(project)
    void refresh()
  }

  function schedule(project: Project): void {
    clearTimeout(project.timer)
    if (closed || projects.get(project.id) !== project) return
    const near = project.id === focused && holds > 0
    project.timer = setTimeout(() => void check(project), near ? FOCUSED_MS : OTHERS_MS)
  }

  function forget(project: Project): void {
    clearTimeout(project.timer)
    project.stream?.stop()
    projects.delete(project.id)
  }

  function watch(project: Project): void {
    const id = project.runId!
    project.stream = follow(ap, project.path, ['watch', '--run', id], (summary) => {
      project.summary = summary
      void refresh()
    }, () => {
      project.stream = undefined
      void check(project)
    })
  }

  /** Reads the plans of the run until every operation of the open task is known. */
  function definitions(project: Project, operations: string[]): Promise<Definitions> {
    const known = (project.definitions ??= {})
    const missing = () => operations.some((one) => !known[one])
    if (!missing()) return Promise.resolve(known)
    return new Promise((done) => {
      const stream = follow(ap, project.path, ['events', '--run', project.runId!], ({ event }) => {
        Object.assign(known, event?.plan?.definitions)
        if (missing()) return
        stream.stop()
        done(known)
      }, () => done(known))
    })
  }

  async function discover(): Promise<void> {
    const { workspaces } = await orca.host.call('workspace.list')
    const seen = new Set<string>()
    for (const one of workspaces) {
      if (one.hostId && one.hostId !== 'local') continue
      // Orca also lists the detached worktrees in which Autopilot's own agents work.
      if (one.kind === 'worktree' && !one.branch) continue
      if (!existsSync(join(one.path, 'autopilot.toml'))) continue
      seen.add(one.id)
      const known = projects.get(one.id)
      const info = { name: one.project ?? one.name, branch: short(one.branch), projectId: one.projectId }
      if (known) Object.assign(known, info)
      else projects.set(one.id, { id: one.id, path: one.path, ...info })
      if (!known) void check(projects.get(one.id)!)
    }
    for (const project of [...projects.values()]) if (!seen.has(project.id)) forget(project)
  }

  async function focus(context: { workspaceId?: string; branch: string; displayName: string } | null) {
    await discover()
    const previous = focused
    focused = context?.workspaceId
    focusName = context?.displayName ?? ''
    focusBranch = short(context?.branch)
    if (previous === focused) return

    chosen = undefined
    const project = current()
    if (project) await check(project)
    else await refresh()
  }

  // ---- what the panel shows

  function openTask(project: Project): string | undefined {
    if (chosen === null) return undefined
    if (chosen && project.summary.jobs.some((job: any) => job.jobId === chosen)) return chosen
    return project.summary.counts.requests ? undefined : activeTask(project.summary)
  }

  function listen(project: Project, job: string | undefined): void {
    const active = holds && job
      ? project.summary.executors.filter((e: any) => e.jobId === job && e.executor.kind === 'agent')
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
          ['logs', '--run', project.runId!, '--attempt', attemptId, '--tail', '10', '--follow'],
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
    const others = [...projects.values()]
      .filter((one) => one.id !== focused && one.summary?.counts.requests && one.summary.state !== 'cancelled')
      .map(({ id, name }) => ({ id, name }))
    const project = current()
    const base = { id: project?.id, project: project?.name ?? focusName, branch: project?.branch ?? focusBranch, others }
    if (!project) return { kind: 'none', ...base }
    if (project.problem) return { kind: 'problem', problem: project.problem, ...base }
    if (!project.summary) return { kind: 'empty', ...base }

    const summary = project.summary
    const id = project.runId!
    const asked = summary.attention.find((one: any) => one.requestId && one.requestId !== answeredId)?.requestId
    if (!asked) shown = undefined
    else if (shown?.id !== asked) {
      shown = { id: asked, question: question(await call(ap, project.path, ['show', asked, '--run', id]), summary) }
    }

    const job = openTask(project)
    listen(project, job)
    if (job && (details?.job !== `${id}/${job}` || details.cursor !== summary.cursor)) {
      details = {
        job: `${id}/${job}`,
        cursor: summary.cursor,
        data: await call(ap, project.path, ['inspect', job, '--run', id])
      }
    }
    const plan = job && details
      ? await definitions(project, Object.values<any>(details.data.nodes).map((node) => node.operation))
      : {}
    const said = new Map([...voices.values()].filter((v) => v.text).map((v) => [v.node, v.text!]))

    const sha = summary.gitResult?.resultSha
    if (summary.state === 'succeeded' && sha) {
      const head = await git(project.path, 'rev-parse', 'HEAD')
      if (merged?.key !== `${sha}/${head}`) {
        merged = { key: `${sha}/${head}`, value: await contains(project.path, sha, head) }
      }
    } else merged = undefined

    const folder = merged?.value ? await resultFolder(project, summary) : undefined

    return {
      kind: 'run',
      ...base,
      run: run(summary, {
        question: shown?.question,
        merged: merged?.value,
        folder: folder && ((await spent(project, folder)) ? 'clean' : 'changed'),
        open: job && details ? { task: job, steps: steps(job, details.data, summary, plan, said) } : undefined
      })
    }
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
    } while (again && !closed)
    busy = false
  }

  function bar(): void {
    const all = [...projects.values()].filter((one) => one.summary)
    const waiting = all.find((one) => one.summary.counts.requests && one.summary.state !== 'cancelled')
    const failed = all.find((one) => one.summary.state === 'attention')
    const own = current()?.summary ? current()! : undefined
    const working = own && own.summary.state !== 'cancelled' ? own : all.find((one) => one.summary.live)
    const one = waiting ?? failed ?? working
    const ready = one?.summary.jobs.filter((job: any) => job.progress.kind === 'completed').length
    const total = one?.summary.jobs.length

    void orca.host.call('statusBar.update', !one ? { id: 'run', visible: false } : {
      id: 'run',
      visible: true,
      tone: waiting ? 'warning' : failed ? 'danger' : 'neutral',
      text: `${one.name} · ${waiting ? words.bar.asks : failed ? words.bar.stopped : words.bar.of(ready, total)}`.slice(0, 64)
    }).catch((error) => log('status bar', error))
  }

  // ---- commands

  const done: Reply = { ok: true }
  const refuse = (code: string, message: string): Failure => ({ ok: false, code, message })
  const failure = (error: unknown): Failure =>
    refuse(String((error as { code?: unknown }).code ?? 'failed'), error instanceof Error ? error.message : String(error))

  function aimed({ project: id, run: runId }: Target): Project | undefined {
    const project = projects.get(id)
    return project?.runId === runId ? project : undefined
  }

  async function act(target: Target, work: (project: Project, summary: any) => Promise<void>): Promise<Reply> {
    const project = aimed(target)
    if (!project?.summary) return refuse('moved', 'The run on screen is no longer the current one')
    try {
      await work(project, project.summary)
      void check(project)
      return done
    } catch (error) {
      // The panel shows a refusal to the person. The log is for what nobody expected.
      if (!(error instanceof ApError)) log('command', error)
      void check(project)
      return failure(error)
    }
  }

  // The driver lives in an Orca terminal, so neither a plugin reload nor the panel can end it.
  async function drive(project: Project, args: string[]): Promise<void> {
    drivers.set(project.runId!, await terminal(project, args))
  }

  async function terminal(project: Project, args: string[]): Promise<string> {
    const command = [ap, ...args].map(quoted).join(' ')
    const opened = await orca.host.call('terminal.create', { workspaceId: project.id, title: 'Autopilot', command })
    return opened.terminalId
  }

  // A working driver already shows the graph. Otherwise ap watch opens it, one terminal per run.
  async function screen(project: Project): Promise<void> {
    const { terminals } = await orca.host.call('terminal.list', { workspaceId: project.id })
    const open = (id: string | undefined) => terminals.some((one) => one.id === id)
    const driver = drivers.get(project.runId!)
    if (project.summary.live && open(driver)) {
      await orca.host.call('terminal.focus', { terminalId: driver! })
      return
    }

    const old = screens.get(project.runId!)
    if (open(old)) await orca.host.call('terminal.close', { terminalId: old! })
    const id = await terminal(project, ['watch', '--run', project.runId!])
    screens.set(project.runId!, id)
    await orca.host.call('terminal.focus', { terminalId: id })
  }

  async function answered(project: Project, reply: any): Promise<void> {
    answeredId = reply.requestId
    shown = undefined
    if (reply.needsResume && !reply.remainingRequests) {
      await drive(project, ['resume', '--run', project.runId!])
    }
  }

  orca.panels.handle('view.get', async ({ locale }) => {
    words = speak(locale)
    bar()
    return plain(await view())
  })
  orca.panels.handle('panel.hold', async (_input, { signal }) => {
    if (++holds === 1) {
      const project = current()
      if (project) void check(project)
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
    }, HOLD_GAP_MS)
    return null
  })
  orca.panels.handle('task.open', async ({ id, ...target }) => {
    if (aimed(target) !== current()) return refuse('moved', 'The run on screen is no longer the current one')
    chosen = id
    await refresh()
    return done
  })

  orca.panels.handle('run.answer', ({ question: id, text, ...target }) =>
    act(target, async (project) => answered(project,
      await call(ap, project.path, ['answer', id, '--run', project.runId!, '--file', '-'], text))))
  orca.panels.handle('run.decide', ({ question: id, approve, ...target }) =>
    act(target, async (project) => answered(project,
      await call(ap, project.path, ['answer', id, '--run', project.runId!, approve ? '--approve' : '--reject']))))
  orca.panels.handle('run.pause', (target) =>
    act(target, async (project) => void (await call(ap, project.path, ['pause', '--run', project.runId!]))))
  orca.panels.handle('run.continue', (target) =>
    act(target, async (project, summary) => {
      if (summary.live) await call(ap, project.path, ['resume', '--run', project.runId!])
      else await drive(project, ['resume', '--run', project.runId!])
    }))
  orca.panels.handle('run.start', (target) => act(target, (project) => drive(project, ['run'])))
  orca.panels.handle('run.screen', (target) => act(target, screen))

  orca.panels.handle('run.discuss', (target) =>
    act(target, async (project, summary) => {
      const command = quoted(ap)
      const id = project.runId!
      const step = summary.attention[0]?.nodeId
      const read = [
        shown && `${command} show ${quoted(shown.id)} --run ${id}`,
        step && `${command} inspect ${quoted(step)} --run ${id}`,
        `${command} status --run ${id}`
      ].filter(Boolean).map((line) => `- ${line}`).join('\n')
      const task = shown ? words.helpAnswer(shown.question.text) : words.helpFailure
      await orca.host.call('agent.launch', {
        workspaceId: project.id,
        agent: String((await orca.settings.get('agent')) ?? 'claude'),
        prompt: `${task}\n\n${words.helpRules(read)}`
      })
    }))

  // ---- the workspace of a result

  // The result gets a workspace of its own, on a branch that starts at the source branch. There Orca's
  // Source Control lists the whole result as committed on the branch.
  async function openResult(project: Project, summary: any): Promise<string> {
    if (!project.projectId) throw new ApError('no_project', 'Orca does not know the project of this folder')
    const known = await resultFolder(project, summary)
    if (known) return known.id

    const { resultSha, sourceBranch } = summary.gitResult
    const { workspaceId } = await orca.host.call('workspace.create', {
      projectId: project.projectId,
      name: resultName(summary),
      baseBranch: short(sourceBranch),
      setup: 'skip'
    })
    const { workspaces } = await orca.host.call('workspace.list')
    const created = workspaces.find((one) => one.id === workspaceId)
    if (!created) throw new ApError('no_workspace', 'Orca did not list the new workspace')
    await git(created.path, 'merge', '--ff-only', resultSha)
    return workspaceId
  }

  // Orca may put a prefix before a branch name and a number after it, so the content decides too.
  async function resultFolder(project: Project, summary: any): Promise<{ id: string; path: string } | undefined> {
    const name = resultName(summary)
    const { workspaces } = await orca.host.call('workspace.list')
    for (const one of workspaces) {
      if (one.projectId !== project.projectId || one.id === project.id) continue
      if (!short(one.branch).split('/').pop()!.startsWith(name)) continue
      if (await contains(one.path, summary.gitResult.resultSha, 'HEAD')) return one
    }
    return undefined
  }

  /** Whether everything in the workspace is already in the project: no edits and no commits of its own. */
  async function spent(project: Project, folder: { path: string }): Promise<boolean> {
    if (await git(folder.path, 'status', '--porcelain')) return false
    return contains(project.path, await git(folder.path, 'rev-parse', 'HEAD'), 'HEAD')
  }

  orca.panels.handle('result.review', (target) =>
    act(target, async (project, summary) => {
      const workspaceId = await openResult(project, summary)
      await orca.host.call('workspace.open', { workspaceId })
      await orca.host.call('commands.run', { action: 'sidebar.sourceControl.toggle' })
    }))

  orca.panels.handle('result.merge', (target) =>
    act(target, async (project, summary) => {
      const { resultSha, sourceBranch, complete } = summary.gitResult
      if (!complete) throw new ApError('partial', 'The result is not complete')
      if ((await git(project.path, 'symbolic-ref', 'HEAD')) !== sourceBranch) {
        throw new ApError('branch', short(sourceBranch))
      }
      if (await git(project.path, 'status', '--porcelain')) throw new ApError('dirty', project.path)
      await git(project.path, 'merge', '--ff-only', resultSha)
    }))

  // Orca itself refuses to delete a folder with uncommitted files and keeps a branch that is not merged.
  orca.panels.handle('result.tidy', (target) =>
    act(target, async (project, summary) => {
      const folder = await resultFolder(project, summary)
      if (!folder) return
      if (!(await spent(project, folder))) throw new ApError('changed', folder.path)
      await exec(cli(), ['worktree', 'rm', '--worktree', folder.id, '--delete-branch', '--json'])
    }))

  orca.panels.handle('queue.items', async (target) => {
    const project = aimed(target)
    if (!project) return refuse('moved', 'The run on screen is no longer the current one')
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
    if (!project) return refuse('moved', 'The run on screen is no longer the current one')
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
    if (!project) return refuse('moved', 'The run on screen is no longer the current one')
    try {
      await call(ap, project.path, add(keys))
      await check(project)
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
    const { result } = JSON.parse((await exec(cli(), ['plugin', 'list', '--json'])).stdout)
    const own = result.plugins.find((one: any) => one.pluginKey.endsWith('.autopilot') && one.status !== 'disabled')
    if (own) await exec(cli(), ['plugin', 'open', own.pluginKey, '--panel', 'autopilot'])
  })

  // ---- start and stop

  orca.events.on('workspace.changed', ({ context }) => focus(context))
  const settings = orca.settings.onDidChange(() => void start())

  async function start(): Promise<void> {
    ap = resolve(String((await orca.settings.get('command')) ?? ''))
    for (const project of [...projects.values()]) forget(project)
    focused = undefined
    await focus(await orca.host.call('workspace.readContext'))
  }
  void start().catch((error) => log('start', error))

  stopAll = () => {
    closed = true
    settings.dispose()
    for (const project of [...projects.values()]) forget(project)
    for (const voice of voices.values()) voice.stream.stop()
  }
}
