// Orca's stand-in host refuses undeclared access and wrong parameters. dev/tour.mts covers the
// behaviour with the real ap, but its host accepts any call.
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'

const run = 'R1'
const status = {
  runId: run, state: 'queued', live: false, mode: 'normal', active: false, cursor: 1, attention: [], executors: [],
  counts: { requests: 0, repairs: {}, steps: { total: 1, succeeded: 0, skipped: 0 } },
  jobs: [{ jobId: 'J1', workflow: 'feature', spec: '010', path: 'spec/010-export.md', dependencies: [], after: [], progress: { kind: 'waiting' } }]
}
const replies = {
  history: { runs: [{ runId: run, closed: false, branch: 'refs/heads/main' }, { runId: 'R0', closed: false, branch: 'refs/heads/other' }] },
  status
}

function project(files: Record<string, unknown>): string {
  const path = mkdtempSync(join(tmpdir(), 'orca-autopilot-'))
  writeFileSync(join(path, 'autopilot.toml'), '')
  for (const [name, data] of Object.entries(files)) writeFileSync(join(path, `${name}.json`), JSON.stringify({ version: 2, data }))
  return path
}

test('shows the queue of the focused branch and starts it in a terminal', async () => {
  const path = project(replies)
  const waits = project({ ...replies, status: { ...status, state: 'attention', counts: { ...status.counts, requests: 1 } } })
  const ap = join(path, 'ap')
  writeFileSync(ap, '#!/bin/sh\ncat "$PWD/$1.json"\n')
  chmodSync(ap, 0o755)

  const host = mockHost({
    settings: { command: ap },
    results: {
      'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: 'shop', terminals: [] },
      'workspace.list': {
        workspaces: [{ id: 'w1', kind: 'worktree', name: 'shop', project: 'shop', projectId: 'p1', path, branch: 'main', hostId: 'local' },
          { id: 'w3', kind: 'worktree', name: 'docs', project: 'docs', projectId: 'p3', path: waits, branch: 'main', hostId: 'local' }],
        truncated: false
      },
      'terminal.create': { terminalId: 't1' },
      'agent.launch': { terminalId: 't2' }
    }
  })
  const worker = await mountWorker(main, { host })
  let view: any
  for (let i = 0; i < 100 && !(view?.kind === 'run' && view.others.length); i++) {
    view = await worker.request('view.get', { locale: 'en' })
    await new Promise((next) => setTimeout(next, 20))
  }

  assert.equal(view.run.id, run)
  assert.deepEqual(view.others, [{ id: 'w3', name: 'docs' }])
  assert.deepEqual(view.run.tasks, [{ id: 'J1', key: '010', name: 'export', mark: 'wait', after: [] }])

  assert.deepEqual(await worker.request('run.start', { project: 'w1', run }), { ok: true })
  assert.deepEqual(await worker.request('run.discuss', { project: 'w1', run }), { ok: true })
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
  await worker.deactivate()
})

test('opens the changes of a result in the workspace it already has', async () => {
  const sha = 'a953e16'.padEnd(40, '0')
  const path = project({
    history: { runs: [{ runId: run, closed: true, branch: 'refs/heads/main' }] },
    status: { ...status, state: 'succeeded', gitResult: { resultSha: sha, baseSha: 'b', sourceBranch: 'refs/heads/main', complete: true } }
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
          { ...row, id: 'w2', name: 'result', path: '/nowhere', branch: 'autopilot-a953e16' }
        ],
        truncated: false
      },
      'workspace.open': { opened: true },
      'commands.run': { ran: true }
    }
  })
  const worker = await mountWorker(main, { host })
  let reply: any
  for (let i = 0; i < 100 && !reply?.ok; i++) {
    reply = await worker.request('result.review', { project: 'w1', run })
    await new Promise((next) => setTimeout(next, 20))
  }

  assert.deepEqual(reply, { ok: true })
  assert.equal(host.callsOf('workspace.create').length, 0)
  const acts = host.calls.filter((one) => /^(workspace\.open|commands\.run)$/.test(one.method))
  assert.deepEqual(acts.map((one) => one.params), [{ workspaceId: 'w2' }, { action: 'sidebar.sourceControl.toggle' }])
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})
