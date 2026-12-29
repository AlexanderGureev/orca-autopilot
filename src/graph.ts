// The steps of a task as a person follows them. The plan has more nodes than that: Git phases are
// one row, the members of a foreach are parts of theirs, and nested workflows only lend their names.
import type { Mark, Part, StepRow } from './protocol.ts'
import { type Attempt, program, span, spent, type Story } from './story.ts'

const LANES = 4
const PARTS = 200

/** The end of a log key that stands for the agent of a Git step: the one that resolves conflicts. */
export const RESOLVER = '#resolver'

export interface Graph {
  rows: StepRow[]
  /** The attempts behind each log the rows can open. */
  logs: Map<string, Attempt[]>
}

interface Unit {
  id: string
  ids: string[]
  type: 'step' | 'group' | 'commit' | 'merge'
  from: Unit[]
}

/** The attempts that work right now. A dead driver leaves some without an end. */
export const working = (summary: any): Set<string> =>
  new Set(summary.live ? summary.executors.map((one: any) => one.attemptId) : [])

/** What was cut off, once nothing works any more. Until then each of these attempts is a question. */
export const halted = (summary: any): any[] =>
  summary.live ? [] : summary.attention.filter((one: any) => one.outcome === 'unknown')

const isGit = (operation: string) => /^git\./.test(operation)

function markOf(node: any, live: boolean, idle: boolean): Mark {
  const { status } = node.state
  if (status === 'succeeded') return 'done'
  if (status === 'skipped') return 'skip'
  if (node.requestId && !idle) return 'ask'
  if (status === 'running') return live ? 'run' : 'wait'
  if (status === 'failed' || status === 'rejected') return 'fail'
  if (status === 'cancelled') return 'cancel'
  return 'wait'
}

function together(marks: Mark[]): Mark {
  for (const one of ['ask', 'fail', 'run', 'cancel'] as const) if (marks.includes(one)) return one
  if (marks.every((mark) => mark === 'skip')) return marks.length ? 'skip' : 'wait'
  return marks.every((mark) => mark === 'done' || mark === 'skip') ? 'done' : 'wait'
}

