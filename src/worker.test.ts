// Orca's stand-in host refuses undeclared access and wrong parameters. dev/tour.mts covers the
// behaviour with the real ap, but its host accepts any call.
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, assert, mockHost, mountWorker, test, type TestWorker } from 'orca/testing'
import * as main from './worker'

const run = 'R1'
const status = {
  runId: run, state: 'queued', live: false, mode: 'normal', active: false, cursor: 1, attention: [], executors: [],
  counts: { requests: 0, repairs: {}, steps: { total: 1, succeeded: 0, skipped: 0 } },
  jobs: [{ jobId: 'J1', workflow: 'feature', spec: '010', path: 'spec/010-export.md', dependencies: [], after: [], progress: { kind: 'waiting' } }]
}
const replies = {
  history: { runs: [{ runId: run, closed: false, branch: 'refs/heads/main' }, { runId: 'R0', closed: false, branch: 'refs/heads/other' }] },
  status,
  inspect: { nodes: {} }
}

let worker: TestWorker
afterEach(() => worker.deactivate())

function project(files: Record<string, unknown>): string {
  const path = mkdtempSync(join(tmpdir(), 'orca-autopilot-'))
  writeFileSync(join(path, 'autopilot.toml'), '')
  writeReplies(path, files)
  return path
}

function writeReplies(path: string, files: Record<string, unknown>): void {
  for (const [name, data] of Object.entries(files)) writeFileSync(join(path, `${name}.json`), `${JSON.stringify({ version: 2, data })}\n`)
}

test('shows the queue of the focused branch and starts it without a terminal', async () => {
  const path = project(replies)
  const waits = project({ ...replies, show: { requestId: 'Q1', jobId: 'J1', kind: 'question', message: 'Which?' }, status: { ...status, state: 'attention', attention: [{ requestId: 'Q1', nodeId: 'J1/impl', jobId: 'J1' }], counts: { ...status.counts, requests: 1 } } })
  const ap = join(path, 'ap')
  const starts = join(path, 'starts.log')
  process.env.NODE_CHANNEL_FD = '3'
  writeFileSync(ap, `#!/bin/sh\n[ "$1" = run ] && echo "$* $([ -t 0 ] && echo terminal) fd=$NODE_CHANNEL_FD" >> '${starts}' && sleep 2\ncat "$PWD/$1.json"\n`)
  chmodSync(ap, 0o755)

  // Discussing must never start a real agent from a test.
  const log = join(path, 'cli.log')
  process.env.ORCA_CLI_COMMAND = join(path, 'orca')
  const installed = { ok: true, result: { agents: [{ id: 'codex', name: 'Codex' }, { id: 'claude', name: 'Claude', default: true }], outcome: { kind: 'terminal', handle: 't9' }, plugins: [{ pluginKey: 'local.autopilot', status: 'running' }] } }
  writeFileSync(process.env.ORCA_CLI_COMMAND, `#!/bin/sh\necho "$1 $2 $3 $4" >> '${log}'\necho '${JSON.stringify(installed)}'\n`, { mode: 0o755 })

  const host = mockHost({
    settings: { command: ap },
    results: {
      'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: 'shop', terminals: [] },
      'workspace.list': {
        workspaces: [{ id: 'w1', kind: 'worktree', name: 'shop', project: 'shop', projectId: 'p1', path, branch: 'main', hostId: 'local' },
          { id: 'w3', kind: 'worktree', name: 'docs', project: 'docs', projectId: 'p3', path: waits, branch: 'main', hostId: 'local' }],
        truncated: false
      },
      'terminal.create': { terminalId: 't1' }
    }
  })
  worker = await mountWorker(main, { host })
  let view: any
  for (let i = 0; i < 100 && !(view?.kind === 'run' && view.elsewhere); i++) {
    view = await worker.request('view.get', { locale: 'en' })
    await new Promise((next) => setTimeout(next, 20))
  }

  assert.equal(view.run.id, run)
  assert.deepEqual([view.projects, view.elsewhere], [2, 1])
  assert.deepEqual(view.run.tasks, [{ id: 'J1', key: '010', name: 'export', mark: 'wait', after: [], agents: [] }])

  // The driver has not shown itself yet, so the second press starts no second one.
  const presses = [1, 2].map(() => worker.request('run.start', { project: 'w1', run }))
  for (let i = 0; i < 100 && !existsSync(starts); i++) await new Promise((next) => setTimeout(next, 20))
  assert.deepEqual(await worker.request('run.start', { project: 'w1', run }), { ok: true })
  assert.equal(((await worker.request('view.get', { locale: 'en' })) as any).starting, true)
  writeReplies(path, { status: { ...status, cursor: 2 }, run: {} })
  assert.deepEqual(await Promise.all(presses), [{ ok: true }, { ok: true }])
  assert.equal(readFileSync(starts, 'utf8'), 'run --json  fd=\n')
  // The reason of a refusal reaches the person.
  await new Promise((next) => setTimeout(next, 2_500))
  writeFileSync(join(path, 'run.json'), '{"version":2,"error":{"code":"taken","message":"Another driver works"}}\n')
  assert.deepEqual(await worker.request('run.start', { project: 'w1', run }), { ok: false, code: 'taken', message: 'Another driver works' })
  // Orca's default agent until the person picks another. A pick of the default is not saved.
  const launched = (what = 'agent launch') => readFileSync(log, 'utf8').split('\n').filter((line) => line.startsWith(what)).at(-1)
  assert.deepEqual(await worker.request('run.discuss', { project: 'w1', run }), { ok: true })
  assert.equal(launched(), 'agent launch --agent claude')
  assert.equal((await worker.request('agents.choose', { id: 'codex' })).chosen, 'codex')
  await worker.request('run.discuss', { project: 'w1', run })
  assert.equal(launched(), 'agent launch --agent codex')
  await worker.request('agents.choose', { id: 'claude' })
  assert.equal(host.data().settings.agent, '')
  // The person switched projects or the run was replaced between the drawing and the press.
  for (const target of [{ project: 'w2', run }, { project: 'w1', run: 'R0' }]) {
    const reply = await worker.request('run.start', target)
    assert.equal(!reply.ok && reply.code, 'moved')
  }
  assert.deepEqual(host.callsOf('terminal.create'), [])

  // The item in the status bar leads to all projects, whether the panel is open or not.
  await worker.command('open')
  assert.equal(launched('plugin open'), 'plugin open local.autopilot --panel')
  const all: any = await worker.request('view.get', { locale: 'en' })
  assert.deepEqual([all.kind, all.board.needs.map((one: any) => [one.name, one.kind])], ['board', [['docs', 'question']]])
  // Two presses on a row are one visit.
  const visits: any[] = await Promise.all([1, 2].map(() => worker.request('board.visit', { project: 'w3', need: 'Q1' })))
  assert.deepEqual(visits.map((one) => [one.kind, one.project, one.away, one.tour]), Array(2).fill(['run', 'docs', true, { at: 1, of: 1 }]))
  assert.deepEqual(worker.refusals, [])
  assert.deepEqual(worker.logs, ['driver: Another driver works'])
})

