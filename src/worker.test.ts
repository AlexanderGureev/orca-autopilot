// Orca's stand-in host refuses undeclared access and wrong parameters. dev/tour.mts covers the
// behaviour with the real ap, but its host accepts any call.
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
  for (const [name, data] of Object.entries(files)) writeFileSync(join(path, `${name}.json`), JSON.stringify({ version: 2, data }))
}

test('shows the queue of the focused branch and starts it in a terminal', async () => {
  const path = project(replies)
  const waits = project({ ...replies, status: { ...status, state: 'attention', counts: { ...status.counts, requests: 1 } } })
  const ap = join(path, 'ap')
  writeFileSync(ap, '#!/bin/sh\ncat "$PWD/$1.json"\n')
  chmodSync(ap, 0o755)

  // Discussing must never start a real agent from a test.
  const log = join(path, 'cli.log')
  process.env.ORCA_CLI_COMMAND = join(path, 'orca')
  const installed = { ok: true, result: { agents: [{ id: 'codex', name: 'Codex' }, { id: 'claude', name: 'Claude', default: true }], outcome: { kind: 'terminal', handle: 't9' } } }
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
  for (let i = 0; i < 100 && !(view?.kind === 'run' && view.others.length); i++) {
    view = await worker.request('view.get', { locale: 'en' })
    await new Promise((next) => setTimeout(next, 20))
  }

  assert.equal(view.run.id, run)
  assert.deepEqual(view.others, [{ id: 'w3', name: 'docs' }])
  assert.deepEqual(view.run.tasks, [{ id: 'J1', key: '010', name: 'export', mark: 'wait', after: [], agents: [] }])

  // The driver has not shown itself yet, so the second press opens no second terminal.
  for (const _ of [1, 2]) assert.deepEqual(await worker.request('run.start', { project: 'w1', run }), { ok: true })
  assert.equal(((await worker.request('view.get', { locale: 'en' })) as any).starting, true)
  // Orca's default agent until the person picks another. A pick of the default is not saved.
  const launched = () => readFileSync(log, 'utf8').split('\n').filter((line) => line.startsWith('agent launch')).at(-1)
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
  assert.deepEqual(host.callsOf('terminal.create').map((call: any) => call.params ?? call), [
    { workspaceId: 'w1', title: 'Autopilot', command: `${ap} run` }
  ])
  assert.deepEqual(worker.refusals, [])
  assert.deepEqual(worker.logs, [])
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