export function graph(job: string, nodes: Record<string, any>, summary: any, story: Story, said: Map<string, string>): Graph {
  const all = Object.keys(nodes)
  // Steps of a queue job start with its ID, steps of a direct workflow do not.
  const prefix = all.some((id) => id.startsWith(`${job}/`)) ? `${job}/` : ''
  const active = working(summary)
  // A step that was cut off starts anew when the run goes on, so it waits like the others.
  const idle = new Set(halted(summary).map((one) => one.nodeId))
  const markAt = (id: string, live = summary.live) => markOf(nodes[id], live, idle.has(id))
  const byNode = new Map<string, Attempt[]>()
  for (const one of story.attempts.values()) byNode.set(one.node, [...(byNode.get(one.node) ?? []), one])

  const kind = (id: string): string => {
    const { operation, executor } = nodes[id]
    const known = story.definitions[operation]?.kind
      ?? byNode.get(id)?.find((one) => one.uses === operation && one.kind !== 'local')?.kind ?? executor.kind
    // inspect names the executor of the last phase, and around a program that is Git.
    return !isGit(operation) && (known === 'git' || known === 'local') ? 'external' : known
  }
  const parents = (id: string): string[] => {
    const parent = nodes[id]?.planned.parent
    return parent && parent !== job && nodes[parent] ? [parent, ...parents(parent)] : []
  }
  const holds = (id: string) => !!nodes[id].planned.foreach || kind(id) === 'workflow'
  const mine = all.filter((id) => id !== job && id.startsWith(prefix) && !/(^|\/)@/.test(id.slice(prefix.length)))
  const leaves = mine.filter((id) => !holds(id))
  const inside = (id: string) => leaves.filter((leaf) => parents(leaf).includes(id))
  const needs = (id: string): string[] => [...new Set<string>([...(nodes[id]?.planned.needs ?? []), ...(nodes[id]?.planned.after ?? [])])]

  // ---- the rows: steps, groups and one commit

  const units: Unit[] = []
  const unitOf = new Map<string, Unit>()
  const unit = (id: string, type: Unit['type'], ids: string[]) => {
    const one: Unit = { id, type, ids, from: [] }
    units.push(one)
    for (const each of ids) unitOf.set(each, one)
    return one
  }
  for (const id of mine) {
    if (!nodes[id].planned.foreach || parents(id).some((one) => nodes[one].planned.foreach)) continue
    unitOf.set(id, unit(id, 'group', inside(id)))
  }
  const service = leaves.filter((id) => !unitOf.has(id) && isGit(nodes[id].operation))
  for (const id of leaves) if (!unitOf.has(id) && !service.includes(id)) unit(id, 'step', [id])

  const below = new Map<string, Set<string>>()
  const before = (id: string): Set<string> => {
    const known = below.get(id)
    if (known) return known
    const found = new Set<string>()
    below.set(id, found)
    for (const need of [...needs(id), ...parents(id).flatMap(needs)]) {
      found.add(need)
      for (const one of [...before(need), ...inside(need)]) found.add(one)
    }
    return found
  }
  // A lone snapshot for a review is not a commit, and a step may follow only the end of one.
  const commit = service.some((id) => !/^git\.snapshot/.test(nodes[id].operation)) ? unit(`${job}/`, 'commit', service) : undefined
  const last = new Set(service.filter((id) => !service.some((other) => other !== id && before(other).has(id))))

  const behind = (id: string, seen = new Set<string>()): Unit[] => {
    const parent = parents(id)[0]
    return [...needs(id).flatMap((need) => stands(need, seen)), ...(parent ? behind(parent, seen) : [])]
  }
  /** The rows a need stands for. What has no row passes on its own needs. */
  const stands = (need: string, seen: Set<string>): Unit[] => {
    if (seen.has(need) || !nodes[need]) return []
    seen.add(need)
    const row = (id: string) => (unitOf.get(id) !== commit || last.has(id) ? unitOf.get(id) ?? [] : [])
    const found = unitOf.has(need) ? [row(need)].flat() : inside(need).flatMap(row)
    return found.length ? found : behind(need, seen)
  }
  for (const one of units) {
    const starts = one === commit ? [...last] : one.type === 'group' ? [one.id, ...one.ids] : one.ids
    one.from = [...new Set(starts.flatMap((id) => behind(id)))].filter((other) => other !== one)
  }
  const reach = (one: Unit, seen = new Set<Unit>()): Set<Unit> => {
    for (const other of one.from) if (!seen.has(other)) reach(other, seen.add(other))
    return seen
  }
  const nearest = units.map((one) => one.from.filter((two) => !one.from.some((other) => other !== two && reach(other).has(two))))
  for (const [index, one] of units.entries()) one.from = nearest[index]!

  const git = service.flatMap((id) => byNode.get(id) ?? [])
  if (commit && git.some((one) => one.kind === 'agent')) {
    const merge: Unit = { id: `${job}/${RESOLVER}`, type: 'merge', ids: service, from: commit.from }
    units.push(merge)
    commit.from = [merge]
  }

  const level = new Map<Unit, number>()
  const depth = (one: Unit): number => {
    if (!level.has(one)) level.set(one, Math.max(-1, ...one.from.map(depth)) + 1)
    return level.get(one)!
  }
  units.sort((a, b) => depth(a) - depth(b) || a.id.localeCompare(b.id, 'en', { numeric: true }))

  // ---- what each row says

  const logs = new Map<string, Attempt[]>()
  const attemptsOf = (ids: string[]) => ids.flatMap((id) => byNode.get(id) ?? []).sort((a, b) => a.start - b.start)
  const log = (key: string, ids: string[], fits: (one: Attempt) => boolean): string | undefined => {
    const own = attemptsOf(ids)
    // A failed Git phase has the reason, the others have nothing to read.
    const some = own.filter((one) => fits(one) || (one.kind === 'local' && one === own.at(-1) && ids.some((id) => markAt(id, true) === 'fail')))
    if (!some.length) return undefined
    logs.set(key, some)
    return key
  }
  const speaks = (one: Attempt) => one.kind !== 'local'

  /** The agent at work or the one that did the step, and before a call the one it will go to. */
  const agent = (id: string, latest: Attempt | undefined, mark: Mark): Pick<StepRow, 'who' | 'alias' | 'next' | 'operation'> => {
    const { nextAgent: next, planned, operation, executor } = nodes[id]
    const past = /^(done|run|ask|skip|cancel)$/.test(mark) ? latest : undefined
    const who = past?.who ?? next?.executor ?? latest?.who ?? story.definitions[operation]?.executor ?? executor.executor ?? ''
    const alias = past ? past.alias : next?.name
    const open = !/^(succeeded|cancelled)$/.test(summary.state) && /^(wait|run|ask|fail)$/.test(mark)
    return {
      who,
      alias: alias === who ? undefined : alias,
      next: open && past && next && next.name !== (past.alias ?? who) ? { name: next.name, executor: next.executor } : undefined,
      operation: open ? planned.agentCall?.operation : undefined
    }
  }
  const about = (id: string, mark: Mark): Pick<StepRow, 'who' | 'kind' | 'alias' | 'next' | 'operation'> => {
    const known = story.definitions[nodes[id].operation]
    const what = kind(id)
    if (what === 'approval') return { kind: 'owner', who: '' }
    const latest = byNode.get(id)?.findLast(speaks)
    if (what === 'agent') return { kind: 'agent', ...agent(id, latest, mark) }
    return { kind: 'program', who: program(known?.argv) || latest?.who || program(nodes[id].executor.argv) }
  }
  const time = (attempts: Attempt[]): Pick<StepRow, 'since' | 'before' | 'ms'> => {
    const now = attempts.findLast((one) => active.has(one.id))
    const ms = spent(attempts)
    if (!now) return attempts.some((one) => one.end !== undefined) ? { ms } : {}
    return { since: now.start, before: spent(attempts.filter(speaks)) || undefined }
  }

  const label = (group: string, member: string, index: number): string => {
    const name = nodes[group].planned.foreach.as
    const value = attemptsOf([member, ...inside(member)]).map((one) => one.inputs[name]?.value).find((one) => one !== undefined)
    const text = value && typeof value === 'object' ? Object.values(value).find((one) => typeof one === 'string') : value
    return text === undefined ? `${index + 1}` : String(text).split('\n')[0]!.slice(0, 80)
  }
  const parts = (group: string): Part[] => {
    const members: string[] = nodes[group].planned.foreach.members ?? []
    return members.slice(0, PARTS).map((id, index) => {
      const ids = nodes[id] && !holds(id) ? [id] : inside(id)
      const mark = together(ids.map((one) => markAt(one)))
      const { since, ms } = span(attemptsOf(ids), active)
      return { id, name: label(group, id, index), mark, since, ms, log: log(id, ids, speaks) }
    })
  }

  const rows = units.map((one): StepRow => {
    const row = {
      id: one.id,
      name: one.id.slice(prefix.length),
      lane: Math.min(units.filter((other) => depth(other) === depth(one)).indexOf(one), LANES - 1),
      from: one.from.map((other) => units.indexOf(other)),
      returns: 0
    }
    if (one.type === 'merge') {
      const agents = git.filter((each) => each.kind === 'agent')
      const now = agents.at(-1)!
      const { requestId, state } = nodes[now.node]
      const isLast = byNode.get(now.node)!.at(-1) === now
      const mark: Mark = active.has(now.id) ? 'run' : isLast && requestId && !idle.has(now.node) ? 'ask' : isLast && state.status === 'failed' ? 'fail' : isLast && state.status === 'running' ? 'wait' : 'done'
      return { ...row, name: '', kind: 'merge', ...agent(now.node, now, mark), mark, ...time(agents), said: said.get(now.node), log: log(row.id, one.ids, (each) => each.kind === 'agent') }
    }
    if (one.type === 'commit') {
      const own = git.filter((each) => each.kind !== 'agent')
      const marks = one.ids.map((id) => markAt(id))
      const busy = own.some((each) => active.has(each.id))
      const resolver = units.find((other) => other.type === 'merge')
      const late = git.length && git.at(-1)!.kind === 'agent' && resolver
      const mark: Mark = late ? 'wait' : marks.includes('fail') ? 'fail' : marks.includes('ask') ? 'ask'
        : marks.every((each) => each === 'done') ? 'done' : busy && one.from.every((other) => finished(other)) ? 'run' : 'wait'
      return { ...row, name: '', kind: 'commit', who: '', mark, ...(mark === 'wait' ? {} : time(own)), log: log(row.id, one.ids, (each) => speaks(each) && each.kind !== 'agent') }
    }
    if (one.type === 'group') {
      const some = parts(one.id)
      const ready = some.filter((part) => part.mark === 'done' || part.mark === 'skip').length
      const mark = some.length ? together(some.map((part) => part.mark)) : markAt(one.id)
      return {
        ...row, ...about(one.id, mark), mark,
        ...span(attemptsOf(one.ids), active), parts: some, ready
      }
    }
    const id = one.id
    const own = byNode.get(id) ?? []
    const mark = markAt(id)
    const repairs = own.filter((each) => each.turn === 'repair' && speaks(each)).length
    return {
      ...row, ...about(id, mark), mark, ...time(own), said: said.get(id), log: log(id, [id], speaks),
      // The count of the run also has conflicts that were resolved for this author.
      returns: Math.min(repairs, summary.counts.repairs[id] ?? 0)
    }
  })
  return { rows, logs }

  function finished(one: Unit): boolean {
    if (one.type === 'merge') return !git.some((each) => each.kind === 'agent' && active.has(each.id))
    return one.ids.every((id) => ['done', 'skip'].includes(markAt(id)))
  }
}