test('changes an agent, remembers it and gives it to the next run once', async () => {
  const operations = { 'author@1': 'agy', 'review@1': 'codex' }
  const step = (operation: string, name: string) => ({
    operation, executor: { kind: 'agent' }, planned: { needs: [], after: [], agentCall: { operation } }, state: { status: 'waiting' }, nextAgent: { name, executor: name, model: 'm1' }
  })
  const path = project({
    ...replies,
    history: { runs: [{ runId: run, closed: false, branch: 'refs/heads/main' }] },
    get: [{ name: 'agy', executor: 'agy', model: 'm1' }, { name: 'codex', executor: 'codex', model: 'm2' }],
    plan: { agentOperations: operations },
    inspect: { nodes: { 'J1/author': step('author@1', 'agy'), 'J1/review': step('review@1', 'codex') } },
    events: { cursor: 1, time: 1, event: { type: 'begin', plan: { agentOperations: operations } }, changes: {}, actions: [] },
    switch: {}
  })
  const ap = join(path, 'ap')
  const log = join(path, 'switch.log')
  writeFileSync(log, '')
  writeFileSync(ap, `#!/bin/sh\n[ "$1" = switch ] && echo "$*" >> '${log}'\ncat "$PWD/$1.json"\n`, { mode: 0o755 })
  const host = mockHost({
    settings: { command: ap },
    results: {
      'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: 'shop', terminals: [] },
      'workspace.list': {
        workspaces: [{ id: 'w1', kind: 'worktree', name: 'shop', project: 'shop', projectId: 'p1', path, branch: 'main', hostId: 'local' }],
        truncated: false
      }
    }
  })
  worker = await mountWorker(main, { host })
  const until = async (id: string) => {
    for (let i = 0; i < 100; i++) {
      const view: any = await worker.request('view.get', { locale: 'en' })
      if (view.kind === 'run' && view.run.id === id) return
      await new Promise((next) => setTimeout(next, 100))
    }
    assert.equal('no run', id)
  }
  await until(run)
  const target = { project: 'w1', run }
  const lines = () => readFileSync(log, 'utf8').split('\n').filter(Boolean)

  const before: any = await worker.request('crew.get', target)
  assert.deepEqual(before.posts.map(({ steps, choice, kept }: any) => [steps[0], choice, kept]),
    [['author', { agent: 'agy' }, false], ['review', { agent: 'codex', model: 'm1' }, false]])
  await worker.request('crew.choose', { ...target, operation: 'review@1', choice: { agent: 'agy' }, keep: false })
  assert.equal(host.data().settings.crew, undefined)
  await worker.request('crew.choose', { ...target, operation: 'author@1', choice: { agent: 'codex', effort: 'high' }, keep: true })
  assert.deepEqual(host.data().settings.crew, { p1: { choices: { 'author@1': { agent: 'codex', effort: 'high' } }, runs: [run] } })
  assert.deepEqual(lines(), [
    `switch --json agy --operation review@1 --run ${run}`, `switch --json codex --operation author@1 --effort high --run ${run}`
  ])

  // Somebody adds a queue in a terminal. The open runs of other branches are not touched.
  writeReplies(path, {
    history: { runs: [{ runId: 'R2', closed: false, branch: 'refs/heads/main' }, { runId: 'R3', closed: false, branch: 'refs/heads/other' }, { runId: run, closed: true, branch: 'refs/heads/main' }] },
    status: { ...status, runId: 'R2' }
  })
  await until('R2')
  for (let i = 0; i < 50 && lines().length < 3; i++) await new Promise((next) => setTimeout(next, 50))
  await worker.request('run.pause', { project: 'w1', run: 'R2' })
  assert.deepEqual(lines().slice(2), ['switch --json codex --operation author@1 --effort high --run R2'])
  assert.deepEqual((host.data().settings.crew as any).p1.runs, ['R2'])

  // Back to the agent of the project, there is nothing left to remember.
  await worker.request('crew.keep', { project: 'w1', run: 'R2', operation: 'author@1', keep: false })
  assert.deepEqual(host.data().settings.crew, {})
  assert.deepEqual(worker.refusals, [])
})

