// Draws the view the worker sends. Autopilot decides what is possible; the panel only offers it.
import type { Agents, Entry, Item, Mark, Question, Row, Run, Session, StepRow, Tuning, View } from './protocol.ts'
import { esc, folded } from './markdown.ts'
import { logo } from './logo.ts'
import { clock, language, speak } from './text.ts'

type Mode = { name: 'run' | 'runs' | 'ask' | 'session' | 'settings' } | { name: 'add'; items?: Item[]; picked: Set<string>; added?: string[] }

let locale = orca.locale
let words = speak(locale)
/** auto, en or ru. */
let saved = 'auto'

let view: View | undefined
let mode: Mode = { name: 'run' }
let agents: Agents = { list: [] }
let tuning: Tuning | undefined
let choosing = false
let confirming = false
let pending = ''
let note = ''
const drafts = new Map<string, string>()

const $ = (id: string) => document.getElementById(id)!

const glyphs = {
  pause: '<rect x="3" y="2" width="3" height="10" rx="1"/><rect x="8" y="2" width="3" height="10" rx="1"/>',
  resume: '<path d="M4 2.2v9.6L11.5 7z"/>',
  runs: '<g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><circle cx="7" cy="7" r="5.3"/><path d="M7 4v3.2l2.1 1.3"/></g>',
  next: '<path d="m5.2 3 4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
  settings: '<g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M2 4.2h5.4M11 4.2h1M2 9.8h1M6.6 9.8H12"/><circle cx="9.2" cy="4.2" r="1.8"/><circle cx="4.8" cy="9.8" r="1.8"/></g>',
  back: '<path d="M8.8 3 4.8 7l4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>'
}
const icon = (act: string, glyph: keyof typeof glyphs, label: string, off = false) =>
  `<button type="button" class="icon" data-act="${act}" aria-label="${label}" title="${label}"${off || pending ? ' disabled' : ''}><svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true">${glyphs[glyph]}</svg></button>`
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

const agentRows = () => agents.list.map((one) =>
  `<button type="button" data-agent="${esc(one.id)}" aria-pressed="${one.id === agents.chosen}"><span>${esc(one.name)}</span>${one.tuned || one.byDefault ? `<small>${esc(one.tuned ?? words.byDefault)}</small>` : ''}</button>`).join('')

// The effort depends on the model. Without one the levels are those of the model the agent starts with.
function tuningRows(): string {
  if (!tuning) return `<p class="group">${words.readingModels}</p>`
  if (!tuning.models.length) return `<p class="group">${words.noModels}</p>`
  const model = tuning.models.find((one) => one.id === tuning!.model) ?? tuning.models.find((one) => one.byDefault)
  const select = (name: 'model' | 'effort', label: string, chosen: string | undefined, options: { id: string; name: string }[]) =>
    `<label class="tune"><span>${label}</span><select data-tune="${name}"${pending ? ' disabled' : ''}>${
      [{ id: '', name: words.asInAgent }, ...options].map((one) =>
        `<option value="${esc(one.id)}"${one.id === (chosen ?? '') ? ' selected' : ''}>${esc(one.name)}</option>`).join('')}</select></label>`
  return select('model', words.model, tuning.model, tuning.models)
    + (model?.efforts.length ? select('effort', words.effort, tuning.effort, model.efforts) : '')
}

function settings(): string {
  const languages = [['auto', words.asInOrca], ['en', 'English'], ['ru', 'Русский']]
  return `<p class="group">${words.language}</p><div class="agents">${languages.map(([id, name]) =>
      `<button type="button" data-language="${id}" aria-pressed="${id === saved}"><span>${name}</span></button>`).join('')}</div>
    ${agents.list.length ? `<p class="group">${words.agent}</p><div class="agents">${agentRows()}</div>${tuningRows()}<p class="group">${words.agentNote}</p>` : ''}`
}

// One button starts the chosen agent, the other opens the choice right under it.
function agentButton(label: string, main = false): string {
  const chosen = agents.list.find((one) => one.id === agents.chosen)
  const list = choosing ? `<div class="agents" role="group" aria-label="${words.chooseAgent}">${agentRows()}</div>` : ''
  const arrow = agents.list.length > 1
    ? `<button type="button" class="button${main ? ' main' : ''}" data-act="agents" aria-label="${words.chooseAgent}" title="${words.chooseAgent}" aria-expanded="${choosing}"${pending ? ' disabled' : ''}><svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="m2 3.5 3 3 3-3"/></svg></button>` : ''
  return `<span class="split">${button('discuss', chosen ? `${label}: ${chosen.name}` : label, main)}${arrow}</span>${list}`
}

// ---- parts of the screen

