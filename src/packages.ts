// The Git packages of a project: which versions it has and which it would get. Only `ap sync` changes them.
import { ApError, call, each } from './ap.ts'
import { exec } from './cli.ts'
import type { Package, Packages } from './protocol.ts'

type Info = { commit: string; rev?: string }

/** A tag or a commit in autopilot.toml. Such a package stays where it is until the file changes. */
const isPinned = ({ rev }: Info) => !!rev && !rev.startsWith('refs/heads/')
const version = (one: Info): string =>
  isPinned(one) && !/^[0-9a-f]{40,}$/.test(one.rev!) ? one.rev!.replace('refs/tags/', '') : one.commit.slice(0, 7)

const byName = (a: Package, b: Package) => a.name.localeCompare(b.name, 'en')

/** Autopilot refuses to read a project whose packages are not the declared ones, and every such refusal names the cure. */
export const isUnsynced = (error: unknown): boolean => error instanceof ApError && /Run ap sync/.test(error.message)

/** The files of a sync are part of the project, so somebody has to commit them. */
const isDirty = (path: string): Promise<boolean> =>
  exec('git', ['status', '--porcelain', '--', 'autopilot.lock', 'autopilot.vendor'], { cwd: path }).then((changes) => changes.length > 0, () => false)

/** What is installed, without the network. A package shows itself by what it brings to the project. */
export async function installed(ap: string, path: string): Promise<Packages> {
  const dirty = await isDirty(path)
  try {
    const [workflows, operations]: any[][] = await Promise.all([call(ap, path, ['get', 'workflows']), call(ap, path, ['get', 'operations'])])
    const samples = new Map<string, string[]>()
    for (const { package: name, uses } of operations!) if (name) samples.set(name, ['get', 'operations', uses])
    for (const { package: name, name: workflow } of workflows!) if (name) samples.set(name, ['get', 'workflows', workflow])
    const list = await each([...samples], async ([name, card]): Promise<Package> => {
      const { package: info } = await call(ap, path, card)
      return { name, version: version(info), pinned: isPinned(info) }
    })
    return { list: list.sort(byName), dirty }
  } catch (error) {
    if (isUnsynced(error)) return { list: [], dirty, unsynced: true }
    throw error
  }
}

/** What a sync would change. It asks the repositories of the packages, so this may take a while. */
export async function updates(ap: string, path: string): Promise<Packages> {
  const plan = await call(ap, path, ['sync', '--dry-run']).catch((error) => {
    throw error.code === 'invalid_request' ? new ApError('oldSync', error.message) : error
  })
  const [now, next]: Record<string, Info>[] = [plan.previous, plan.packages]
  const list = [...new Set([...Object.keys(now!), ...Object.keys(next!)])].map((name): Package => {
    const [old, fresh] = [now![name], next![name]]
    const about = { name, version: version(old ?? fresh!), pinned: isPinned(fresh ?? old!) }
    if (!old) return { ...about, change: 'added' }
    if (!fresh) return { ...about, change: 'removed' }
    return old.commit === fresh.commit ? about : { ...about, change: 'updated', next: version(fresh) }
  })
  return { list: list.sort(byName), dirty: await isDirty(path), checked: true, changed: plan.changed }
}

export async function update(ap: string, path: string): Promise<Packages> {
  await call(ap, path, ['sync'])
  return { ...(await installed(ap, path)), checked: true }
}
