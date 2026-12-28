// Draws the view the worker sends. Autopilot decides what is possible; the panel only offers it.
import type { Item, Mark, Row, Run, StepRow, View } from './protocol.ts'
import { logo } from './logo.ts'
import { clock, speak } from './text.ts'

type Mode = { name: 'run' } | { name: 'runs' } | { name: 'add'; items?: Item[]; picked: Set<string>; added?: string[] }

const words = speak(orca.locale)

let view: View | undefined
let mode: Mode = { name: 'run' }
let confirming = false
let pending = ''
let note = ''
const drafts = new Map<string, string>()

const $ = (id: string) => document.getElementById(id)!
const esc = (text: unknown) =>
  String(text).replace(/[&<>"']/g, (sign) => `&#${sign.charCodeAt(0)};`)

const glyphs = {
  pause: '<rect x="3" y="2" width="3" height="10" rx="1"/><rect x="8" y="2" width="3" height="10" rx="1"/>',
  resume: '<path d="M4 2.2v9.6L11.5 7z"/>',
  runs: '<g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><circle cx="7" cy="7" r="5.3"/><path d="M7 4v3.2l2.1 1.3"/></g>',
  back: '<path d="M8.8 3 4.8 7l4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>'
}
const icon = (act: string, glyph: keyof typeof glyphs, label: string) =>
  `<button type="button" class="icon" data-act="${act}" aria-label="${label}" title="${label}"${pending ? ' disabled' : ''}><svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true">${glyphs[glyph]}</svg></button>`
const shapes: Record<Mark, string> = {
  done: '<path d="m2.5 7.5 3 3 6-7" stroke="var(--good)"/>',
  run: '<circle cx="7" cy="7" r="5" stroke="var(--line)"/><path class="turn" d="M7 2a5 5 0 0 1 5 5" stroke="var(--signal)"/>',
  ask: '<circle cx="7" cy="7" r="6.5" fill="var(--fill)"/><path d="M5.3 5.4a1.8 1.8 0 1 1 2.5 1.7c-.5.2-.8.5-.8 1.1M7 10.2v.1" stroke="#fff" stroke-width="1.4" stroke-linecap="round"/>',
  fail: '<path d="m3 3 8 8M11 3l-8 8" stroke="var(--orca-destructive, #dc2626)"/>',
  wait: '<circle cx="7" cy="7" r="5" stroke="var(--quiet)" stroke-width="1.4" stroke-dasharray="2.2 2"/>',
  cancel: '<path d="M3 7h8" stroke="var(--quiet)"/>'
}
const mark = (kind: Mark) =>
  `<svg class="mark" viewBox="0 0 14 14" fill="none" stroke-width="1.8" role="img" aria-label="${words.marks[kind]}">${shapes[kind]}</svg>`
const button = (act: string, label: string, main = false, off = false) =>
  `<button type="button" class="button${main ? ' main' : ''}" data-act="${act}"${off || pending ? ' disabled' : ''}>${esc(label)}</button>`
const blank = ([title, text]: string[], actions = '') =>
  `<div class="blank"><h2>${esc(title)}</h2><p>${esc(text)}</p>${actions && `<div class="actions">${actions}</div>`}</div>`

const changes = ({ files, added, removed }: { files: number; added: number; removed: number }) =>
  `${words.files(files)} <span class="plus">+${added}</span> −${removed}`

// ---- parts of the screen

function head(): string {
  if (!view || (view.kind === 'none' && !view.runs)) return ''
  if (mode.name === 'runs') {
    return `<div class="title">${icon('runs-close', 'back', words.back)}<h1>${words.runs}</h1><span class="branch">${esc(view.project)}</span></div>`
  }

  const run = view.run
  const control = run?.phase === 'running' ? 'pause' : run?.phase === 'paused' ? 'resume' : undefined
  const at = run?.finishedAt ?? run?.since
  const label = view.picked && at ? words.runOf(words.when(at, orca.locale)) : view.branch
  const back = view.picked
    ? `<div class="back"><button type="button" data-act="runs">${words.toRuns}</button><button type="button" data-act="current">${words.toCurrent}</button></div>`
    : ''
  const title = `${back}<div class="title">${logo}<h1>${esc(view.project)}</h1><span class="branch">${esc(label)}</span>${
    view.runs && mode.name === 'run' && !view.picked ? icon('runs', 'runs', words.runs) : ''}${control ? icon(control, control, words[control]) : ''}</div>`
  if (!run || mode.name === 'add') return title

  const parts = run.direct
    ? run.open?.steps.map((step) => step.mark) ?? Array.from({ length: run.total }, (_, i) => (i < run.ready ? 'done' : 'wait'))
    : run.tasks.map((task) => task.mark)
  const ready = run.phase === 'done' ? (run.direct ? words.finished : words.allDone)
    : (run.direct ? words.steps : words.done)(run.ready, run.total)
  const ticking = run.phase === 'running' && run.since
  const spent = ticking ? words.span(Date.now() - run.since!) : run.durationMs ? words.span(run.durationMs) : ''
  return `${title}
    <div class="segments${parts.length > 24 ? ' many' : ''}" aria-hidden="true">${parts.map((part) => `<i class="${part}"></i>`).join('')}</div>
    <div class="totals"><span>${ready}</span><span${ticking ? ` data-total="${run.since}"` : ''}>${words.phase[run.phase] || spent}</span></div>`
}

// A question in another open run must not go unnoticed behind the one on screen.
const alerts = () => (view?.asks ?? []).map((one) =>
  `<button type="button" class="task alert" data-run="${esc(one.id)}">${mark('ask')}<span class="name">${esc(one.title || words.queue)}</span><span class="state hot">${words.asks}</span></button>`).join('')

function card(): string {
  return mode.name === 'run' ? alerts() + about(view?.run) : ''
}

function about(run: Run | undefined): string {
  if (!run) return ''
  if (run.question) {
    const ask = run.question
    const more = run.moreQuestions ? `<p class="quiet">${words.more(run.moreQuestions)}</p>` : ''
    if (ask.kind === 'approval') {
      return `<section class="card ask"><h2>${esc(ask.task)} · ${words.approval}</h2><p class="text">${esc(ask.text)}</p>
        ${ask.candidate ? `<p class="quiet">${words.version} ${esc(ask.candidate.version)} · ${changes(ask.candidate)}</p>` : ''}
        <details><summary>${words.details}</summary><pre>${esc(ask.details ?? '')}</pre></details>
        <div class="actions">${button('approve', words.approve, true)}${button('reject', words.reject)}${button('discuss', words.discuss)}</div>${more}</section>`
    }
    return `<section class="card ask"><h2>${esc(ask.task)} · ${words.question}</h2><p class="text">${esc(ask.text)}</p>
      <textarea data-draft="${esc(ask.id)}" aria-label="${words.yourAnswer}" placeholder="${words.yourAnswer}"></textarea>
      <div class="actions">${button('answer', run.live ? words.answer : words.answerAndGo, true)}${button('discuss', words.discuss)}</div>${more}</section>`
  }
  if (run.failure && run.phase !== 'done' && run.phase !== 'cancelled') {
    return `<section class="card fail"><h2>${esc(words.stepFailed(run.failure.step))}</h2><p class="text">${esc(run.failure.task)}</p>
      <div class="actions">${button('discuss', words.explain, true)}</div></section>`
  }
  if (run.phase === 'queued') return `<div class="go">${button('start', words.start, true)}</div>`
  if (run.phase === 'stopped') return `<div class="go">${button('resume', words.resume, true)}</div>`
  if (run.result) {
    const { branch, complete, merged, folder, obstacle } = run.result
    const tidy = folder === 'clean' ? `<div class="actions">${button('tidy', words.tidy)}</div>`
      : folder === 'changed' ? `<p class="quiet">${words.errors.changed}</p>` : ''
    const actions = confirming
      ? `<p class="quiet">${esc(words.confirmMerge(branch))}</p><div class="actions">${button('merge-now', words.yesMerge, true)}${button('merge-no', words.cancel)}</div>`
      : merged ? tidy : `<div class="actions">${button('review', words.review, true)}${obstacle ? '' : button('merge', words.merge(branch))}</div>${
        obstacle === 'branch' || obstacle === 'diverged'
          ? `<p class="quiet">${esc(obstacle === 'branch' ? words.otherBranch(branch) : words.errors.diverged)}</p>` : ''}`
    return `<section class="card"><h2>${esc(merged ? words.merged(branch) : complete ? words.checked : words.partial)}</h2>
      <p>${changes(run.result)}</p>${actions}</section>`
  }
  return ''
}

function stepRows(rows: StepRow[]): string {
  const lanes = Math.max(...rows.map((row) => row.lane)) + 1
  return `<div class="steps" style="--rail:${lanes * 14 + 12}px"><svg width="${lanes * 14 + 10}" fill="none" stroke="var(--line)" stroke-width="1.5" aria-hidden="true"></svg>${rows.map((row) => `
    <div class="step ${row.mark}" data-step><span class="label">${esc(row.name || words.commit)}</span><span class="who">${esc(row.who)}</span><span class="time"${
      row.mark === 'run' && row.since ? ` data-since="${row.since}">${clock(Date.now() - row.since)}`
        : `>${row.mark === 'done' ? (row.returns ? words.returns(row.returns) : '✓') : row.mark === 'ask' ? words.question : row.mark === 'fail' ? words.failed : ''}`
    }</span></div>${row.said && row.mark === 'run' ? `<p class="said">${esc(row.said)}</p>` : ''}`).join('')}</div>`
}

function taskRows(run: Run): string {
  return run.tasks.map((task) => {
    const open = run.open?.task === task.id
    const hot = task.mark === 'ask' || task.mark === 'fail'
    const state = task.mark === 'ask' ? words.asks : task.mark === 'fail' ? words.failed : task.after.length ? words.after(task.after) : ''
    return `<button type="button" class="task" data-task="${esc(task.id)}" aria-expanded="${open}">${mark(task.mark)}${task.key && `<span class="key">${esc(task.key)}</span>`}<span class="name">${esc(task.name)}</span><span class="state${hot ? ' hot' : ''}">${esc(state)}</span></button>${
      open && run.open!.steps.length ? stepRows(run.open!.steps) : ''}`
  }).join('')
}

function runRows(rows: Row[]): string {
  const line = (row: Row) => {
    const hot = row.mark === 'ask' || row.merged === false
    const state = row.open
      ? row.mark === 'ask' ? words.asks : row.phase === 'running' ? words.bar.of(row.ready!, row.total!) : row.phase ? words.phase[row.phase] : ''
      : row.phase === 'cancelled' ? words.phase.cancelled : row.merged === undefined ? '' : row.merged ? words.inMain : words.notInMain
    return `<button type="button" class="task" data-run="${esc(row.id)}"${row.id === view!.run?.id ? ' aria-current="true"' : ''}>${mark(row.mark)}<span class="name">${esc(row.title || words.queue)}${
      row.branch ? `<small>${esc(row.branch)}</small>` : ''}</span><span class="state${hot ? ' hot' : ''}">${state}</span>${
      row.open ? '' : `<span class="at">${row.at ? words.when(row.at, orca.locale) : ''}</span>`}</button>`
  }
  const group = (label: string, some: Row[]) => (some.length ? `<p class="group">${label}</p>${some.map(line).join('')}` : '')
  return group(words.now, rows.filter((row) => row.open)) + group(words.earlier, rows.filter((row) => !row.open))
}

function picker(state: Extract<Mode, { name: 'add' }>): string {
  if (!state.items) return blank([words.loading, ''])
  if (state.added) {
    return `<p class="group">${words.willAdd}</p>${state.added.map((name) => `<div class="pick"><span class="name">${esc(name)}</span></div>`).join('')}
      ${view?.run?.live ? `<p class="group">${words.willStart}</p>` : ''}`
  }
  if (!state.items.length) return blank([words.nothing, ''])
  return `<p class="group">${words.choose}</p>${state.items.map((item) => `<label class="pick"><input type="checkbox" data-pick="${esc(item.key)}"${
    state.picked.has(item.key) ? ' checked' : ''}${item.problem ? ' disabled' : ''}><span class="key">${esc(item.key)}</span><span class="name">${esc(item.title)}${
    item.problem || item.references.length ? `<small>${esc(item.problem ?? words.after(item.references))}</small>` : ''}</span></label>`).join('')}`
}

function list(): string {
  if (!view) return blank([words.loading, ''])
  const others = view.others.length
    ? `<p class="group">${words.waiting}</p>${view.others.map((one) => `<button type="button" class="task" data-project="${esc(one.id)}">${mark('ask')}<span class="name">${esc(one.name)}</span></button>`).join('')}`
    : ''
  if (mode.name === 'add') return picker(mode)
  if (mode.name === 'runs') return view.rows ? runRows(view.rows) : blank([words.loading, ''])
  if (view.kind === 'problem') {
    const { code, message } = view.problem!
    const known = { missing: words.missing, outdated: words.outdated, tooNew: words.tooNew }[code]
    return blank(known ?? [words.broken, message]) + others
  }
  if (view.kind === 'none') return blank(words.noProject) + others
  if (view.kind === 'reading') return blank([words.loading, '']) + others
  if (!view.run) return blank(words.empty, button('add', words.add, true)) + others
  return taskRows(view.run) + others
}

function foot(): string {
  if (mode.name === 'add') {
    return mode.added
      ? button('add-now', words.confirmAdd, true) + button('add-again', words.cancel)
      : button('add-next', words.next, true, !mode.picked.size) + button('back', words.back)
  }
  if (!view?.run || mode.name === 'runs') return ''
  return button('screen', words.screen) + (!view.picked ? button('add', words.add) : /^(done|cancelled)$/.test(view.run.phase) ? button('discuss', words.discuss) : '')
}

// ---- drawing

const drawn = new Map<string, string>()

// Rewrites a part only when it changed, and gives the focus and the draft back.
function patch(id: string, html: string): void {
  if (drawn.get(id) === html) return
  drawn.set(id, html)
  const root = $(id)
  const active = root.contains(document.activeElement) ? (document.activeElement as HTMLElement) : undefined
  const key = active && Object.entries(active.dataset)[0]
  const caret = active instanceof HTMLTextAreaElement ? [active.selectionStart, active.selectionEnd] : undefined

  root.innerHTML = html
  for (const area of root.querySelectorAll<HTMLTextAreaElement>('[data-draft]')) {
    area.value = drafts.get(area.dataset.draft!) ?? ''
  }
  if (!key) return
  const next = root.querySelector<HTMLElement>(`[data-${key[0]}="${CSS.escape(key[1]!)}"]`)
  next?.focus()
  if (caret && next instanceof HTMLTextAreaElement) next.setSelectionRange(caret[0]!, caret[1]!)
}

// The rows may wrap, so the rail takes their real positions.
function rail(): void {
  const rows = view?.run?.open?.steps
  const box = document.querySelector('.steps')
  if (!rows || !box) return
  const y = [...box.querySelectorAll<HTMLElement>('[data-step]')].map((row) => row.offsetTop + 14)
  const x = rows.map((row) => 12 + row.lane * 14)
  const colour = { done: 'var(--good)', run: 'var(--signal)', ask: 'var(--signal)', fail: 'var(--orca-destructive, #dc2626)', wait: 'var(--quiet)', cancel: 'var(--quiet)' }
  const links = rows.flatMap((row, to) => row.from.map((from) => {
    if (x[from] === x[to]) return `M${x[from]} ${y[from]}V${y[to]}`
    const side = Math.max(x[from]!, x[to]!)
    const turn = side === x[to] ? y[from]! + 26 : y[to]! - 26
    return side === x[to]
      ? `M${x[from]} ${y[from]}C${x[from]} ${turn - 10} ${side} ${turn - 12} ${side} ${turn}V${y[to]}`
      : `M${side} ${y[from]}V${turn}C${side} ${turn + 12} ${x[to]} ${turn + 10} ${x[to]} ${y[to]}`
  }))
  const svg = box.querySelector('svg')!
  svg.setAttribute('height', String((box as HTMLElement).offsetHeight))
  svg.innerHTML = `<path d="${links.join('')}"/>${rows.map((row, i) =>
    `<circle cx="${x[i]}" cy="${y[i]}" r="4" fill="${row.mark === 'wait' ? 'var(--surface)' : colour[row.mark]}" stroke="${colour[row.mark]}"${row.mark === 'run' ? ' class="beat"' : ''}/>`).join('')}`
}

function draw(): void {
  patch('head', head())
  patch('card', card())
  patch('list', list())
  patch('foot', foot())
  $('note').textContent = note
  rail()
}

function tick(): void {
  for (const cell of document.querySelectorAll<HTMLElement>('[data-since]')) cell.textContent = clock(Date.now() - Number(cell.dataset.since))
  for (const cell of document.querySelectorAll<HTMLElement>('[data-total]')) cell.textContent = words.span(Date.now() - Number(cell.dataset.total))
}

// ---- actions

function show(next: View): void {
  if (next.run?.id !== view?.run?.id) confirming = false
  // The list of tasks to add belongs to the project it was read from.
  if (next.id !== view?.id) mode = { name: 'run' }
  view = next
  draw()
}

function explain(error: { code: string; message: string }): string {
  if (/fast-forward/.test(error.message)) return words.errors.diverged!
  return words.errors[error.code] ?? `${words.wentWrong}. ${error.message}`
}

async function ask<T>(name: string, work: () => Promise<T | { ok: false; code: string; message: string }>): Promise<T | undefined> {
  pending = name
  note = ''
  draw()
  try {
    const reply = await work()
    if (reply && typeof reply === 'object' && 'ok' in reply && reply.ok === false) note = explain(reply)
    else return reply as T
  } catch (error) {
    note = `${words.wentWrong}. ${error instanceof Error ? error.message : String(error)}`
  } finally {
    pending = ''
    draw()
  }
}

const request = orca.plugin.request
const slow = { timeoutMs: 60_000 }
const shown = () => ({ project: view!.id!, ...(view!.run && { run: view!.run.id }) })

async function press(name: string): Promise<void> {
  const question = view?.run?.question
  switch (name) {
    case 'answer': {
      const text = drafts.get(question!.id)?.trim()
      if (!text) return document.querySelector<HTMLElement>('[data-draft]')?.focus()
      if (await ask(name, () => request('run.answer', { ...shown(), question: question!.id, text }))) drafts.delete(question!.id)
      return
    }
    case 'approve':
    case 'reject':
      return void (await ask(name, () => request('run.decide', { ...shown(), question: question!.id, approve: name === 'approve' })))
    case 'pause': return void (await ask(name, () => request('run.pause', shown())))
    case 'resume': return void (await ask(name, () => request('run.continue', shown())))
    case 'start': return void (await ask(name, () => request('run.start', shown())))
    case 'screen': return void (await ask(name, () => request('run.screen', shown())))
    case 'discuss': return void (await ask(name, () => request('run.discuss', shown())))
    case 'review': return void (await ask(name, () => request('result.review', shown(), slow)))
    case 'tidy': return void (await ask(name, () => request('result.tidy', shown(), slow)))
    case 'merge':
    case 'merge-no':
      confirming = name === 'merge'
      return draw()
    case 'merge-now':
      await ask(name, () => request('result.merge', shown()))
      confirming = false
      return draw()
    case 'runs':
    case 'runs-close': {
      const open = name === 'runs'
      mode = { name: open ? 'runs' : 'run' }
      draw()
      return void (await request('runs.list', { ...shown(), open }))
    }
    case 'current': return pick(null)
    case 'add': {
      const state: Mode = { name: 'add', picked: new Set() }
      mode = state
      const reply = await ask(name, () => request('queue.items', shown(), slow))
      if (reply && 'items' in reply) state.items = reply.items
      else mode = { name: 'run' }
      return draw()
    }
    case 'add-next': {
      if (mode.name !== 'add') return
      const state = mode
      const keys = state.items!.filter((item) => state.picked.has(item.key)).map((item) => item.key)
      const reply = await ask(name, () => request('queue.preview', { ...shown(), keys }, slow))
      if (reply && 'added' in reply) state.added = reply.added
      return draw()
    }
    case 'add-now': {
      if (mode.name !== 'add') return
      const { picked, items } = mode
      const keys = items!.filter((item) => picked.has(item.key)).map((item) => item.key)
      if (await ask(name, () => request('queue.add', { ...shown(), keys }, slow))) mode = { name: 'run' }
      return draw()
    }
    case 'add-again':
      if (mode.name === 'add') mode.added = undefined
      return draw()
    case 'back':
      mode = { name: 'run' }
      return draw()
  }
}

async function pick(run: string | null): Promise<void> {
  await ask('pick', () => request('runs.pick', { project: view!.id!, run }))
  mode = { name: 'run' }
  draw()
}

document.addEventListener('click', (event) => {
  const target = (event.target as Element).closest<HTMLElement>('button')
  if (!target) return
  const { act, task, project, run } = target.dataset
  if (act) void press(act)
  if (task) void request('task.open', { ...shown(), id: view?.run?.open?.task === task ? null : task })
  if (run) void pick(run)
  if (project) void request('project.open', { id: project })
})
document.addEventListener('input', (event) => {
  const target = event.target
  if (target instanceof HTMLTextAreaElement && target.dataset.draft) drafts.set(target.dataset.draft, target.value)
  if (target instanceof HTMLInputElement && target.dataset.pick && mode.name === 'add') {
    if (target.checked) mode.picked.add(target.dataset.pick)
    else mode.picked.delete(target.dataset.pick)
    patch('foot', foot())
  }
})
document.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && (event.target as HTMLElement).dataset.draft) void press('answer')
})

// The worker follows details only while this request is pending.
async function hold(): Promise<void> {
  for (;;) {
    try {
      await request('panel.hold', undefined, { timeoutMs: 120_000 })
    } catch {
      await new Promise((next) => setTimeout(next, 1_000))
    }
  }
}

orca.plugin.on('view', show)
new ResizeObserver(rail).observe($('list'))
setInterval(tick, 1_000)
draw()
void hold()
document.documentElement.lang = orca.locale
void request('view.get', { locale: orca.locale }).then(show, (error) => {
  note = `${words.wentWrong}. ${error.message}`
  draw()
})
