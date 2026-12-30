// How Autopilot lets a failed step run again. The panel and the alerts offer the same.
import { call } from './ap.ts'
import type { Way } from './protocol.ts'
import type { Failed } from './view.ts'

export interface Reading extends Omit<Failed, 'log'> {
  /** The attempt that tells what has happened. */
  attempt?: string
}

/** `issue` is the failure as the summary names it. The answer holds for this version of the run only. */
export async function readFailure(
  command: string, path: string, summary: any, issue: any, log: (what: string, error: unknown) => void
): Promise<Reading> {
  const at = ['--run', summary.runId, '--', issue.nodeId]
  const { result, nextRead, nextStep, nodes } = await call(command, path, ['inspect', ...at])
  // An agent runs again on terms, and only Autopilot knows them.
  const offer = nextRead?.[0] !== 'retry' ? undefined
    : await call(command, path, ['retry', ...at]).catch((error) => (log('retry', error), undefined))
  // A question may have come up meanwhile. It reaches the person by itself.
  const ways: Way[] | undefined = offer?.sessionChoices?.map((one: any) => ({ mode: one.mode, token: one.confirmation }))
    ?? (offer?.confirmation && [{ token: offer.confirmation }])
  // Only a call of an agent is retried on terms, so only then another agent helps.
  const { planned, nextAgent } = (ways && nodes?.[issue.nodeId]) || {}
  return {
    attempt: offer?.attemptId ?? issue.attemptId,
    reason: String(result?.reason ?? ''),
    again: ways ?? (nextStep?.[0] === 'resume' && !summary.live ? 'resume' : undefined),
    lost: issue.outcome === 'lost' || undefined,
    wakes: (ways && offer.mode !== 'normal') || undefined,
    operation: planned?.agentCall?.operation,
    next: nextAgent && { name: nextAgent.name, executor: nextAgent.executor }
  }
}
