// Which project answers for a run, and what counts as waiting for the person.
import { assert, test } from 'orca/testing'
import { board, need, places, wants } from './board'
import type { Project, Run } from './runs'
import { newStory } from './story'

const run = (id: string, branch: string, summary: object = {}, closed = false): Run => ({
  id, row: { runId: id, branch: `refs/heads/${branch}`, closed }, story: newStory(),
  summary: { state: 'running', live: true, mode: 'normal', queueWorkspace: 'git', cursor: 1, attention: [], executors: [], jobs: [], counts: { requests: 0, steps: {} }, ...summary }
})
const project = (id: string, branch: string, runs: Run[], projectId = 'p1'): Project =>
  ({ id, name: projectId, path: '', branch, projectId, runs: new Map(runs.map((one) => [one.id, one])) })
const none = new Set<string>()
const ask = (...ids: string[]) => ({ attention: ids.map((requestId) => ({ requestId, nodeId: 'J1/impl', jobId: 'J1' })), counts: { requests: ids.length, steps: {} } })

test('a run belongs to the worktree on its branch, and a run without one is not lost', () => {
  const all = [run('A', 'main'), run('B', 'next'), run('C', 'gone'), run('D', 'main', {}, true)]
  const found = places([project('w1', 'main', all), project('w2', 'next', all)])
  assert.deepEqual(found.map((one) => [one.run.id, one.project.id]), [['A', 'w1'], ['B', 'w2'], ['C', 'w1']])
})

test('questions come before a failure, and what is settled does not wait', () => {
  const of = (summary: object, done = none, starting = false) => wants({ project: project('w1', 'main', []), run: run('A', 'main', summary) }, done, starting).map((one) => one.key)
  assert.deepEqual(of(ask('Q1', 'Q2'), new Set(['Q1'])), ['Q2'])
  // The summary still counts the last question for a moment.
  assert.deepEqual(of({ ...ask('Q1'), live: false }, new Set(['Q1'])), [])
  const failed = { state: 'attention', live: false, attention: [{ kind: 'failed', nodeId: 'J1/impl', jobId: 'J1', attemptId: 'a1' }] }
  assert.deepEqual([of(failed), of(failed, none, true)], [['A a1'], []])
  assert.deepEqual([of({ live: false }), of({ live: false, state: 'queued' }), of({ mode: 'pause' }), of({})], [['A 1'], [], [], []])
  // What the person has stopped waits quietly, but a driver that died does not, whatever it cut off.
  const cut = { live: false, attention: [{ requestId: 'Q1', nodeId: 'J1/impl', jobId: 'J1', outcome: 'unknown' }], counts: { requests: 1, steps: {} } }
  assert.deepEqual([of({ ...cut, mode: 'stopped' }), of(cut), of({ ...cut, live: true })], [[], ['A 1'], ['Q1']])
})

test('the board names a branch only where a project is there twice and leaves out empty worktrees', () => {
  const done = { state: 'succeeded', live: false, finishedAt: 5 }
  const [a, b] = [run('A', 'main', ask('Q1')), run('B', 'next', done, true)]
  const all = [project('w1', 'main', [a, b]), project('w2', 'next', [a, b]), project('w3', 'result-010', [a, b]), project('w4', 'main', [], 'p2')]
  const place = { project: all[0]!, run: a }
  const needs = [need(place, wants(place, none, false)[0]!, { kind: 'question', text: 'Which?' }, newStory())]
  const { needs: [first], calm } = board(all, needs, [], [], new Map())
  assert.deepEqual([first!.branch, first!.kind, first!.step], ['main', 'question', 'impl'])
  assert.deepEqual(calm.map(({ project, branch, phase }) => [project, branch, phase]), [['w2', 'next', 'done'], ['w4', undefined, undefined]])
})