test('changes only the queue on screen, again when it was busy, and starts a workflow once', async () => {
  const second = { ...status.jobs[0]!, jobId: 'J2', spec: '011', path: 'spec/011-import.md' }
  const queue = { ...status, queueWorkspace: 'git', jobs: [status.jobs[0], second] }
  const path = project({ ...replies, status: queue, queue: { runId: run, jobs: queue.jobs }, move: {}, stop: {}, cancel: {} })
  const log = join(path, 'ap.log')
  const ap = join(path, 'ap')
  // The first change meets a driver that has just written. A started workflow is in the list from then on.
  const conflict = JSON.stringify({ version: 2, error: { code: 'version_conflict', message: 'busy' } })
  writeFileSync(ap, `#!/bin/sh\necho "$*" >> '${log}'\nif [ "$1" = move ] && [ ! -e "$PWD/busy" ]; then touch "$PWD/busy"; echo '${conflict}'; exit 2; fi\n[ "$1 $3" = 'get workflows' ] && exec cat "$PWD/card.json"\ncat "$PWD/$1.json"\n`, { mode: 0o755 })
  writeReplies(path, { run: {}, card: { name: 'notes', inputs: { topic: { type: 'string' } } } })
  const host = mockHost({
    settings: { command: ap },
    results: {
      'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: 'shop', terminals: [] },
      'workspace.list': {
        workspaces: [{ id: 'w1', kind: 'worktree', name: 'shop', project: 'shop', projectId: 'p1', path, branch: 'main', hostId: 'local' }],
        truncated: false
      },
      'terminal.create': { terminalId: 't1' }
    }
  })
  worker = await mountWorker(main, { host })
  let view: any
  for (let i = 0; i < 100 && view?.kind !== 'run'; i++) {
    view = await worker.request('view.get', { locale: 'en' })
    await new Promise((next) => setTimeout(next, 20))
  }
  const target = { project: 'w1', run }
  const said = (what: RegExp) => readFileSync(log, 'utf8').split('\n').filter((line) => what.test(line))
  assert.deepEqual(view.run.tasks.map((one: any) => one.free), [{ holds: [] }, { holds: [] }])

  assert.deepEqual(await worker.request('queue.move', { ...target, id: 'J2', before: 'J1' }), { ok: true })
  assert.deepEqual(said(/^move/), Array(2).fill('move --json J2 --before J1'))
  // To the end a task goes by letting the others pass.
  assert.deepEqual(await worker.request('queue.move', { ...target, id: 'J1' }), { ok: true })
  assert.deepEqual(said(/^move/).at(-1), 'move --json J2 --before J1')
  // Both commands name no run, so another queue on the branch must not be touched.
  writeReplies(path, { queue: { runId: 'R9', jobs: [] } })
  const reply = await worker.request('queue.remove', { ...target, id: 'J2' })
  assert.deepEqual([!reply.ok && reply.code, said(/^remove/)], ['moved', []])
  await worker.request('run.stop', target)
  await worker.request('run.cancel', target)
  assert.deepEqual(said(/^(stop|cancel)/), [`stop --json --run ${run}`, `cancel --json --run ${run}`])

  const input = { project: 'w1', name: 'notes', values: { topic: "it's\nnew" } }
  const starts = [1, 2].map(() => worker.request('flow.start', input))
  for (let i = 0; i < 200 && !said(/^run/).length; i++) await new Promise((next) => setTimeout(next, 20))
  writeReplies(path, { history: { runs: [{ runId: 'F1', closed: false, workflow: 'notes' }, ...replies.history.runs] } })
  assert.deepEqual(await Promise.all(starts), [{ ok: true }, { ok: true }])
  assert.match(readFileSync(log, 'utf8'), /^run --json --workflow notes --input topic=it's\nnew$/m)
  assert.equal(said(/^run/).length, 1)
  assert.deepEqual(worker.refusals, [])
})

test('takes tasks from the source the person has chosen', async () => {
  const items = [{ key: 'cart.md', path: 'cart.md' }, { key: 'Z-1', title: 'Fix the cart' }, { key: '012', path: 'spec/012-import.md' }, { key: '011', jobId: 'J1' }]
  const path = project({ ...replies, queue: { runId: run, jobs: [], sources: ['specs', 'tickets'] }, available: { items }, add: { plan: { queue: { jobs: [] } }, change: { before: { jobs: [] } } } })
  const [ap, log] = [join(path, 'ap'), join(path, 'ap.log')]
  writeFileSync(ap, `#!/bin/sh\necho "$*" >> '${log}'\ncat "$PWD/$1.json"\n`, { mode: 0o755 })
  const host = mockHost({
    settings: { command: ap },
    results: {
      'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: 'shop', terminals: [] },
      'workspace.list': {
        workspaces: [{ id: 'w1', kind: 'worktree', name: 'shop', project: 'shop', projectId: 'p1', path, branch: 'main', hostId: 'local' }],
        truncated: false
      }
    }
  })
  worker = await mountWorker(main, { host })
  for (let i = 0, kind = ''; i < 100 && kind !== 'run'; i++) {
    kind = ((await worker.request('view.get', { locale: 'en' })) as any).kind
    await new Promise((next) => setTimeout(next, 20))
  }
  const target = { project: 'w1', run }
  const said = () => readFileSync(log, 'utf8').split('\n').filter((line) => /^(available|add)/.test(line))
  const first: any = await worker.request('queue.items', target)
  assert.deepEqual([first.source, first.sources], ['specs', ['specs', 'tickets']])
  assert.deepEqual(first.items.map((one: any) => [one.number, one.title]), [[undefined, 'cart'], ['Z-1', 'Fix the cart'], ['012', 'import']])
  await worker.request('queue.items', { ...target, source: 'tickets' })
  await worker.request('queue.preview', { ...target, keys: ['cart.md'], source: 'tickets' })
  // The only source needs no name, and an older Autopilot does not tell how many there are.
  for (const sources of [['specs'], undefined]) {
    writeReplies(path, { queue: { runId: run, jobs: [], sources } })
    assert.equal(((await worker.request('queue.items', target)) as any).source, undefined)
  }
  writeReplies(path, { queue: { runId: run, jobs: [], sources: [] } })
  assert.deepEqual(await worker.request('queue.items', target), { items: [], sources: [] })
  assert.deepEqual(said(), [
    'available --json --source specs', 'available --json --source tickets', 'add --json --with-deps --source tickets --dry-run -- cart.md', 'available --json', 'available --json'
  ])
  assert.deepEqual(worker.refusals, [])
})

test('opens a result in the folder it already has and leaves edited folders alone', async () => {
  const path = project({})
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: path, encoding: 'utf8' }).trim()
  git('init', '-q', '-b', 'main')
  git('commit', '-q', '--allow-empty', '-m', 'result')
  const folder = join(path, '../', `${path.split('/').pop()}-result`)
  // A person may have a branch prefix, and Orca numbers a taken name.
  git('worktree', 'add', '-q', '-b', 'alex/result-010-2', folder)
  const gitResult = { resultSha: git('rev-parse', 'HEAD'), baseSha: 'b', sourceBranch: 'refs/heads/main', complete: true }
  writeReplies(path, {
    history: { runs: [{ runId: run, closed: true, branch: 'refs/heads/main' }] },
    status: { ...status, state: 'succeeded', queueWorkspace: 'git', gitResult },
    inspect: replies.inspect
  })
  const ap = join(path, 'ap')
  writeFileSync(ap, '#!/bin/sh\ncat "$PWD/$1.json"\n')
  chmodSync(ap, 0o755)

  const row = { kind: 'worktree', project: 'shop', projectId: 'p1', hostId: 'local' }
  const host = mockHost({
    settings: { command: ap },
    results: {
      'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: 'shop', terminals: [] },
      'workspace.list': {
        workspaces: [
          { ...row, id: 'w1', name: 'shop', path, branch: 'main' },
          { ...row, id: 'w2', name: 'result-010', path: folder, branch: 'alex/result-010-2' }
        ],
        truncated: false
      },
      'workspace.open': { opened: true },
      'commands.run': { ran: true }
    }
  })
  worker = await mountWorker(main, { host })
  const target = { project: 'w1', run }
  let view: any
  for (let i = 0; i < 100 && view?.kind !== 'run'; i++) {
    view = await worker.request('view.get', { locale: 'en' })
    await new Promise((next) => setTimeout(next, 20))
  }
  assert.equal(view.run.result.folder, 'clean')

  assert.deepEqual(await worker.request('result.review', target), { ok: true })
  assert.equal(host.callsOf('workspace.create').length, 0)
  const acts = host.calls.filter((one) => /^(workspace\.open|commands\.run)$/.test(one.method))
  assert.deepEqual(acts.map((one) => one.params), [{ workspaceId: 'w2' }, { action: 'sidebar.sourceControl.toggle' }])

  // A commit of the person is not in main, so the folder stays.
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'mine'], { cwd: folder })
  const reply = await worker.request('result.tidy', target)
  assert.equal(!reply.ok && reply.code, 'changed')
  assert.deepEqual(worker.refusals, [])
})

