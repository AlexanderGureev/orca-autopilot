// Orca's own command line. It lists the installed agents and starts them the way a new tab does, and
// it deletes workspaces: the plugin API has none of that.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { ApError } from './ap.ts'
import type { Agents } from './protocol.ts'

export const exec = promisify(execFile)

export async function orcaCli(...args: string[]): Promise<any> {
  const program = process.env.ORCA_CLI_COMMAND ?? 'orca'
  const reply = await exec(program, [...args, '--json']).catch((error) => {
    // A refusal comes as JSON too, with exit code 1.
    if (error.stdout) return error
    throw new ApError('orca', error.message)
  })
  const { ok, result, error } = JSON.parse(reply.stdout)
  if (ok === false) throw new ApError(error?.code ?? 'orca', error?.message ?? 'Orca refused')
  return result
}

/** The agents Orca can start here. The saved choice counts while that agent is still among them. */
export async function agents(saved: unknown): Promise<Agents> {
  const { agents: found } = await orcaCli('agent', 'installed')
  const list: Agents['list'] = found.map((one: any) => ({ id: one.id, name: one.name, byDefault: !!one.default }))
  const chosen = list.find((one) => one.id === saved) ?? list.find((one) => one.byDefault) ?? list[0]
  return { list, chosen: chosen?.id }
}
