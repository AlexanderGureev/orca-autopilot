// The Git side of a result: where it is merged, what stops a merge and the workspace opened for review.
import { open } from 'node:fs/promises'
import type { OrcaWorkerApi } from 'orca/worker'
import { ApError } from './ap.ts'
import { exec, orcaCli } from './cli.ts'
import type { Result } from './protocol.ts'
import { type Project, type Run, short } from './runs.ts'
import { resultName } from './view.ts'

const git = (cwd: string, ...args: string[]) => exec('git', args, { cwd }).then((reply) => reply.stdout.trim())
const contains = (cwd: string, sha: string, ref: string) =>
  git(cwd, 'merge-base', '--is-ancestor', sha, ref).then(() => true, () => false)

export type Tips = Map<string, string>
interface Folder {
  id: string
  path: string
}

/** The commits of HEAD and of every branch, read once for a whole list of runs. */
export async function tips(project: Project): Promise<Tips> {
  const head = git(project.path, 'rev-parse', 'HEAD').catch(() => '')
  const refs = git(project.path, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads').catch(() => '')
  const lines = (await refs).split('\n').filter(Boolean).map((line) => line.split(' ') as [string, string])
  return new Map([...lines, ['HEAD', await head]])
}

/** Whether the project or the branch the run started from already has the result. */
export async function isMerged(project: Project, run: Run, at: Tips): Promise<boolean> {
  const { resultSha, sourceBranch } = run.summary.gitResult
  const places = [...new Set([at.get('HEAD'), at.get(sourceBranch)])].filter(Boolean) as string[]
  const key = places.join()
  if (run.merged?.key !== key) {
    const found = await Promise.all(places.map((place) => contains(project.path, resultSha, place)))
    run.merged = { key, value: found.includes(true) }
  }
  return run.merged.value
}

export async function obstacle(project: Project, run: Run, at: Tips): Promise<Result['obstacle']> {
  const { resultSha, sourceBranch, complete } = run.summary.gitResult
  if (!complete) return 'partial'
  if (short(sourceBranch) !== project.branch) return 'branch'
  return (await contains(project.path, at.get('HEAD') ?? 'HEAD', resultSha)) ? undefined : 'diverged'
}

export async function merge(project: Project, run: Run): Promise<void> {
  const { resultSha, sourceBranch, complete } = run.summary.gitResult
  if (!complete) throw new ApError('partial', 'The result is not complete')
  if ((await git(project.path, 'symbolic-ref', 'HEAD')) !== sourceBranch) {
    throw new ApError('branch', short(sourceBranch))
  }
  if (await git(project.path, 'status', '--porcelain')) throw new ApError('dirty', project.path)
  await git(project.path, 'merge', '--ff-only', resultSha)
}

// ---- the workspace of a result

/**
 * The result gets a workspace of its own, on a branch that starts at the source branch. There Orca's
 * Source Control lists the whole result as committed on the branch.
 */
export async function openFolder(orca: OrcaWorkerApi, project: Project, run: Run): Promise<string> {
  if (!project.projectId) throw new ApError('no_project', 'Orca does not know the project of this folder')
  const known = await folder(orca, project, run)
  if (known) return known.id

  const { resultSha, sourceBranch, baseSha } = run.summary.gitResult
  const kept = (await tips(project)).has(sourceBranch)
  const { workspaceId } = await orca.host.call('workspace.create', {
    projectId: project.projectId,
    name: resultName(run.summary),
    baseBranch: kept ? short(sourceBranch) : baseSha,
    setup: 'skip'
  })
  const { workspaces } = await orca.host.call('workspace.list')
  const created = workspaces.find((one) => one.id === workspaceId)
  if (!created) throw new ApError('no_workspace', 'Orca did not list the new workspace')
  // The source branch may have moved on since the run, so this is not always a fast-forward. The
  // workspace is new and has nothing to lose.
  await git(created.path, 'reset', '-q', '--hard', resultSha)
  return workspaceId
}

// Orca may put a prefix before a branch name and a number after it, so the content decides too.
export async function folder(orca: OrcaWorkerApi, project: Project, run: Run): Promise<Folder | undefined> {
  const name = resultName(run.summary)
  const { workspaces } = await orca.host.call('workspace.list')
  for (const one of workspaces) {
    if (one.projectId !== project.projectId || one.id === project.id) continue
    if (!short(one.branch).split('/').pop()!.startsWith(name)) continue
    if (await contains(one.path, run.summary.gitResult.resultSha, 'HEAD')) return one
  }
  return undefined
}

/** Whether everything in the workspace is already in the project: no edits and no commits of its own. */
export async function spent(project: Project, one: Folder): Promise<boolean> {
  if (await git(one.path, 'status', '--porcelain')) return false
  return contains(project.path, await git(one.path, 'rev-parse', 'HEAD'), 'HEAD')
}

/** Orca itself refuses to delete a folder with uncommitted files and keeps a branch that is not merged. */
export async function tidy(orca: OrcaWorkerApi, project: Project, run: Run): Promise<void> {
  const one = await folder(orca, project, run)
  if (!one) return
  if (!(await spent(project, one))) throw new ApError('changed', one.path)
  await orcaCli('worktree', 'rm', '--worktree', one.id, '--delete-branch')
}

const PIECE = 96 * 1024

/** A piece of a file that Autopilot keeps. The panel cannot read files itself. */
export async function readFile(path: string, from: number): Promise<{ data: string; size: number }> {
  const file = await open(path)
  try {
    const { size } = await file.stat()
    const { buffer, bytesRead } = await file.read(Buffer.alloc(PIECE), 0, PIECE, from)
    return { data: buffer.subarray(0, bytesRead).toString('base64'), size }
  } finally {
    await file.close()
  }
}
