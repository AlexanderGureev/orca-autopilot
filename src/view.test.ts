// What a person decides by: an approval, a place in the queue, a run that was stopped or cancelled.
import { assert, test } from 'orca/testing'
import { newStory, tell } from './story'
import { canTake, criteria, documentNames, question, run, tasks } from './view'

const sha = 'a'.repeat(40)
const summary = { jobs: [{ jobId: 'J1', spec: '010', path: 'spec/actual/010-label.md' }], artifacts: [{ sha256: 'f1' }] }
const shown = (subject: string, message: string, inputs = {}) =>
  ({ requestId: 'Q1', jobId: 'J1', kind: 'approval', subject, message, revision: 'r', inputs })

test('takes the criteria of the owner and never the requirements', () => {
  const spec = `+++
format = 1
+++
# 010. Label
## Requirements
1. A requirement
## Критерии готовности
1. **First** — by a command
2. Second
   2.1. in two parts

   and a note
### By hand
3. Third
\`\`\`
1. not a criterion
\`\`\`

Not a part of the third.
`
  assert.equal(criteria(spec, [2, 3]), '2. Second\n   2.1. in two parts\n\n   and a note\n3. Third\n```\n1. not a criterion\n```')
  assert.equal(criteria('# 010\nText.\n\n1. Only list\n', [1]), '1. Only list')
  // A missing number, two lists without a name and a number used twice.
  assert.equal(criteria(spec, [4]), undefined)
  assert.equal(criteria('## A\n1. One\n## B\n1. Two\n', [1]), undefined)
  assert.equal(criteria('## Acceptance criteria\n1. One\n\nText\n\n1. Two\n', [1]), undefined)
})

test('an approval names its documents, or shows the value itself', () => {
  const message = `Accept criteria [1] of job 010 for ${sha} → ${sha}?\nFull documents\ngit cat-file blob ${sha}:spec/archive/010-label.md\ngit cat-file blob '${sha}:spec/archive/010 log.md'`
  const accept = shown('accept-criteria', message)
  assert.deepEqual(documentNames(accept), [`${sha}:spec/archive/010-label.md`, `${sha}:spec/archive/010 log.md`])
  const { criteria: one, subject } = question(accept, summary, [{ file: '010-label.md', sha, text: '1. The label is right' }])
  assert.deepEqual([one, subject], [{ numbers: [1], text: '1. The label is right' }, [{ name: '010-label.md', file: '010-label.md', sha }]])

  const export_ = shown('approve draft', 'Export?', { subject: { value: '# News' } })
  assert.deepEqual(documentNames(export_), [])
  assert.deepEqual(question(export_, summary).subject, [{ name: 'subject', text: '# News', json: undefined }])
  const file = shown('approve draft', 'Export?', { subject: { value: 'out/news.md', artifact: 'f1' } })
  assert.deepEqual(question(file, summary).subject, [{ name: 'subject', file: 'news.md', sha: 'f1' }])
})

const job = (jobId: string, kind: string, dependencies: string[] = [], after: string[] = []) =>
  ({ jobId, spec: jobId.slice(1).padStart(3, '0'), path: `spec/${jobId.slice(1).padStart(3, '0')}-x.md`, dependencies, after, progress: { kind } })
const queue = (jobs: object[], more = {}) => ({
  runId: 'R', queueWorkspace: 'git', state: 'running', live: true, mode: 'normal', executors: [], attention: [], jobs,
  counts: { requests: 0, repairs: {}, steps: { total: 1, succeeded: 0, skipped: 0 } }, ...more
})

test('only a task that has not started can move or leave', () => {
  const story = newStory()
  // J2 has begun and waits for a free slot, which looks like a task that has not started.
  const start = { type: 'start', attemptId: 'a', nodeId: 'J2/@base', jobId: 'J2', assignment: { uses: '@base', operation: { kind: 'local' } }, turn: { type: 'initial' }, inputs: {} }
  tell(story, { cursor: 1, time: 1, event: { type: 'begin' }, changes: {}, actions: [start] })
  const jobs = [job('J1', 'completed'), job('J2', 'waiting'), job('J3', 'waiting', ['J2']), job('J4', 'waiting', ['J1']), job('J5', 'waiting'), job('J6', 'waiting', [], ['J5'])]
  const places = (all: object[], open = true) => tasks(queue(all), story, open).map((one) => one.free?.holds)
  assert.deepEqual(places(jobs), [undefined, undefined, [], [], ['006'], []])
  assert.deepEqual(places(jobs, false), Array(6).fill(undefined))
})

test('a step that a stop has cut off waits to go on and asks nothing', () => {
  const attention = [
    { kind: 'needsAttention', requestId: 'Q1', nodeId: 'J1/impl', jobId: 'J1', outcome: 'unknown' }, { kind: 'needsAttention', requestId: 'Q2', nodeId: 'J2/impl', jobId: 'J2' }
  ]
  const of = (more: object) => run(queue([job('J1', 'needsAttention'), job('J2', 'needsAttention')], { attention, counts: { ...queue([]).counts, requests: 2 }, ...more }), {})
  const stopped = of({ live: false, mode: 'stopped', state: 'paused' })
  assert.deepEqual([stopped.phase, stopped.cut, stopped.tasks.map((one) => one.mark), stopped.moreQuestions], ['stopped', [{ request: 'Q1', task: '001', step: 'impl' }], ['wait', 'ask'], 0])
  // While others work, somebody has to decide about it, and a stop takes a moment.
  const live = of({})
  assert.deepEqual([live.cut, live.tasks.map((one) => one.mark), live.moreQuestions], [undefined, ['ask', 'ask'], 1])
  assert.deepEqual([of({ mode: 'stopped' }).phase, of({ mode: 'paused' }).phase], ['stopping', 'paused'])
  const retry = question({ ...shown('J1/impl a@1', 'stopped, external effects unknown'), nodeId: 'J1/impl', retry: true }, summary)
  assert.equal(retry.retry, 'impl')
})

test('a cancelled queue leaves what it has finished', () => {
  const gitResult = { resultSha: 'b', baseSha: 'a', partial: true, complete: false }
  const of = (more: object) => canTake(queue([], { state: 'cancelled', live: false, gitResult: { ...gitResult, ...more } }))
  assert.deepEqual([of({}), of({ resultSha: 'a' }), of({ partial: false, resultSha: undefined })], [true, false, false])
})
