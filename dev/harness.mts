// Runs the plugin's real worker and panel without Orca. The page talks to the worker over HTTP, and
// a "terminal" opens nothing. Everything else, ap and its drivers included, is real.
import { execFileSync } from 'node:child_process'
import { createServer, type ServerResponse } from 'node:http'
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import * as modules from 'node:module'
import { join, resolve } from 'node:path'

// Orca runs the worker on Bun, so the harness runs on both.
const { Bun } = globalThis as any
const strip = (text: string): string =>
  Bun ? new Bun.Transpiler({ loader: 'ts', target: 'browser' }).transformSync(text) : modules.stripTypeScriptTypes(text)

const root = resolve(import.meta.dirname, '..')
const src = join(root, 'src')
const shop = realpathSync(join(process.env.DEMO_ROOT!, 'shop'))

// Orca refuses a reply with a field that is present but undefined.
function strict(value: unknown, path = 'reply'): void {
  if (value === undefined) throw new Error(`${path} is undefined`)
  if (value && typeof value === 'object') for (const [key, one] of Object.entries(value)) strict(one, `${path}.${key}`)
}

export interface Harness {
  url: string
  calls: { method: string; params: any }[]
  bar: any
  logs: string[]
  /** Ends the drivers this harness started, as a crash would. */
  kill(): void
  close(): Promise<void>
}

