// What the event log of a run tells about its attempts: who worked, for how long and with what
// outcome. Autopilot dates every record, so the time of a step is a sum and not a guess.
import type { Way } from './protocol.ts'

export type Definitions = Record<string, { kind: string; executor?: string; argv?: string[]; outputs?: Record<string, { format?: string }> }>

export interface Attempt {
  id: string
  node: string
  job: string
  /** agent, external, command or local: a step may also have Git phases of its own. */
  kind: string
  uses: string
  who: string
  /** The name of the agent in the project. Older versions of Autopilot had none. */
  alias?: string
  argv?: string[]
  model?: string
  effort?: string
  /** initial, answer or repair. */
  turn: string
  /** How the person let it start after a failure. */
  way?: Way['mode']
  inputs: Record<string, { value?: unknown }>
  start: number
  end?: number
  message?: string
  outputs?: Record<string, unknown>
}

export interface Story {
  cursor: number
  definitions: Definitions
  /** The agent operations of the run. Older versions of Autopilot do not name them. */
  operations: Record<string, string>
  attempts: Map<string, Attempt>
}

export const newStory = (): Story => ({ cursor: 0, definitions: {}, operations: {}, attempts: new Map() })

const INTERPRETERS = /^(python[\d.]*|perl|ruby|node|deno|bun|sh|bash|zsh)$/

/** The name of a program. Behind an interpreter it is the script that tells what runs. */
export function program(argv: string[] | undefined): string {
  if (!argv?.length) return ''
  const base = (path: string) => path.split('/').pop()!
  const [name, script] = argv
  return INTERPRETERS.test(base(name!)) && script && !script.startsWith('-') ? base(script) : base(name!)
}

/** Adds one record of `ap events`. */
export function tell(story: Story, { cursor, time, event, changes, actions }: any): void {
  story.cursor = cursor
  Object.assign(story.definitions, event.plan?.definitions)
  Object.assign(story.operations, event.plan?.agentOperations)

  const open = [...story.attempts.values()].filter((one) => one.end === undefined)
  for (const one of open) {
    const status = changes[one.node]
    const over = status && !(status.status === 'running' && status.attemptId === one.id)
    if (over || (event.type === 'finished' && event.attemptId === one.id)) one.end = time
  }
  const finished = event.type === 'finished' ? story.attempts.get(event.attemptId) : undefined
  if (finished && event.outcome) Object.assign(finished, { message: event.outcome.message, outputs: event.outcome.outputs })

  for (const action of actions ?? []) {
    if (action.type !== 'start') continue
    const { operation, uses } = action.assignment
    story.attempts.set(action.attemptId, {
      id: action.attemptId,
      node: action.nodeId,
      job: action.jobId,
      kind: operation.kind,
      uses,
      who: operation.executor ?? program(operation.argv),
      alias: operation.agent,
      argv: operation.argv,
      model: operation.model,
      effort: operation.effort,
      turn: action.turn.type,
      way: action.sessionMode,
      inputs: action.inputs ?? {},
      start: time
    })
  }
}

/** The time between the first start and the last end, which is how long a person waited. */
export function span(attempts: Attempt[], working: Set<string>): { since?: number; ms?: number } {
  if (!attempts.length) return {}
  const since = Math.min(...attempts.map((one) => one.start))
  if (attempts.some((one) => working.has(one.id))) return { since }
  const ends = attempts.flatMap((one) => one.end ?? [])
  return ends.length ? { ms: Math.max(...ends) - since } : {}
}

export const spent = (attempts: Attempt[]): number =>
  attempts.reduce((sum, one) => sum + (one.end === undefined ? 0 : one.end - one.start), 0)