test('finds Autopilot and a project that come after the plugin', async () => {
  const path = project(replies)
  rmSync(join(path, 'autopilot.toml'))
  // Whoever runs the tests has Autopilot already.
  const { HOME, PATH } = process.env
  Object.assign(process.env, { HOME: join(path, 'home'), PATH: '/usr/bin:/bin' })
  mkdirSync(join(path, 'home/.local/bin'), { recursive: true })
  const host = mockHost({
    settings: { command: '' },
    results: {
      'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: 'shop', terminals: [] },
      'workspace.list': {
        workspaces: [{ id: 'w1', kind: 'worktree', name: 'shop', project: 'shop', projectId: 'p1', path, branch: 'main', hostId: 'local' }],
        truncated: false
      }
    }
  })
  try {
    worker = await mountWorker(main, { host })
    void worker.request('panel.hold').catch(() => {})
    const until = async (kind: string) => {
      let view: any
      for (let i = 0; i < 100 && view?.kind !== kind; i++) {
        view = await worker.request('view.get', { locale: 'en' })
        await new Promise((next) => setTimeout(next, 100))
      }
      assert.equal(view.kind, kind)
      return view
    }
    await until('none')
    writeFileSync(join(path, 'autopilot.toml'), '')
    assert.equal((await until('problem')).problem.code, 'missing')
    writeFileSync(join(path, 'home/.local/bin/autopilot'), '#!/bin/sh\ncat "$PWD/$1.json"\n', { mode: 0o755 })
    await until('run')
  } finally {
    Object.assign(process.env, { HOME, PATH })
  }
})
