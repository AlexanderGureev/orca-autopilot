// The shapes of a plan that the demo shop does not have.
import { assert, test } from 'orca/testing'
import { graph } from './graph'
import { newStory, program, tell } from './story'

const step = (operation: string, needs: string[] = [], planned: object = {}, status = 'succeeded') =>
  ({ operation, executor: { kind: 'external', argv: ['./bin/x'] }, planned: { needs, after: [], ...planned }, state: { status } })
const workflow = (needs: string[], parent?: string) => ({ ...step('w@1', needs, { parent }), executor: { kind: 'workflow' } })
const summary = { live: false, executors: [], attention: [], counts: { repairs: { 'J1/author': 1 } } }
const read = (nodes: object, job: string, story = newStory()) =>
  graph(job, nodes as any, summary, story, new Map()).rows.map((row) => [row.name || row.kind, row.from.join()])

test('a nested workflow stands between the steps around it', () => {
  assert.deepEqual(read({
    author: workflow(['opening', 'visits']), 'author/headline': step('h@1', [], { parent: 'author' }), 'author/write': step('w@2', ['author/headline'], { parent: 'author' }),
    editor: step('e@1', ['author']), opening: step('o@1'), visits: step('v@1')
  }, '1'), [['opening', ''], ['visits', ''], ['author/headline', '0,1'], ['author/write', '2'], ['editor', '3']])
})

test('a step may follow the commit, and a foreach hides its service steps', () => {
  const nodes = {
    J1: workflow(['J1/@base']), 'J1/@base': step('@base'), 'J1/list': step('l@1', [], { parent: 'J1' }),
    'J1/each': step('i@1', ['J1/list'], { parent: 'J1', foreach: { as: 'item', members: ['J1/each/0', 'J1/each/1'] } }),
    'J1/each/@prepare/1': step('@prepare', [], { parent: 'J1/each' }),
    'J1/each/0': step('i@1', ['J1/each/@prepare/1'], { parent: 'J1/each' }), 'J1/each/1': step('i@1', ['J1/each/@prepare/1'], { parent: 'J1/each' }, 'skipped'),
    'J1/ship': workflow(['J1/each'], 'J1'), 'J1/ship/snapshot': step('git.snapshot@1', ['J1/@base', 'J1/each'], { parent: 'J1/ship' }),
    'J1/ship/verify': step('git.verify@1', ['J1/ship/snapshot'], { parent: 'J1/ship' }), 'J1/ship/deliver': step('git.deliver@1', ['J1/ship/verify'], { parent: 'J1/ship' }),
    'J1/show': step('s@1', ['J1/ship'], { parent: 'J1' })
  }
  assert.deepEqual(read(nodes, 'J1'), [['list', ''], ['each', '0'], ['commit', '1'], ['show', '2']])
})

test('attempts add up, and a conflict is not a remark to the author', () => {
  const story = newStory()
  const start = (attemptId: string, nodeId: string, operation: object, turn = 'initial') =>
    ({ type: 'start', attemptId, nodeId, jobId: 'J1', assignment: { uses: nodeId === 'J1/author' ? 'a@1' : 'resolve@1', operation }, turn: { type: turn }, inputs: {} })
  const agent = { kind: 'agent', executor: 'claude' }
  tell(story, { cursor: 1, time: 1_000, event: { type: 'begin' }, changes: {}, actions: [start('a', 'J1/author', agent)] })
  tell(story, { cursor: 2, time: 5_000, event: { type: 'finished', attemptId: 'a', outcome: { message: 'Done' } }, changes: {}, actions: [start('b', 'J1/candidate', agent)] })
  tell(story, { cursor: 3, time: 7_000, event: { type: 'finished', attemptId: 'b' }, changes: {}, actions: [] })
  const { rows, logs } = graph('J1', {
    'J1/author': step('a@1'), 'J1/candidate': step('git.candidate@1', ['J1/author'])
  } as any, summary, story, new Map())
  assert.deepEqual(rows.map(({ kind, mark, ms, returns }) => [kind, mark, ms, returns]), [['agent', 'done', 4_000, 0], ['merge', 'done', 2_000, 0], ['commit', 'wait', undefined, 0]])
  assert.deepEqual([...logs.keys()], ['J1/author', 'J1/#resolver'])
})

test('names the script behind an interpreter', () => {
  assert.deepEqual([['/usr/bin/python3', 'tools/export.py', '--all'], ['perl', '-e', 'print 1'], ['./bin/check']].map(program), ['export.py', 'perl', 'check'])
})
