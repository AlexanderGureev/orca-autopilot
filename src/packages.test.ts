// What the panel says about packages before anything changes.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { installed, updates } from './packages'

const path = mkdtempSync(join(tmpdir(), 'orca-autopilot-'))
const ap = join(path, 'ap')
const commit = (digit: string) => digit.repeat(40)
const reply = (name: string, body: object) => writeFileSync(join(path, `${name}.json`), JSON.stringify({ version: 2, ...body }))
writeFileSync(ap, '#!/bin/sh\ncat "$PWD/$1$3$4.json"\n', { mode: 0o755 })

test('lists a package by whatever it brings and tells a pinned one', async () => {
  reply('getworkflows', { data: [{ name: 'mail.send', package: 'mail' }, { name: 'own' }] })
  reply('getoperations', { data: [{ uses: 'courier.quote@1', package: 'courier' }, { uses: 'own@1' }] })
  reply('getworkflowsmail.send', { data: { package: { name: 'mail', commit: commit('a'), rev: 'refs/tags/v1.0.0' } } })
  reply('getoperationscourier.quote@1', { data: { package: { name: 'courier', commit: commit('b'), rev: 'refs/heads/next' } } })
  assert.deepEqual(await installed(ap, path), {
    list: [{ name: 'courier', version: 'bbbbbbb', pinned: false }, { name: 'mail', version: 'v1.0.0', pinned: true }], dirty: false
  })
  reply('getworkflows', { error: { code: 'invalid_project', message: 'autopilot.lock is missing for declared packages (mail). Run ap sync to install them.' } })
  assert.deepEqual(await installed(ap, path), { list: [], dirty: false, unsynced: true })
})

test('compares every package with the one that would come', async () => {
  const [a, b, c] = ['a', 'b', 'c'].map((digit) => ({ commit: commit(digit) }))
  reply('sync--dry-run', { data: { changed: true, previous: { gone: a, moved: a, same: b }, packages: { fresh: { ...c, rev: commit('c') }, moved: c, same: b } } })
  const { list, changed } = await updates(ap, path)
  assert.equal(changed, true)
  assert.deepEqual(list.map(({ name, version, change, next, pinned }) => [name, version, change, next, pinned]), [
    ['fresh', 'ccccccc', 'added', undefined, true], ['gone', 'aaaaaaa', 'removed', undefined, false],
    ['moved', 'aaaaaaa', 'updated', 'ccccccc', false], ['same', 'bbbbbbb', undefined, undefined, false]
  ])
  reply('sync--dry-run', { error: { code: 'invalid_request', message: 'Extra or unknown argument --dry-run' } })
  assert.equal(await updates(ap, path).catch((error) => error.code), 'oldSync')
})
