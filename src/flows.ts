// Workflows that run beside the queue: what they ask for, how the answers reach the command line and
// which steps will follow. Autopilot checks every value itself, so nothing is checked twice here.
import { call, each } from './ap.ts'
import { graph } from './graph.ts'
import type { Field, Flow, StepRow } from './protocol.ts'
import { newStory } from './story.ts'

type Schema = { type: string; format?: string; description?: string; enum?: unknown[]; minLength?: number; minItems?: number; minimum?: number; maximum?: number; items?: Schema }
export type Values = Record<string, string>

function fieldOf(name: string, schema: Schema): Field | undefined {
  const field = (kind: Field['kind'], more: Partial<Field> = {}): Field => ({ name, kind, about: schema.description, ...more })
  if (schema.enum?.every((one) => typeof one !== 'object')) return field('choice', { options: schema.enum.map(String) })
  switch (schema.type) {
    case 'string': return schema.format === 'artifact' ? field('file') : field('text', { optional: !schema.minLength })
    case 'integer':
    case 'number': return field('number', { min: schema.minimum, max: schema.maximum })
    case 'boolean': return field('flag')
    case 'array': return schema.items?.type === 'string' ? field('list', { optional: !schema.minItems }) : undefined
    default: return undefined
  }
}

/** Autopilot takes a text as it is and everything else as JSON. */
function valueOf({ type }: Schema, text = ''): string {
  if (type === 'string') return text
  if (type === 'array') return JSON.stringify(text.split('\n').map((line) => line.trim()).filter(Boolean))
  return text.trim() || (type === 'boolean' ? 'false' : '')
}

/** The workflows that need no queue. `shell` writes a command the way a terminal takes it. */
export async function flows(ap: string, path: string, shell: (args: string[]) => string): Promise<Flow[]> {
  const all: { name: string; inputs: string[] }[] = await call(ap, path, ['get', 'workflows'])
  const cards = await each(all, async ({ name, inputs }) => ({ card: await call(ap, path, ['get', 'workflows', name]), order: inputs }))
  return cards.filter(({ card }) => card.direct).map(({ card: { name, description, inputs }, order }): Flow => {
    // The list keeps the order of the author, the card sorts by name.
    const schemas = order.map((key): [string, Schema] => [key, inputs[key]])
    const fields = schemas.map(([key, schema]) => fieldOf(key, schema))
    return {
      name, about: description, fields: fields.filter((one) => one !== undefined),
      command: fields.every(Boolean) ? undefined
        : shell(['run', '--workflow', name, ...schemas.flatMap(([key, schema]) => ['--input', `${key}=<${schema.type}>`])])
    }
  })
}

/** The arguments of `ap plan` and `ap run`. */
export async function flowArgs(ap: string, path: string, name: string, values: Values): Promise<string[]> {
  const { inputs } = await call(ap, path, ['get', 'workflows', name])
  return ['--workflow', name, ...Object.entries<Schema>(inputs).flatMap(([key, schema]) => ['--input', `${key}=${valueOf(schema, values[key])}`])]
}

/** The steps of a plan as they will look in the run. */
export function preview({ jobId, nodes, definitions }: any): StepRow[] {
  const steps = Object.entries<any>(nodes).map(([id, planned]) => {
    const { kind, executor, argv, agent } = definitions[planned.uses] ?? {}
    return [id, {
      operation: planned.uses, planned, executor: { kind, executor, argv }, state: { status: 'waiting' }, nextAgent: agent && { name: agent, executor }
    }]
  })
  const summary = { live: false, state: 'queued', executors: [], attention: [], counts: { repairs: {} } }
  const { rows } = graph(String(jobId), Object.fromEntries(steps), summary, { ...newStory(), definitions }, new Map())
  // Agents are changed in a run, and there is none yet.
  return rows.map(({ operation: _, ...row }) => row)
}
