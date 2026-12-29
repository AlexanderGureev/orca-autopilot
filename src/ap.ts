// The only place that starts Autopilot. Every fact in the panel comes from its JSON.
import { spawn } from 'node:child_process'
import { closeSync, existsSync, fstatSync, mkdtempSync, openSync, readSync, rmSync } from 'node:fs'
import { homedir, tmpdir, userInfo } from 'node:os'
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

export const quoted = (text: string) => (/^[\w./:@-]+$/.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`)
/** A command the way a shell takes it. */
export const shell = (command: string, args: string[]) => [resolve(command), ...args].map(quoted).join(' ')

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
    const out: Buffer[] = []
    const err: Buffer[] = []
    // Orca runs the worker on Bun, and there a warning in Russian may leave stderr open for ever. Then
    // 'close' never comes, so the reply is whole once the program has ended and stdout has too.
    let left = 2
    const ended = () => {
      if (--left) return
      try {
        done(unwrap(Buffer.concat(out).toString()))
      } catch (error) {
        fail(error instanceof ApError ? error : new ApError('reply', Buffer.concat(err).toString().trim() || String(error)))
      }
    }
    child.stdout.on('data', (part) => out.push(part)).on('end', ended)
    child.stderr.on('data', (part) => err.push(part))
    child.on('exit', ended)
    child.on('error', (error: NodeJS.ErrnoException) =>
      fail(new ApError(error.code === 'ENOENT' ? 'missing' : 'start', error.message))
    )
    // A command that rejects its arguments may close stdin before the text arrives.
    child.stdin.on('error', () => {})
    child.stdin.end(input)
  })
}

// What Orca sets for the worker itself. Programs on Bun or Node would take it as meant for them.
const OWN = /^(BUN_|NODE_CHANNEL_|ORCA_PLUGIN_)/

/**
 * Starts a driver, which works for hours. It has a session of its own, so it outlives this worker and
 * Orca. The shell of the person starts it: agents need the proxy, the certificates and the variables
 * from its profile, and Orca gives a plugin none of them. Settles when the driver ends and throws its
 * refusal.
 */
export async function drive(command: string, cwd: string, args: string[]): Promise<void> {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !OWN.test(name)))
  const own = userInfo().shell ?? ''
  const program = /\/(zsh|bash|fish)$/.test(own) ? own : '/bin/sh'
  // Files and not pipes: nobody reads a pipe after a reload of the plugin. Without names they leave
  // nothing behind.
  const folder = mkdtempSync(join(tmpdir(), 'orca-autopilot-'))
  const files = ['out', 'err'].map((name) => openSync(join(folder, name), 'w+'))
  rmSync(folder, { recursive: true })
  const [out, err] = files.map((file) => () => {
    const text = Buffer.alloc(fstatSync(file).size)
    readSync(file, text, 0, text.length, 0)
    return text.toString().trim()
  }) as [() => string, () => string]
  try {
    const child = spawn(program, ['-ilc', `exec ${shell(command, json(args))}`], {
      cwd, detached: true, stdio: ['ignore', ...files], env: { LANG: 'en_US.UTF-8', ...env, SHELL: program, TERM: 'dumb' }
    })
    await new Promise<void>((done, fail) => {
      child.on('exit', () => done())
      child.on('error', (error) => fail(new ApError('start', error.message)))
    })
    // The profile may print something of its own first.
    const reply = out().split('\n').at(-1)!
    try {
      unwrap(reply)
    } catch (error) {
      throw error instanceof ApError ? error : new ApError('start', err().slice(-600) || 'The driver ended without a word')
    }
  } finally {
    files.forEach((file) => closeSync(file))
  }
}

const READERS = 4

/** Asks about many things at once, but starts only a few commands at a time. */
export async function each<T, R>(items: T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const found: R[] = []
  const queue = items.entries()
  const reader = async () => {
    for (const [index, item] of queue) found[index] = await work(item)
  }
  await Promise.all(Array.from({ length: READERS }, reader))
  return found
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
  // The streams of Bun may lose their end when they decode the text themselves.
  const text = new TextDecoder()
  let rest = ''
  let stopped = false
  let ended = false

  const end = () => {
    if (!ended && !stopped) onEnd()
    ended = true
  }
  child.stdout.on('data', (part: Buffer) => {
    const lines = (rest + text.decode(part, { stream: true })).split('\n')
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
