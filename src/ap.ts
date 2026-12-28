// The only place that starts Autopilot. Every fact in the panel comes from its JSON.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export class ApError extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

export interface Stream {
  stop(): void
}

/**
 * The configured command, or the managed installation when Orca has no shell PATH. Every start looks
 * it up again: Autopilot may be installed after the plugin.
 */
export function resolve(command: string): string {
  const home = homedir()
  if (command) return command.startsWith('~/') ? join(home, command.slice(2)) : command

  const installed = join(home, '.local/bin/autopilot')
  return existsSync(installed) ? installed : 'autopilot'
}

// Before the other arguments: everything after -- is a task key.
const json = ([name, ...rest]: string[]) => [name!, '--json', ...rest]

// The version of the JSON envelope that this plugin reads.
const VERSION = 2

function unwrap(text: string): any {
  const reply = JSON.parse(text)
  if (reply.version !== VERSION) {
    throw new ApError(reply.version > VERSION ? 'tooNew' : 'outdated', `JSON version ${reply.version}`)
  }
  if (reply.error) throw new ApError(reply.error.code, reply.error.message)
  return reply.data
}

export function call(command: string, cwd: string, args: string[], input = ''): Promise<any> {
  return new Promise((done, fail) => {
    const child = spawn(resolve(command), json(args), { cwd, stdio: ['pipe', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    child.stdout.setEncoding('utf8').on('data', (part) => (out += part))
    child.stderr.setEncoding('utf8').on('data', (part) => (err += part))
    child.on('error', (error: NodeJS.ErrnoException) =>
      fail(new ApError(error.code === 'ENOENT' ? 'missing' : 'start', error.message))
    )
    child.on('close', () => {
      try {
        done(unwrap(out))
      } catch (error) {
        fail(error instanceof ApError ? error : new ApError('reply', err.trim() || String(error)))
      }
    })
    // A command that rejects its arguments may close stdin before the text arrives.
    child.stdin.on('error', () => {})
    child.stdin.end(input)
  })
}

/** Follows a command that prints one JSON document per line. */
export function follow(
  command: string,
  cwd: string,
  args: string[],
  onData: (data: any) => void,
  onEnd: () => void
): Stream {
  const child = spawn(resolve(command), json(args), { cwd, stdio: ['ignore', 'pipe', 'ignore'] })
  let rest = ''
  let stopped = false
  let ended = false

  const end = () => {
    if (!ended && !stopped) onEnd()
    ended = true
  }
  child.stdout.setEncoding('utf8').on('data', (part: string) => {
    const lines = (rest + part).split('\n')
    rest = lines.pop() ?? ''
    for (const line of lines) {
      if (!line.trim() || stopped) continue
      try {
        onData(unwrap(line))
      } catch {
        // The next status read reports the error with its reason.
      }
    }
  })
  child.on('error', end)
  child.on('close', end)

  return {
    stop() {
      stopped = true
      child.kill('SIGTERM')
    }
  }
}