export async function start(env: Record<string, string> = {}): Promise<Harness> {
  Object.assign(process.env, env)
  const calls: Harness['calls'] = []
  const logs: string[] = []
  const pages = new Set<ServerResponse>()
  const handlers = new Map<string, (input: any, context: any) => any>()
  const self: any = { calls, logs, bar: undefined }

  const workspace = { id: 'shop', kind: 'worktree', name: 'shop', project: 'shop', projectId: 'p1', path: shop, branch: 'main', hostId: 'local' }
  // Every other shop in DEMO_MORE is one more project, named after its folder.
  const more = (process.env.DEMO_MORE ?? '').split(' ').filter(Boolean).map((name) => {
    const path = realpathSync(join(process.env.DEMO_ROOT!, name, 'shop'))
    return { ...workspace, id: name, name, project: name, projectId: `p-${name}`, path }
  })
  // With DEMO_BARE Orca stands in a project without Autopilot.
  let context = { workspaceId: process.env.DEMO_BARE ? 'site' : 'shop', branch: 'main', displayName: process.env.DEMO_BARE ? 'site' : 'shop', terminals: [] }
  const moved = new Set<(event: { context: typeof context }) => void>()
  // Orca lists the worktrees of a project. Its CLI deletes them.
  const inShop = (...args: string[]) => execFileSync('git', args, { cwd: shop, encoding: 'utf8' })
  // A local queue needs no repository.
  const results = () => !existsSync(join(shop, '.git')) ? [] : inShop('worktree', 'list', '--porcelain').split('\n\n').slice(1).filter(Boolean).map((text) => {
    const path = /^worktree (.+)$/m.exec(text)![1]!
    return { ...workspace, id: path, name: path.split('/').pop(), path, branch: /^branch refs\/heads\/(.+)$/m.exec(text)?.[1] ?? null }
  })
  // The stand-in CLI never starts an agent, it only writes down what it was asked.
  const installed = JSON.stringify({ ok: true, result: { agents: [
    { id: 'claude', name: 'Claude', default: true }, { id: 'codex', name: 'Codex', default: false }, { id: 'opencode', name: 'OpenCode', default: false }
  ] } })
  const levels = (...ids: string[]) => ids.map((value) => ({ value, label: value[0]!.toUpperCase() + value.slice(1) }))
  const models = JSON.stringify({ ok: true, result: { models: [
    { id: 'gpt-a', label: 'GPT A', isDefault: true, efforts: levels('low', 'medium', 'max') }, { id: 'gpt-b', label: 'GPT B', efforts: levels('low', 'medium') }
  ] } })
  // Beside the link to the project, never beside the project itself.
  process.env.ORCA_CLI_COMMAND = join(process.env.DEMO_ROOT!, 'orca')
  writeFileSync(process.env.ORCA_CLI_COMMAND, `#!/bin/sh\nset -e\necho "$*" >> '${process.env.DEMO_ROOT}/cli.log'\nif [ "$1 $2" = 'bot list' ]; then echo '{"ok":true,"result":{"bots":[{"id":"test","name":"Shop bot","linked":["Telegram @shop"]}]}}'; exit; fi\nif [ "$1 $2" = 'bot post' ]; then cat > '${process.env.DEMO_ROOT}/sent.txt'; echo '{"ok":true,"result":{"status":"queued","source":"telegram"}}'; exit; fi\nif [ "$1 $2" = 'agent installed' ]; then echo '${installed}'; exit; fi\nif [ "$1 $2" = 'agent models' ]; then [ "$4" = codex ] && echo '${models}' && exit; echo '{"ok":false,"error":{"code":"unsupported","message":"No models"}}'; exit 1; fi\nif [ "$1 $2" = 'agent launch' ]; then echo '{"ok":true,"result":{"outcome":{"kind":"terminal","handle":"term_1"}}}'; exit; fi\nif [ "$1" = terminal ]; then echo '{"ok":true,"result":{}}'; exit; fi\ncd '${shop}'\nbranch=$(git -C "$4" branch --show-current)\ngit worktree remove "$4"\ngit branch -q -d "$branch"\necho '{"ok":true,"result":{}}'\n`, { mode: 0o755 })

  // The clipboard of the person who runs this stays as it is.
  const bin = join(process.env.DEMO_ROOT!, 'bin')
  mkdirSync(bin, { recursive: true })
  for (const name of ['pbcopy', 'wl-copy']) writeFileSync(join(bin, name), `#!/bin/sh\ncat > '${process.env.DEMO_ROOT}/clipboard.txt'\n`, { mode: 0o755 })
  process.env.PATH = `${bin}:${process.env.PATH}`

  const answers: Record<string, (params: any) => any> = {
    'workspace.list': () => ({ workspaces: [workspace, ...more, ...results()], truncated: false }),
    'workspace.create': ({ name, baseBranch }) => {
      const path = join(shop, '..', name)
      inShop('worktree', 'add', '-q', '-b', name, path, baseBranch)
      return { workspaceId: path }
    },
    'workspace.open': ({ workspaceId }) => {
      const one = [workspace, ...more].find((each) => each.id === workspaceId)
      if (one) {
        context = { ...context, workspaceId, displayName: one.name }
        for (const listener of moved) listener({ context })
      }
      return { opened: true }
    },
    'commands.run': () => ({ ran: true }),
    'workspace.readContext': () => context,
    'terminal.list': () => ({ terminals: [], truncated: false }),
    'terminal.focus': () => ({ focused: true }),
    'terminal.create': () => ({ terminalId: `t${calls.length}` }),
    'statusBar.update': (params) => ((self.bar = params), { ok: true })
  }
  const call = async (method: string, params: any) => {
    calls.push({ method, params })
    if (!answers[method]) throw Object.assign(new Error(`Not in the harness: ${method}`), { code: 'unknown_method' })
    return answers[method](params)
  }
  const changed = new Set<(change: { key: string }) => void>()
  const saved: Record<string, unknown> = { command: process.env.AP ?? join(root, 'demo/ap') }
  const orca = {
    host: { call, has: () => true },
    commands: { register: () => ({ dispose() {} }) },
    events: { on: (_name: string, listener: (event: { context: typeof context }) => void) => (moved.add(listener), { dispose() {} }) },
    storage: { get: async () => null, set: async () => {} },
    settings: {
      get: async (key: string) => saved[key],
      set: async (key: string, value: unknown) => {
        saved[key] = value
        for (const listener of changed) listener({ key })
        for (const page of pages) page.write(`data: ${JSON.stringify({ event: '@settings', payload: { key } })}\n\n`)
      },
      onDidChange: (listener: (change: { key: string }) => void) => (changed.add(listener), { dispose: () => changed.delete(listener) })
    },
    panels: {
      handle: (name: string, handler: any) => (handlers.set(name, handler), { dispose() {} }),
      post: (event: string, payload: unknown) => {
        strict(payload)
        for (const page of pages) page.write(`data: ${JSON.stringify({ event, payload })}\n\n`)
      }
    },
    log: (line: string) => logs.push(line)
  }

  // Orca shows a panel only the pictures that are inside its code.
  const shim = `<meta http-equiv="Content-Security-Policy" content="img-src data:"><script>
    const listeners = {}
    new EventSource('/events').onmessage = ({ data }) => { const m = JSON.parse(data); (listeners[m.event] ?? []).forEach((f) => f(m.payload)) }
    const post = async (path, body) => (await fetch(path, { method: 'POST', body: JSON.stringify(body ?? null) })).json()
    navigator.clipboard.writeText = () => Promise.reject(new Error('Not in the harness'))
    window.orca = { files: { saveAs: async ({ suggestedName, data }) => (window.saved = { suggestedName, size: data.length }, { status: 'saved' }) }, settings: {
      get: async (key) => (await post('/settings', { key })).value,
      set: (key, value) => post('/settings', { key, value }),
      onDidChange: (f) => { (listeners['@settings'] ??= []).push(f) }
    }, locale: ${JSON.stringify(process.env.LOCALE ?? 'en')}, plugin: {
      on: (event, f) => { (listeners[event] ??= []).push(f) },
      request: async (name, input) => {
        const reply = await (await fetch('/request/' + name, { method: 'POST', body: JSON.stringify(input ?? null) })).json()
        if (reply.error) throw Object.assign(new Error(reply.error.message), reply.error)
        return reply.result
      } } }
    document.documentElement.className = new URLSearchParams(location.search).get('theme') ?? 'light'
  </script><style>
    /* Plain and muted text are the same, as in some themes of Orca. */
    :root.dark { --orca-background:#141414; --orca-foreground:#ededed; --orca-muted:#202020; --orca-muted-foreground:#ededed; --orca-border:#2f2f2f; --orca-input:#3a3a3a; --orca-accent:#262626; --orca-accent-foreground:#fff; --orca-destructive:#f87171 }
  </style>`

  const server = createServer(async (request, response) => {
    const path = new URL(request.url!, 'http://x').pathname
    if (path === '/events') {
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      pages.add(response)
      request.on('close', () => pages.delete(response))
      return
    }
    if (path === '/settings') {
      let body = ''
      for await (const part of request) body += part
      const { key, value } = JSON.parse(body)
      if (value !== undefined) await orca.settings.set(key, value)
      response.end(JSON.stringify({ value: await orca.settings.get(key) }))
      return
    }
    if (path.startsWith('/request/')) {
      let body = ''
      for await (const part of request) body += part
      const gone = new AbortController()
      response.on('close', () => gone.abort())
      const reply = await Promise.resolve()
        .then(() => {
          const handler = handlers.get(path.slice(9))
          if (!handler) throw Object.assign(new Error(path), { code: 'unknown_method' })
          return handler(JSON.parse(body), { panel: { id: 'autopilot' }, signal: gone.signal })
        })
        .then((result) => (strict(result), { result }))
        .then((reply) => reply, (error) => ({ error: { code: error.code, message: error.message } }))
      response.end(JSON.stringify(reply))
      return
    }
    const name = path === '/' ? 'panel.html' : path.slice(1)
    try {
      const text = readFileSync(join(src, name), 'utf8')
      if (name.endsWith('.ts')) {
        response.writeHead(200, { 'content-type': 'text/javascript' })
        response.end(strip(text))
      } else {
        response.writeHead(200, { 'content-type': name.endsWith('.css') ? 'text/css' : 'text/html' })
        response.end(name === 'panel.html' ? text.replace('</title>', `</title>${shim}`) : text)
      }
    } catch {
      response.writeHead(404).end()
    }
  })
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready))

  const worker = await import(join(src, 'worker.ts'))
  worker.default(orca)

  self.url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`
  // A driver leads a session of its own and outlives the worker. What it runs has other names.
  self.kill = () => {
    for (const line of execFileSync('ps', ['-axo', 'pid=,pgid=,command=']).toString().split('\n')) {
      const [, pid, group, command] = /^\s*(\d+)\s+(\d+) (.*)$/.exec(line) ?? []
      if (pid && pid === group && command!.startsWith(realpathSync(process.env.DEMO_ROOT!)) && !/ internal-(exec|guard) /.test(command!)) process.kill(Number(pid), 'SIGKILL')
    }
  }
  self.close = async () => {
    worker.deactivate()
    for (const page of pages) page.end()
    server.closeAllConnections()
    server.close()
    self.kill()
  }
  return self
}