function head(): string {
  if (mode.name === 'settings') return `<div class="title">${icon('leave', 'back', words.toQueue)}<h1>${words.settings}</h1></div>`
  if (!view || (view.kind === 'none' && !view.runs)) return ''
  if (mode.name === 'runs') {
    return `<div class="title">${icon('runs-close', 'back', words.back)}<h1>${words.runs}</h1><span class="branch">${esc(view.project)}</span></div>`
  }

  const run = view.run
  if (mode.name === 'ask' && run?.question) {
    return `<div class="title">${icon('leave', 'back', words.toQueue)}<h1>${esc(run.question.task)}</h1></div>`
  }
  if (mode.name === 'session') return view.session ? sessionHead(view.session) : `<div class="title">${icon('leave', 'back', words.toQueue)}</div>`

  const control = run?.phase === 'running' ? 'pause' : run?.phase === 'paused' ? 'resume' : undefined
  const at = run?.finishedAt ?? run?.since
  const label = view.picked && at ? words.runOf(words.when(at, locale)) : view.branch
  const back = view.picked
    ? `<div class="back"><button type="button" data-act="runs">${words.toRuns}</button><button type="button" data-act="current">${words.toCurrent}</button></div>`
    : ''
  const title = `${back}<div class="title">${logo}<h1>${esc(view.project)}</h1><span class="branch">${esc(label)}</span>${
    view.runs && mode.name === 'run' && !view.picked ? icon('runs', 'runs', words.runs) : ''}${mode.name === 'run' && !view.picked ? icon('settings', 'settings', words.settings) : ''}${control ? icon(control, control, words[control]) : ''}</div>`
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

function sessionHead(one: Session): string {
  const many = one.attempts > 1
    ? `<div class="totals"><span>${words.attempt(one.attempt + 1, one.attempts)}</span><span class="turns">${
        icon('attempt-back', 'back', words.previous, one.attempt === 0)}${icon('attempt-next', 'next', words.following, one.attempt === one.attempts - 1)}</span></div>`
    : ''
  const time = one.since ? `<span class="time" data-since="${one.since}">${clock(Date.now() - one.since)}</span>` : ''
  return `<div class="title">${icon('leave', 'back', words.toQueue)}<h1>${esc(one.name || words.commit)}</h1><span class="branch">${esc(one.who)}</span>${time}${mark(one.mark)}</div>
    <div class="totals"><span>${esc(one.task)}</span></div>${many}`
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
    const { task, text } = run.question
    const gist = text.replace(/[#*`>|]/g, '').split('\n').map((line) => line.trim()).find(Boolean) ?? ''
    return `<button type="button" class="task alert" data-act="ask">${mark('ask')}<span class="name">${esc(task)}<small class="gist">${esc(gist)}</small></span></button>`
  }
  if (run.failure && run.phase !== 'done' && run.phase !== 'cancelled') {
    return `<section class="card fail"><h2>${esc(words.stepFailed(run.failure.step))}</h2><p class="text">${esc(run.failure.task)}</p>
      <div class="actions">${agentButton(words.explain, true)}</div></section>`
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

function askText(ask: Question): string {
  return `${folded(ask.text, ask.id, words.readMore, 500)}
    ${ask.candidate ? `<p class="quiet">${words.version} ${esc(ask.candidate.version)} · ${changes(ask.candidate)}</p>` : ''}
    ${ask.details ? `<details data-key="exact"><summary>${words.details}</summary><pre>${esc(ask.details)}</pre></details>` : ''}`
}

function askFoot(run: Run): string {
  const ask = run.question!
  const more = run.moreQuestions ? `<p class="quiet">${words.more(run.moreQuestions)}</p>` : ''
  return ask.kind === 'approval'
    ? `${more}<div class="actions">${button('approve', words.approve, true)}${button('reject', words.reject)}${agentButton(words.discuss)}</div>`
    : `${more}<textarea data-draft="${esc(ask.id)}" aria-label="${words.yourAnswer}" placeholder="${words.yourAnswer}"></textarea>
      <div class="actions">${button('answer', run.live ? words.answer : words.answerAndGo, true)}${agentButton(words.discuss)}</div>`
}

function entryHtml(entry: Entry, index: number): string {
  if (entry.kind === 'message') return folded(entry.text, `m${index}`, words.readMore, 900)
  if (entry.kind === 'output') return `<pre>${esc(entry.text)}</pre>`
  if (entry.kind === 'notice') return `<p class="quiet">${esc(words.notices[entry.code] ?? entry.text)}</p>`

  const hidden = entry.count - entry.items.length
  const last = entry.items.at(-1)!
  const running = last.ok === undefined
  return `<details data-key="a${index}"><summary>${words.acts(entry.count)}${running ? ` · ${esc(last.name)}` : ''}${
    entry.items.some((one) => one.ok === false) ? ` <span class="bad">✕</span>` : ''}</summary><ul class="acts">${
    hidden ? `<li class="quiet">${words.actsHidden(hidden)}</li>` : ''}${entry.items.map((one) =>
    `<li>${esc(one.name)}<span class="${one.ok === false ? 'bad' : 'quiet'}">${one.ok === undefined ? '…' : one.ok ? '✓' : '✕'}</span></li>`).join('')}</ul></details>`
}

function stepRows(rows: StepRow[]): string {
  const lanes = Math.max(...rows.map((row) => row.lane)) + 1
  return `<div class="steps" style="--rail:${lanes * 14 + 12}px"><svg width="${lanes * 14 + 10}" fill="none" stroke="var(--line)" stroke-width="1.5" aria-hidden="true"></svg>${rows.map((row) => `
    <${row.log ? `button type="button" data-node="${esc(row.log)}"` : 'div'} class="step ${row.mark}" data-step><span class="label">${esc(row.name || words.commit)}</span><span class="who">${esc(row.who)}</span><span class="time"${
      row.mark === 'run' && row.since ? ` data-since="${row.since}">${clock(Date.now() - row.since)}`
        : `>${row.mark === 'done' ? (row.returns ? words.returns(row.returns) : '✓') : row.mark === 'ask' ? words.question : row.mark === 'fail' ? words.failed : ''}`
    }</span></${row.log ? 'button' : 'div'}>${row.said && row.mark === 'run' ? `<p class="said">${esc(row.said)}</p>` : ''}`).join('')}</div>`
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
      row.open ? '' : `<span class="at">${row.at ? words.when(row.at, locale) : ''}</span>`}</button>`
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
  if (mode.name === 'settings') return settings()
  if (!view) return blank([words.loading, ''])
  const others = view.others.length
    ? `<p class="group">${words.waiting}</p>${view.others.map((one) => `<button type="button" class="task" data-project="${esc(one.id)}">${mark('ask')}<span class="name">${esc(one.name)}</span></button>`).join('')}`
    : ''
  if (mode.name === 'add') return picker(mode)
  if (mode.name === 'ask' && view.run?.question) return askText(view.run.question)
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
  if (mode.name === 'ask' && view?.run?.question) return askFoot(view.run)
  if (mode.name === 'settings') return ''
  if (mode.name === 'session') return view?.session ? agentButton(words.askStep) : ''
  if (!view?.run || mode.name === 'runs') return ''
  return button('screen', words.screen) + (!view.picked ? button('add', words.add) : /^(done|cancelled)$/.test(view.run.phase) ? agentButton(words.discuss) : '')
}

// ---- drawing

const drawn = new Map<string, string>()

const opened = (root: Element) =>
  new Set([...root.querySelectorAll<HTMLElement>('details[open]')].map((one) => one.dataset.key))
function reopen(root: Element, keys: Set<string | undefined>): void {
  for (const one of root.querySelectorAll<HTMLDetailsElement>('details')) one.open = keys.has(one.dataset.key)
}

let log = ''
// A working session grows at the end. Only what changed is drawn again, and the view follows the end
// unless the person has scrolled away from it.
function drawSession(one: Session | undefined): void {
  const main = document.querySelector('main')!
  const key = one ? `${view!.run!.id} ${one.node} ${one.attempt}` : ''
  const fresh = key !== log
  const atEnd = fresh || main.scrollHeight - main.scrollTop - main.clientHeight < 40
  log = key
  const start = !one ? blank([words.loading, '']) : one.cut ? `<p class="quiet">${words.cut}</p>`
    : one.entries.length ? '' : blank([words.silent, ''])
  patch('list', `<div class="log" data-log="${esc(key)}">${start}</div>`)

  const box = $('list').firstElementChild!
  const offset = start ? 1 : 0
  for (const [index, entry] of (one?.entries ?? []).entries()) {
    const html = entryHtml(entry, index)
    const old = box.children[index + offset] as HTMLElement | undefined
    if (old && old.dataset.html === html) continue
    const next = document.createElement('div')
    next.className = `entry ${entry.kind}`
    next.dataset.html = html
    next.innerHTML = html
    if (old) {
      reopen(next, opened(old))
      old.replaceWith(next)
    } else box.append(next)
  }
  while (box.children.length > (one?.entries.length ?? 0) + offset) box.lastElementChild!.remove()
  if (atEnd) main.scrollTop = main.scrollHeight
}

// Rewrites a part only when it changed, and gives the focus and the draft back.
function patch(id: string, html: string): void {
  if (drawn.get(id) === html) return
  drawn.set(id, html)
  const root = $(id)
  const active = root.contains(document.activeElement) ? (document.activeElement as HTMLElement) : undefined
  const key = active && Object.entries(active.dataset)[0]
  const caret = active instanceof HTMLTextAreaElement ? [active.selectionStart, active.selectionEnd] : undefined
  const open = opened(root)

  root.innerHTML = html
  reopen(root, open)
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
  document.body.dataset.mode = mode.name
  patch('head', head())
  patch('card', card())
  if (mode.name === 'session') drawSession(view?.session)
  else patch('list', list())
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
  if (mode.name === 'ask' && !next.run?.question) mode = { name: 'run' }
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
    case 'discuss': {
      choosing = false
      const node = mode.name === 'session' ? view!.session!.node : undefined
      return void (await ask(name, () => request('run.discuss', { ...shown(), ...(node && { node }) }, slow)))
    }
    case 'agents':
      choosing = !choosing
      if (choosing) agents = await request('agents.get').catch(() => agents)
      return draw()
    case 'settings':
      mode = { name: 'settings' }
      draw()
      agents = await request('agents.get').catch(() => agents)
      draw()
      return void readTuning()
    case 'ask':
      mode = { name: 'ask' }
      draw()
      return document.querySelector('main')!.scrollTo(0, 0)
    case 'leave':
      if (mode.name === 'session') void request('session.close')
      mode = { name: 'run' }
      choosing = false
      return draw()
    case 'attempt-back':
    case 'attempt-next': {
      const { node, attempt } = view!.session!
      return void (await request('session.open', { ...shown(), node, attempt: attempt + (name === 'attempt-next' ? 1 : -1) }))
    }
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
    case 'current': return pickRun(null)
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

async function pickRun(run: string | null): Promise<void> {
  await ask('pick', () => request('runs.pick', { project: view!.id!, run }))
  // A run picked for its question opens on it.
  mode = { name: run && view?.run?.question ? 'ask' : 'run' }
  draw()
}

async function readTuning(change?: { model?: string; effort?: string }): Promise<void> {
  const agent = agents.chosen
  if (!agent) return
  if (!change) {
    tuning = undefined
    draw()
  }
  const next = await (change ? request('agents.tune', { agent, ...change }, slow) : request('agents.tuning', { agent }, slow))
    .catch((): Tuning => ({ agent, models: [] }))
  // The person may have picked another agent while this one was listing its models.
  if (agents.chosen !== agent) return
  tuning = next
  if (change) agents = await request('agents.get').catch(() => agents)
  draw()
}

async function openSession(node: string): Promise<void> {
  mode = { name: 'session' }
  if (view) view.session = undefined
  draw()
  const reply = await request('session.open', { ...shown(), node }).catch((error) => ({ ok: false as const, code: 'failed', message: error.message }))
  if (reply.ok) return
  note = explain(reply)
  mode = { name: 'run' }
  draw()
}

document.addEventListener('click', (event) => {
  const link = (event.target as Element).closest<HTMLElement>('[data-link]')
  if (link) {
    event.preventDefault()
    void orca.shell?.openExternal(link.dataset.link!)
    return
  }
  const target = (event.target as Element).closest<HTMLElement>('button')
  if (!target) return
  const { act, task, project, run, node, agent, language: pick } = target.dataset
  if (act) void press(act)
  if (task) void request('task.open', { ...shown(), id: view?.run?.open?.task === task ? null : task })
  if (run) void pickRun(run)
  if (node) void openSession(node)
  if (pick) void orca.settings.set('language', pick)
  if (agent) {
    choosing = false
    void request('agents.choose', { id: agent }).then((next) => {
      agents = next
      if (mode.name === 'settings') void readTuning()
    }).finally(draw)
  }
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
document.addEventListener('change', (event) => {
  const target = event.target
  if (!(target instanceof HTMLSelectElement) || !tuning) return
  const { model, effort } = tuning
  // Back to the model of the agent also drops the effort: Orca takes no effort without a model.
  void readTuning(target.dataset.tune === 'effort' ? { model, effort: target.value }
    : target.value ? { model: target.value, effort } : {})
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

async function readLanguage(): Promise<void> {
  saved = String((await orca.settings.get('language').catch(() => undefined)) ?? 'auto')
  locale = language(saved, orca.locale)
  words = speak(locale)
  document.documentElement.lang = locale
  draw()
}

orca.plugin.on('view', show)
orca.settings.onDidChange(({ key }) => {
  if (key === 'language') void readLanguage()
})
new ResizeObserver(rail).observe($('list'))
setInterval(tick, 1_000)
void readLanguage()
void hold()
void request('agents.get').then((found) => {
  agents = found
  draw()
}, () => {})
void request('view.get', { locale: orca.locale }).then(show, (error) => {
  note = `${words.wentWrong}. ${error.message}`
  draw()
})
