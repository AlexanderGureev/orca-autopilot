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
  for (let i = 0; i < 200 && lines().length < 3; i++) await new Promise((next) => setTimeout(next, 50))
  await worker.request('run.pause', { project: 'w1', run: 'R2' })
  assert.deepEqual(lines().slice(2), ['switch --json codex --operation author@1 --effort high --run R2'])
  assert.deepEqual((host.data().settings.crew as any).p1.runs, ['R2'])

  // Back to the agent of the project, there is nothing left to remember.
  await worker.request('crew.keep', { project: 'w1', run: 'R2', operation: 'author@1', keep: false })
  assert.deepEqual(host.data().settings.crew, {})
  assert.deepEqual(worker.refusals, [])
})

test('offers the ways to run a failed step again and sends the token of the chosen one', async () => {
  const failedAt = (cursor: number) => ({
    ...status, state: 'attention', cursor, attention: [{ kind: 'failed', nodeId: 'J1/impl', jobId: 'J1', attemptId: 'a1', outcome: 'failed' }]
  })
  const offer = { attemptId: 'a1', mode: 'paused', confirmation: 't1', sessionChoices: [{ mode: 'continue', confirmation: 't1' }, { mode: 'new', confirmation: 't2' }] }
  const path = project({
    ...replies, status: failedAt(1), retry: offer,
    inspect: { result: { reason: 'HTTP 429' }, nextRead: ['retry'], nodes: { 'J1/impl': { operation: 'author@1', executor: { kind: 'agent' }, planned: { needs: [], after: [], agentCall: { operation: 'author@1' } }, state: { status: 'failed' }, nextAgent: { name: 'claude', executor: 'claude' } } } }
  })
  const ap = join(path, 'ap')
  const log = join(path, 'confirmed')
  writeFileSync(ap, `#!/bin/sh\ncase "$*" in *--confirm*) echo "$*" >> '${log}'; cat "$PWD/confirm.json" ;; *) cat "$PWD/$1.json" ;; esac\n`, { mode: 0o755 })
  worker = await mountWorker(main, { host: mockHost({
    settings: { command: ap },
    results: {
      'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: 'shop', terminals: [] },
      'workspace.list': { workspaces: [{ id: 'w1', kind: 'worktree', name: 'shop', project: 'shop', projectId: 'p1', path, branch: 'main', hostId: 'local' }], truncated: false }
    }
  }) })
  const failure = async (fits: (one: any) => boolean) => {
    for (let i = 0; i < 300; i++) {
      const view: any = await worker.request('view.get', { locale: 'en' })
      if (view.run?.failure && fits(view.run.failure)) return view.run.failure
      await new Promise((next) => setTimeout(next, 20))
    }
    assert.fail('The failure did not show up')
  }
  // Every command makes the worker look at the run again, a refused one too.
  const refused = async (token: string) => {
    writeFileSync(join(path, 'confirm.json'), '{"version":2,"error":{"code":"version_conflict","message":"The version has changed"}}\n')
    const reply: any = await worker.request('run.again', { project: 'w1', run, node: 'J1/impl', token })
    assert.equal(reply.code, 'version_conflict')
  }

  const first = await failure(() => true)
  assert.deepEqual(first.again, [{ mode: 'continue', token: 't1' }, { mode: 'new', token: 't2' }])
  assert.deepEqual([first.reason, first.wakes, first.lost, first.next], ['HTTP 429', true, undefined, { name: 'claude', executor: 'claude' }])

  // The session is gone, so the next offer has other terms and another token.
  writeReplies(path, { status: { ...failedAt(2), attention: [{ ...failedAt(2).attention[0], outcome: 'lost' }] }, retry: { ...offer, mode: 'normal', confirmation: 't3', sessionChoices: [{ mode: 'new', confirmation: 't3' }] } })
  await refused('t2')
  assert.match(readFileSync(log, 'utf8'), /^retry --json --run R1 --confirm t2 -- J1\/impl\n$/)
  const second = await failure((one) => one.lost)
  assert.deepEqual([second.again, second.wakes], [[{ mode: 'new', token: 't3' }], undefined])

  // An older Autopilot offers one way and does not tell which.
  writeReplies(path, { status: failedAt(3), retry: { attemptId: 'a1', mode: 'normal', confirmation: 't4' } })
  await refused('t3')
  assert.deepEqual((await failure((one) => !one.lost)).again, [{ token: 't4' }])
  // A question has come up instead of an offer, and it is no way to run anything.
  writeReplies(path, { status: failedAt(4), retry: { requestId: 'Q1', kind: 'question', message: 'Which?' } })
  await refused('t4')
  assert.equal((await failure((one) => !Array.isArray(one.again))).again, undefined)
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
  const before = said()

  // The Autopilot of a closed queue cannot read the settings of today. The project names its sources itself.
  const refusal = (code: string, message: string) => JSON.stringify({ version: 2, error: { code, message } })
  writeReplies(path, { pause: {}, history: { runs: [{ runId: run, closed: true, state: 'succeeded', branch: 'refs/heads/main' }] } })
  writeFileSync(ap, `#!/bin/sh
echo "$*" >> '${log}'
case "$*" in
  queue*) echo '${refusal('invalid_project', 'unknown field agents')}'; exit 2;;
  'available --json') echo '${refusal('invalid_request', 'choose --source from ["specs", "tickets"]')}'; exit 2;;
esac
cat "$PWD/$1.json"
`, { mode: 0o755 })
  // Any command makes the worker look at the project again.
  await worker.request('run.pause', target)
  for (let i = 0; i < 200 && (await worker.request('queue.items', target) as any).code; i++) await new Promise((next) => setTimeout(next, 50))
  const again: any = await worker.request('queue.items', { ...target, source: 'tickets' })
  assert.deepEqual([again.source, again.sources, again.items.length], ['tickets', ['specs', 'tickets'], 3])
  assert.deepEqual(before, [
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

test('sends separate owner alerts without a panel, keeps receipts and catches quick runs while away', async () => {
  const path = project({
    history: { runs: [{ runId: run, closed: false, branch: 'refs/heads/main' }, { runId: 'old', closed: true, state: 'succeeded' }] },
    status: { ...status, active: true, state: 'attention', mode: 'normal', attention: [
      { kind: 'needsAttention', requestId: 'Q1', jobId: 'J1', nodeId: 'J1/impl' },
      { kind: 'failed', attemptId: 'a1', jobId: 'J1', nodeId: 'J1/review' }
    ], queueWorkspace: 'git' },
    show: { requestId: 'Q1', kind: 'question', message: 'CSV or Excel?\nBoth?', inputs: { key: 'private-input' } },
    inspect: { result: { status: 'failed', reason: 'Missing schema' }, nextRead: ['retry'], nodes: { 'J1/review': { planned: { agentCall: { operation: 'review@1' } } } }, diagnostics: 'private-log' },
    retry: { attemptId: 'a1', mode: 'normal', confirmation: 'private-token' }
  })
  const ap = join(path, 'ap')
  const log = join(path, 'sent')
  const cli = join(path, 'orca')
  process.env.ORCA_CLI_COMMAND = cli
  writeFileSync(ap, '#!/bin/sh\ncat "$PWD/$1.json"\n', { mode: 0o755 })
  writeFileSync(cli, `#!/bin/sh
set -eu
if [ "$1 $2" = 'bot list' ]; then
  echo '{"ok":true,"result":{"bots":[{"id":"phone","name":"AP","linked":["Telegram @ap"]},{"id":"other","name":"Other","linked":["Lark"]}]}}'
  exit
fi
[ "$*" = 'bot post --environment local --bot phone --to owner --text-file - --json' ] || exit 1
cat >> '${log}'
echo >> '${log}'
echo '{"ok":true,"result":{"status":"queued","source":"telegram"}}'
`, { mode: 0o755 })

  const host = mockHost({
    settings: { command: ap, language: 'en', telegramBot: 'phone' },
    results: {
      'workspace.readContext': null,
      'workspace.list': {
        workspaces: [{ id: 'w1', kind: 'worktree', name: 'shop', projectId: 'p1', path, branch: 'main', hostId: 'local' }],
        truncated: false
      }
    }
  })
  const waitFor = async (condition: () => boolean) => {
    for (let i = 0; i < 500 && !condition(); i++) await new Promise((next) => setTimeout(next, 20))
    assert.equal(condition(), true, JSON.stringify(worker.logs))
  }
  const receipts = () => JSON.stringify(host.data().storage)
  const sent = () => readFileSync(log, 'utf8')
  worker = await mountWorker(main, { host })
  await waitFor(() => receipts().includes('failed a1'))
  assert.match(sent(), /Question · \*\*010 export\*\*\nshop · main\n\nCSV or Excel\?\nBoth\?\n\n_Reply to this message.*\n\n`Q1` `R1`/)
  assert.match(sent(), /Failed · \*\*010 export\*\*\nshop · main · review\n\n> Missing schema\n\nCosts and external effects may repeat\.\n\n_Reply “again” or “give it to another agent”.*\n\n`R1`/)
  assert.ok(!/private-|`old`/.test(sent()))
  assert.ok(!/CSV|schema|private-/.test(receipts()))
  await worker.deactivate()

  // An alert names the ways that Autopilot offers, and no others.
  const failedAs = async (attemptId: string, issue: object, reply: object) => {
    writeReplies(path, { status: { ...status, active: true, state: 'attention', attention: [{ kind: 'failed', attemptId, jobId: 'J1', nodeId: 'J1/review', ...issue }], queueWorkspace: 'git' }, ...reply })
    worker = await mountWorker(main, { host })
    await waitFor(() => receipts().includes(`failed ${attemptId}`))
    await worker.deactivate()
    return sent().split('🔴').at(-1)!
  }
  const agent = (session: string[], mode = 'normal') => ({
    inspect: { result: { reason: 'HTTP 429' }, nextRead: ['retry'], nodes: { 'J1/review': { planned: { agentCall: { operation: 'review@1' } } } } },
    retry: { attemptId: 'a', mode, confirmation: `secret-${session[0]}`, ...(session.length && { sessionChoices: session.map((mode) => ({ mode, confirmation: `secret-${mode}` })) }) }
  })
  const both = await failedAs('a2', {}, agent(['continue', 'new']))
  assert.match(both, /\n\n> HTTP 429\n\nCosts and external effects may repeat\.\n\n_Reply “continue session”, “new session” or “give it to another agent”, or ask what happened\._\n\n`R1`/)
  assert.match(await failedAs('a3', {}, agent(['new'], 'paused')), /\nThe old session cannot be continued\. Costs .* repeat\. The rest of the run goes on too\.\n\n_Reply “new session” or “give/)
  const lost = await failedAs('a4', { outcome: 'lost' }, agent(['new']))
  assert.match(lost, /\n\nThe provider no longer has this session.*\n\nCosts .* repeat\.\n\n_Reply “new session” or/)
  assert.match(await failedAs('a5', {}, agent([])), /_Reply “again” or “give it to another agent”, or ask/)
  assert.match(await failedAs('a6', {}, { inspect: { result: { reason: 'exit 1' }, nextStep: ['resume'] } }), /> exit 1\n\n_Reply “again”, or ask what happened\._/)
  assert.match(await failedAs('a7', {}, { inspect: { result: { reason: 'exit 1' } } }), /_Reply to ask what happened/)
  assert.ok(!sent().includes('secret-'))
  const before = sent().match(/`R1`/g)?.length

  writeReplies(path, { history: { runs: [
    { runId: 'quick', workflow: 'check', closed: true, state: 'succeeded' },
    { runId: run, closed: false, branch: 'refs/heads/main' },
    { runId: 'old', closed: true, state: 'succeeded' }
  ] } })
  worker = await mountWorker(main, { host })
  await waitFor(() => receipts().includes('"quick":["closed"]'))
  assert.equal(sent().match(/`R1`/g)?.length, before)
  assert.match(sent(), /✅ Done · \*\*010 export\*\*\nshop\n\n`quick`/)
  assert.ok(!sent().includes('`old`'))
  // The last watch snapshot can have an unchanged cursor when the driver disappears.
  await worker.deactivate()
  const idle = { ...status, active: true, state: 'attention', mode: 'normal', live: false, attention: [{ kind: 'paused' }] }
  // Right after an answer the run only waits for its resume.
  const asked = join(path, 'asked')
  writeFileSync(ap, `#!/bin/sh\ncat "$PWD/$1.json"\n[ "$1" != events ] || echo >> '${asked}'\n`, { mode: 0o755 })
  const answered = (time: number) => ({ cursor: 1, time, event: { type: 'answer' }, changes: {}, actions: [] })
  writeReplies(path, { status: idle, events: answered(Date.now()) })
  worker = await mountWorker(main, { host })
  await waitFor(() => existsSync(asked))
  await new Promise((next) => setTimeout(next, 300))
  assert.ok(!receipts().includes('"lost"'))
  assert.ok(!sent().includes('Waiting to be continued'))
  await worker.deactivate()

  writeReplies(path, { events: answered(Date.now() - 300_000) })
  worker = await mountWorker(main, { host })
  await waitFor(() => receipts().includes('"lost"'))
  assert.match(sent(), /Waiting to be continued/)
  await worker.deactivate()

  // The person has stopped it and knows. What the stop has cut off is no question of its own.
  const stopped = sent()
  writeReplies(path, { status: { ...idle, mode: 'stopped', state: 'attention', attention: [
    { kind: 'needsAttention', outcome: 'unknown', requestId: 'Q2', jobId: 'J1', nodeId: 'J1/impl' }
  ] } })
  worker = await mountWorker(main, { host })
  await waitFor(() => receipts().includes(`"${run}":[]`))
  assert.equal(sent(), stopped)

  // An approval shows its criteria, not commits and commands. Without a driver a cut step only waits.
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: path, encoding: 'utf8' }).trim()
  git('init', '-q', '-b', 'main')
  writeFileSync(join(path, 'spec.md'), '# Export\n\n## Criteria\n\n1. A file opens in Excel.\n2. Notes stay out of it.\n')
  git('add', 'spec.md')
  git('commit', '-qm', 'spec')
  const sha = git('rev-parse', 'HEAD')
  await worker.deactivate()
  writeReplies(path, {
    show: {
      requestId: 'Q3', kind: 'approval', subject: 'accept-criteria', jobId: 'J1', nodeId: 'J1/deliver', revision: `J1/0/010,${sha}`,
      message: `Accept criteria [2] of job 010 for ${sha} → ${sha}?\ngit cat-file blob ${sha}:spec.md`,
      delivery: { candidateSha: sha, filesChanged: 4, additions: 20, deletions: 11, checks: { 'J1/candidate': 'succeeded', 'J1/verify': 'succeeded' } }
    },
    status: { ...idle, attention: [
      { kind: 'needsAttention', requestId: 'Q3', jobId: 'J1', nodeId: 'J1/deliver' },
      { kind: 'needsAttention', outcome: 'unknown', requestId: 'Q4', jobId: 'J1', nodeId: 'J1/impl' }
    ] }
  })
  worker = await mountWorker(main, { host })
  await waitFor(() => receipts().includes('"Q3"'))
  const asks = sent().slice(stopped.length)
  assert.match(asks, /Your decision · \*\*010 export\*\*\nshop · main\n\nDoes the result meet the criteria\?\n2\. Notes stay out of it\.\n\n4 files, \+20 −11 · checks passed: verify · version /)
  assert.ok(!asks.includes(sha) && !asks.includes('cat-file') && !asks.includes('Q4'))
  await worker.deactivate()

  writeReplies(path, { status: { ...idle, attention: [{ kind: 'needsAttention', outcome: 'unknown', requestId: 'Q4', jobId: 'J1', nodeId: 'J1/impl' }] } })
  worker = await mountWorker(main, { host })
  await waitFor(() => receipts().includes('"lost"'))
  assert.match(sent().slice(stopped.length), /Waiting to be continued · \*\*010 export\*\*\nshop · main\n\nCut off, will start anew:\n- impl\n\n_Reply “continue”\._/)
  assert.equal(sent().match(/Waiting to be continued/g)?.length, 2)
  await worker.deactivate()

  // Finished since the last look: the message takes the result and not what was known before.
  worker = await mountWorker(main, { host })
  writeReplies(path, {
    history: { runs: [{ runId: run, closed: true, state: 'succeeded', branch: 'refs/heads/main' }] },
    status: { ...status, state: 'succeeded', queueWorkspace: 'git', durationMs: 720_000, gitResult: { resultSha: sha, baseSha: 'b', sourceBranch: 'refs/heads/main', filesChanged: 2, additions: 5, deletions: 1 } }
  })
  await worker.request('bots.choose', { id: 'phone' })
  await waitFor(() => receipts().includes(`"${run}":["closed"]`))
  assert.match(sent(), /✅ Done · \*\*010 export\*\*\nshop · main · 12 min\n\n2 files, \+5 −1 · already in main\n\n`R1`/)
  assert.equal((await worker.request('bots.test')).ok, true)
  const previous = sent()
  await worker.request('bots.choose', { id: 'other' })
  assert.equal((await worker.request('bots.test')).ok, false)
  assert.equal(sent(), previous)
  await worker.request('bots.choose', { id: '' })
  assert.equal(host.data().settings.telegramBot, '')
  assert.deepEqual(worker.refusals, [])
})
