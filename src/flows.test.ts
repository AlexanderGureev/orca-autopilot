// Inputs of the kinds that the demo shop does not have.
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { flowArgs, flows, preview } from './flows'

const inputs = {
  brief: { type: 'string', format: 'artifact' }, count: { type: 'integer', minimum: 1 }, draft: { type: 'boolean' },
  notes: { type: 'string' }, pages: { type: 'array', items: { type: 'string' }, minItems: 1 }, rate: { type: 'number', enum: [0.5, 1] }
}
const cards: Record<string, object> = {
  all: { name: 'all', direct: true, description: 'Everything', inputs },
  odd: { name: 'odd', direct: true, inputs: { options: { type: 'object' }, topic: { type: 'string', minLength: 1 } } },
  queued: { name: 'queued', direct: false, inputs: {} }
}
const path = mkdtempSync(join(tmpdir(), 'orca-autopilot-'))
const ap = join(path, 'ap')
const list = [{ name: 'all', inputs: ['notes', 'brief', 'count', 'draft', 'pages', 'rate'] }, { name: 'odd', inputs: ['topic', 'options'] }, { name: 'queued', inputs: [] }]
const reply = (data: unknown) => JSON.stringify({ version: 2, data })
writeFileSync(join(path, '.json'), reply(list))
for (const [name, card] of Object.entries(cards)) writeFileSync(join(path, `${name}.json`), reply(card))
writeFileSync(ap, '#!/bin/sh\ncat "$PWD/$4.json"\n')
chmodSync(ap, 0o755)

test('asks for the inputs in the order of the author and leaves the rest to a terminal', async () => {
  const [all, odd, ...others] = await flows(ap, path, (args) => args.join(' '))
  assert.deepEqual(others, [])
  assert.deepEqual(all!.fields.map(({ name, kind, optional }) => [name, kind, !!optional]),
    [['notes', 'text', true], ['brief', 'file', false], ['count', 'number', false], ['draft', 'flag', false], ['pages', 'list', false], ['rate', 'choice', false]])
  assert.deepEqual([all!.command, odd!.command], [undefined, 'run --workflow odd --input topic=<string> --input options=<object>'])
})

test('gives a text as it is and the rest as JSON', async () => {
  const values = { notes: ' "as is"\n', brief: 'docs/a.md', count: ' 3 ', pages: 'one\n\n two ', rate: '0.5' }
  const given = (await flowArgs(ap, path, 'all', values)).filter((one) => one !== '--input').slice(2)
  assert.deepEqual(given, ['brief=docs/a.md', 'count=3', 'draft=false', 'notes= "as is"\n', 'pages=["one","two"]', 'rate=0.5'])
})

test('shows the steps of a plan and changes nobody in them', () => {
  const rows = preview({
    jobId: 1, definitions: { 'write@1': { kind: 'agent', agent: 'author', executor: 'claude' }, 'ok@1': { kind: 'approval' }, 'send@1': { kind: 'command', argv: ['./bin/send'] } },
    nodes: {
      ok: { uses: 'ok@1', needs: ['write'], after: [] }, send: { uses: 'send@1', needs: ['ok'], after: [] },
      write: { uses: 'write@1', needs: [], after: [], agentCall: { operation: 'write@1' } }
    }
  })
  assert.deepEqual(rows.map(({ name, kind, who, alias, mark, operation }) => [name, kind, who, alias, mark, operation]),
    [['write', 'agent', 'claude', 'author', 'wait', undefined], ['ok', 'owner', '', undefined, 'wait', undefined], ['send', 'program', 'send', undefined, 'wait', undefined]])
})
