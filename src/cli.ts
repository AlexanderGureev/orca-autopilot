// Orca's own command line. It lists the installed agents and starts them the way a new tab does, and
// it deletes workspaces: the plugin API has none of that.
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { ApError } from './ap.ts'
import type { OrcaWorkerApi } from 'orca/worker'
import type { Agents, Tuning } from './protocol.ts'

const run = promisify(execFile)

/**
 * What a program prints. It is read as bytes: Orca runs the worker on Bun, and there a program may never
 * seem to end when its text is decoded on the way.
 */
export async function exec(program: string, args: string[], options: { cwd?: string; maxBuffer?: number; input?: string } = {}): Promise<Buffer> {
  const { input, ...config } = options
  const reply = run(program, args, { ...config, encoding: 'buffer' })
  if (input !== undefined) {
    // A CLI refusal can close the pipe before it has read the message. Its JSON explains why.
    reply.child.stdin?.on('error', () => {}).end(input)
  }
  return (await reply).stdout
}

export const orcaCli = (...args: string[]) => orcaInput(undefined, ...args)

/** Messages go to stdin, away from process listings and command diagnostics. */
export async function orcaInput(input: string | undefined, ...args: string[]): Promise<any> {
  const program = process.env.ORCA_CLI_COMMAND ?? 'orca'
  const reply = await exec(program, [...args, '--json'], { input }).catch((error) => {
    // A refusal comes as JSON too, with exit code 1.
    if (error.stdout?.length) return error.stdout as Buffer
    throw new ApError('orca', error.message)
  })
  const { ok, result, error } = JSON.parse(reply.toString())
  if (ok === false) throw new ApError(error?.code ?? 'orca', error?.message ?? 'Orca refused')
  return result
}

const CLIPBOARDS: Partial<Record<NodeJS.Platform, string[][]>> = {
  darwin: [['pbcopy']],
  linux: [['wl-copy'], ['xclip', '-selection', 'clipboard'], ['xsel', '-ib']]
}

/** For a panel that the browser does not let write. Orca has no call for it. */
export async function toClipboard(text: string): Promise<void> {
  for (const [program, ...args] of CLIPBOARDS[process.platform] ?? []) {
    const ok = await new Promise<boolean>((done) => {
      // pbcopy reads its input in the encoding of the locale, and Orca may start without one.
      const child = spawn(program!, args, { stdio: ['pipe', 'ignore', 'ignore'], env: { ...process.env, LC_CTYPE: 'UTF-8' } })
      child.on('error', () => done(false))
      child.on('close', (code) => done(code === 0))
      child.stdin.on('error', () => {})
      child.stdin.end(text)
    })
    if (ok) return
  }
  throw new Error('No clipboard program')
}

/** The model and the effort by agent, with the names they had when the person picked them. */
type Tuned = Record<string, { model: string; effort?: string; name: string }>
type Settings = Pick<OrcaWorkerApi['settings'], 'get' | 'set'>

const FRESH_MS = 600_000
const ORCA_NAMES: Record<string, string> = { agy: 'antigravity' }

/** The agent a person discusses a run with. The choice lives in the settings of the plugin. */
export class AgentChoice {
  private settings: Settings
  private known = new Map<string, { at: number; models: Tuning['models'] }>()

  constructor(settings: Settings) {
    this.settings = settings
  }

  /** The agents Orca can start here. The saved choice counts while that agent is still among them. */
  async list(): Promise<Agents> {
    const [{ agents: found }, saved, tuned] = await Promise.all([
      orcaCli('agent', 'installed'), this.settings.get('agent'), this.tuned()
    ])
    const list: Agents['list'] = found.map((one: any) => ({
      id: one.id, name: one.name, byDefault: !!one.default, tuned: tuned[one.id]?.name
    }))
    const chosen = list.find((one) => one.id === saved) ?? list.find((one) => one.byDefault) ?? list[0]
    return { list, chosen: chosen?.id }
  }

  /** Orca's default agent is not saved, so a change of it in Orca reaches the panel. */
  async choose(id: string): Promise<Agents> {
    const { list } = await this.list()
    await this.settings.set('agent', list.some((one) => one.id === id && !one.byDefault) ? id : '')
    return this.list()
  }

  /** The saved model and effort, as far as the agent still offers them. */
  async tuning(agent: string): Promise<Tuning> {
    const [models, tuned] = await Promise.all([this.modelsOf(agent), this.tuned()])
    const model = models.find((one) => one.id === tuned[agent]?.model)
    const effort = model?.efforts.find((one) => one.id === tuned[agent]?.effort)
    return { agent, models, model: model?.id, effort: effort?.id }
  }

  async tune(agent: string, modelId?: string, effortId?: string): Promise<Tuning> {
    const models = await this.modelsOf(agent)
    // Orca takes an effort only together with a model.
    const model = models.find((one) => one.id === modelId) ?? (effortId ? models.find((one) => one.byDefault) : undefined)
    const effort = model?.efforts.find((one) => one.id === effortId)
    const { [agent]: _, ...others } = await this.tuned()
    const name = [model?.name, effort?.name].filter(Boolean).join(' · ')
    await this.settings.set('tuned', model ? { ...others, [agent]: { model: model.id, ...(effort && { effort: effort.id }), name } } : others)
    return this.tuning(agent)
  }

  /** The flags of a launch. */
  async flags(agent: string): Promise<string[]> {
    if (!(await this.tuned())[agent]) return []
    const { model, effort } = await this.tuning(agent)
    return [...(model ? ['--model', model] : []), ...(effort ? ['--effort', effort] : [])]
  }

  /** What an agent of Autopilot can run on. Orca knows some of them by other names. */
  models(executor: string): Promise<Tuning['models']> {
    return this.modelsOf(ORCA_NAMES[executor] ?? executor)
  }

  private async tuned(): Promise<Tuned> {
    return ((await this.settings.get('tuned')) ?? {}) as Tuned
  }

  private async modelsOf(agent: string): Promise<Tuning['models']> {
    const known = this.known.get(agent)
    if (known && Date.now() - known.at < FRESH_MS) return known.models
    // Not every agent can list its models.
    const { models: found } = await orcaCli('agent', 'models', '--agent', agent).catch(() => ({ models: [] }))
    const models = (found ?? []).map((one: any) => ({
      id: one.id,
      name: one.label ?? one.id,
      byDefault: !!one.isDefault,
      efforts: (one.efforts ?? []).map((effort: any) => ({ id: effort.value, name: effort.label ?? effort.value }))
    }))
    if (models.length) this.known.set(agent, { at: Date.now(), models })
    return models
  }
}
