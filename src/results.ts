// The Git side of a result: where it is merged, what stops a merge and the workspaces opened for review.
import { open } from 'node:fs/promises'
import type { OrcaWorkerApi } from 'orca/worker'
import { ApError } from './ap.ts'
import { exec, orcaCli } from './cli.ts'
import type { Result } from './protocol.ts'
import { type Project, type Run, short } from './runs.ts'
import { canTake, type Document, resultName, versionName } from './view.ts'

const git = (cwd: string, ...args: string[]) => exec('git', args, { cwd }).then((reply) => reply.toString().trim())
export const contains = (cwd: string, sha: string, ref: string) =>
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
  const { resultSha, sourceBranch, complete, partial } = run.summary.gitResult
  if (!complete && !partial) return 'partial'
  if (short(sourceBranch) !== project.branch) return 'branch'
  return (await contains(project.path, at.get('HEAD') ?? 'HEAD', resultSha)) ? undefined : 'diverged'
}

export async function merge(project: Project, run: Run): Promise<void> {
  const { resultSha, sourceBranch } = run.summary.gitResult
  if (!canTake(run.summary)) throw new ApError('partial', 'The result is not complete')
  if ((await git(project.path, 'symbolic-ref', 'HEAD')) !== sourceBranch) {
    throw new ApError('branch', short(sourceBranch))
  }
  if (await git(project.path, 'status', '--porcelain')) throw new ApError('dirty', project.path)
  await git(project.path, 'merge', '--ff-only', resultSha)
}

// ---- the workspaces for review

/** Something to look at: the result of a run, or the version of one task that waits for an approval. */
export interface Version {
  name: string
  sha: string
  /** The branch to compare with, or a commit when no branch has it. */
  from: string
}

export async function resultOf(project: Project, { summary }: Run): Promise<Version> {
  const { resultSha, sourceBranch, baseSha } = summary.gitResult
  const kept = (await tips(project)).has(sourceBranch)
  return { name: resultName(summary), sha: resultSha, from: kept ? short(sourceBranch) : baseSha }
}

/** In a series the base is the task accepted before this one, and no branch has it yet. */
export async function versionOf(project: Project, { summary }: Run, shown: any): Promise<Version | undefined> {
  const job = summary.jobs.find((one: any) => one.jobId === shown.jobId)
  if (!job || !shown.delivery?.candidateSha) return undefined
  const { candidateSha, sourceBranch, baseSha } = shown.delivery
  const same = (await tips(project)).get(sourceBranch) === baseSha
  return { name: versionName(job), sha: candidateSha, from: same ? short(sourceBranch) : baseSha }
}

/**
 * A version gets a workspace of its own, on a branch that starts where the version does. There Orca's
 * Source Control lists all its changes as committed on the branch.
 */
export async function openFolder(orca: OrcaWorkerApi, project: Project, { name, sha, from }: Version): Promise<string> {
  if (!project.projectId) throw new ApError('no_project', 'Orca does not know the project of this folder')
  for (const one of await named(orca, project, [name])) {
    if (await contains(one.path, sha, 'HEAD')) return one.id
  }

  const { workspaceId } = await orca.host.call('workspace.create', {
    projectId: project.projectId,
    name,
    baseBranch: from,
    setup: 'skip'
  })
  const { workspaces } = await orca.host.call('workspace.list')
  const created = workspaces.find((one) => one.id === workspaceId)
  if (!created) throw new ApError('no_workspace', 'Orca did not list the new workspace')
  // The source branch may have moved on since the run, so this is not always a fast-forward. The
  // workspace is new and has nothing to lose.
  await git(created.path, 'reset', '-q', '--hard', sha)
  return workspaceId
}

// Orca may put a prefix before a branch name and a number after it, so the content has to decide too.
async function named(orca: OrcaWorkerApi, project: Project, names: string[]): Promise<Folder[]> {
  const { workspaces } = await orca.host.call('workspace.list')
  const known = new Set(names)
  return workspaces.filter((one) => {
    if (one.projectId !== project.projectId || one.id === project.id) return false
    const branch = short(one.branch).split('/').pop()!
    return known.has(branch) || known.has(branch.replace(/-\d+$/, ''))
  })
}

/** The workspaces opened for a finished run: of its result and of the versions that became a part of it. */
export async function folders(orca: OrcaWorkerApi, project: Project, { summary }: Run): Promise<Folder[]> {
  const { resultSha } = summary.gitResult
  const results = await named(orca, project, [resultName(summary)])
  const versions = await named(orca, project, summary.jobs.map(versionName))
  const own = await Promise.all([
    ...results.map((one) => contains(one.path, resultSha, 'HEAD')),
    ...versions.map((one) => contains(one.path, 'HEAD', resultSha))
  ])
  return [...results, ...versions].filter((_, index) => own[index])
}

/** Whether everything in the workspace is already in the project: no edits and no commits of its own. */
export async function spent(project: Project, one: Folder): Promise<boolean> {
  if (await git(one.path, 'status', '--porcelain')) return false
  return contains(project.path, await git(one.path, 'rev-parse', 'HEAD'), 'HEAD')
}

/** Orca itself refuses to delete a folder with uncommitted files and keeps a branch that is not merged. */
export async function tidy(orca: OrcaWorkerApi, project: Project, run: Run): Promise<void> {
  const all = await folders(orca, project, run)
  for (const one of all) if (!(await spent(project, one))) throw new ApError('changed', one.path)
  for (const one of all) await orcaCli('worktree', 'rm', '--worktree', one.id, '--delete-branch')
}

// ---- files

/** Documents by their Git names, commit:path. */
export const documents = (project: Project, names: string[]): Promise<Document[]> =>
  Promise.all(names.map(async (name) => ({
    file: name.split('/').pop()!,
    sha: await git(project.path, 'rev-parse', '--verify', name),
    text: await git(project.path, 'cat-file', 'blob', name)
  })))

const PIECE = 96 * 1024
const BIG = 24 * 1024 * 1024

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

/** The same for a document that only Git has. */
export async function readObject(project: Project, sha: string, from: number): Promise<{ data: string; size: number }> {
  const text = await exec('git', ['cat-file', 'blob', sha], { cwd: project.path, maxBuffer: BIG })
  return { data: text.subarray(from, from + PIECE).toString('base64'), size: text.length }
}
