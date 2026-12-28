// What a person sees before an approval. A wrong line here means a wrong decision.
import { assert, test } from 'orca/testing'
import { criteria, documentNames, question } from './view'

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
