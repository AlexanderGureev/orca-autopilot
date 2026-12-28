// Draws the view the worker sends. Autopilot decides what is possible; the panel only offers it.
import type { Act, Agents, Entry, Item, Kind, Mark, Output, Part, Question, Row, Run, Session, StepRow, Task, Tuning, View } from './protocol.ts'
import { esc, folded } from './markdown.ts'
import { logo } from './logo.ts'
import { agentMark } from './marks.ts'
import { scene } from './scene.ts'
import { clock, language, speak } from './text.ts'

type Mode = { name: 'run' | 'runs' | 'ask' | 'session' | 'settings' }
  | { name: 'add'; items?: Item[]; picked: Set<string>; added?: string[] }
  | { name: 'file'; file: string; back: Mode; bytes?: Uint8Array<ArrayBuffer>; text?: string }

let locale = orca.locale
let words = speak(locale)
/** auto, en or ru. */
let saved = 'auto'

let view: View | undefined
let mode: Mode = { name: 'run' }
let agents: Agents = { list: [] }
let tuning: Tuning | undefined
let choosing = false
let confirming: '' | 'merge' | 'again' = ''
let copied = false
/** The groups of a foreach the person has unfolded. */
const wide = new Set<string>()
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
  back: '<path d="M8.8 3 4.8 7l4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
  copy: '<g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="4.7" y="4.7" width="7.3" height="7.3" rx="1.6"/><path d="M9.3 2.6A1.6 1.6 0 0 0 7.9 2H3.6A1.6 1.6 0 0 0 2 3.6v4.3c0 .6.3 1.1.7 1.4"/></g>',
  tick: '<path d="m2.5 7.5 3 3 6-7" fill="none" stroke="var(--good)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  chat: '<path d="M2 4a1.8 1.8 0 0 1 1.8-1.8h6.4A1.8 1.8 0 0 1 12 4v3.8a1.8 1.8 0 0 1-1.8 1.8H6.6l-2.8 2.2V9.6A1.8 1.8 0 0 1 2 7.8z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>',
  file: '<path d="M3.2 1.9h4.6l3 3v7.2H3.2zM7.6 2v3.1h3.1" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>',
  program: '<path d="m2.6 4 3 3-3 3M7.4 10.2h4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>',
  owner: '<g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><circle cx="7" cy="4.4" r="2.3"/><path d="M2.6 12c.3-2.4 2-3.7 4.4-3.7s4.1 1.3 4.4 3.7"/></g>'
}
const glyph = (name: keyof typeof glyphs, title = '') =>
  `<svg class="glyph" viewBox="0 0 14 14" fill="currentColor" ${title ? `role="img" aria-label="${esc(title)}"` : 'aria-hidden="true"'}>${title && `<title>${esc(title)}</title>`}${glyphs[name]}</svg>`
const icon = (act: string, glyph: keyof typeof glyphs, label: string, off = false) =>
  `<button type="button" class="icon" data-act="${act}" aria-label="${label}" title="${label}"${off || pending ? ' disabled' : ''}><svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true">${glyphs[glyph]}</svg></button>`
// The hull of the logo. What needs the person is solid, like a stop sign, and what is done steps back.
const hull = 'd="M4.2.9h5.6l3.3 3.3v5.6l-3.3 3.3H4.2L.9 9.8V4.2z"'
const shapes: Record<Mark, string> = {
  done: `<path ${hull} fill="var(--good)" fill-opacity=".18"/><path d="m4 7.3 2.2 2.2L10 5" stroke="var(--good)" stroke-width="1.6"/>`,
  run: `<path ${hull} stroke="var(--line)" stroke-width="1.6"/><path class="lap" ${hull} pathLength="100" stroke="var(--signal)"/>`,
  ask: `<path ${hull} fill="var(--fill)"/><path d="M5.4 5.4a1.7 1.7 0 1 1 2.4 1.6c-.5.2-.8.5-.8 1M7 10v.1" stroke="#fff" stroke-width="1.4" stroke-linecap="round"/>`,
  fail: `<path ${hull} fill="var(--orca-destructive, #dc2626)"/><path d="m4.7 4.7 4.6 4.6M9.3 4.7 4.7 9.3" stroke="var(--surface)" stroke-width="1.6"/>`,
  wait: `<path ${hull} stroke="var(--quiet)" stroke-opacity=".6" stroke-width="1.3"/>`,
  cancel: '<path d="M3 7h8" stroke="var(--quiet)"/>',
  skip: '<path d="m3 3.8 3.2 3.2L3 10.2M7.6 3.8 10.8 7l-3.2 3.2" stroke="var(--quiet)" stroke-width="1.5"/>'
}
const mark = (kind: Mark) =>
  `<svg class="mark" viewBox="0 0 14 14" fill="none" stroke-width="1.8" role="img" aria-label="${words.marks[kind]}">${shapes[kind]}</svg>`
const button = (act: string, label: string, main = false, off = false) =>
  `<button type="button" class="button${main ? ' main' : ''}" data-act="${act}"${off || pending ? ' disabled' : ''}>${esc(label)}</button>`
/** A page of the guide of Autopilot, in the browser. */
const guide = ([label, url]: string[], main = false) =>
  `<button type="button" class="button${main ? ' main' : ''}" data-link="${url}">${label}</button>`
const blank = ([title, text]: string[], actions = '') =>
  `<div class="blank"><h2>${esc(title)}</h2><p>${esc(text)}</p>${actions && `<div class="actions">${actions}</div>`}</div>`

/** A task without the suffix that only tells one series of specs from another: 065-ynl3b is 065. */
function short(task: string): string {
  const [id, number] = /^(\d{3,})-[a-z](?=[a-z0-9]*\d)[a-z0-9]{3}[a-z](?= |$)/.exec(task) ?? []
  const same = view?.run?.tasks.filter((one) => /^\d*/.exec(one.key)![0] === number).length ?? 0
  return id && same <= 1 ? number + task.slice(id.length) : task
}

const changes = ({ files, added, removed }: { files: number; added: number; removed: number }) =>
  `${words.files(files)} <span class="plus">+${added}</span> −${removed}`

/** Who works: an agent by its mark, a program, or the person. */
function worker(kind: Kind, who: string): string {
  if (kind === 'commit') return ''
  if (kind === 'owner') return `${glyph('owner')}<span class="who">${words.owner}</span>`
  return who && `${kind === 'program' ? glyph('program') : agentMark(who)}<span class="who">${esc(who)}</span>`
}
const stepName = (kind: Kind, name: string): string => {
  if (kind === 'merge' || kind === 'commit') return words[kind === 'merge' ? 'merging' : 'commit']
  const cut = name.lastIndexOf('/') + 1
  return `${cut ? `<span class="within">${esc(name.slice(0, cut))}</span>` : ''}${esc(name.slice(cut))}`
}
/** A clock that ticks, or the time a finished thing took. */
const time = ({ since, ms }: { since?: number; ms?: number }): string =>
  since !== undefined ? `<span data-since="${since}">${clock(Date.now() - since)}</span>` : ms !== undefined ? words.took(ms) : ''

const agentRows = () => agents.list.map((one) =>
  `<button type="button" data-agent="${esc(one.id)}" aria-pressed="${one.id === agents.chosen}">${agentMark(one.id)}<span>${esc(one.name)}</span>${one.tuned || one.byDefault ? `<small>${esc(one.tuned ?? words.byDefault)}</small>` : ''}</button>`).join('')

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
  return `<span class="split"><button type="button" class="button${main ? ' main' : ''}" data-act="discuss"${pending ? ' disabled' : ''}>${esc(label)}${
    chosen ? `: ${agentMark(chosen.id)}${esc(chosen.name)}` : ''}</button>${arrow}</span>${list}`
}

const copyButton = () => icon('copy', copied ? 'tick' : 'copy', copied ? words.copied : mode.name === 'session' ? words.copyStep : words.copy)

// ---- parts of the screen

function head(): string {
  if (mode.name === 'file') return `<div class="title">${icon('leave', 'back', words.toQueue)}<h1>${esc(mode.file)}</h1></div>`
  if (mode.name === 'settings') return `<div class="title">${icon('leave', 'back', words.toQueue)}<h1>${words.settings}</h1></div>`
  if (!view || (view.kind === 'none' && !view.runs)) return ''
  if (mode.name === 'runs') {
    return `<div class="title">${icon('runs-close', 'back', words.back)}<h1>${words.runs}</h1><span class="branch">${esc(view.project)}</span></div>`
  }

  const run = view.run
  if (mode.name === 'ask' && run?.question) {
    return `<div class="title">${icon('leave', 'back', words.toQueue)}<h1>${esc(short(run.question.task))}</h1></div>`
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
    <div class="totals"><span>${ready}</span><span${ticking ? ` data-total="${run.since}"` : ''}>${words.phase[run.phase] || spent}</span></div>
    <div class="segments${parts.length > 24 ? ' many' : ''}" aria-hidden="true">${parts.map((part) => `<i class="${part}"></i>`).join('')}</div>`
}

function sessionHead(one: Session): string {
  const many = one.attempts > 1
    ? `<div class="totals"><span>${words.attempt(one.attempt + 1, one.attempts)}</span><span class="turns">${
        icon('attempt-back', 'back', words.previous, one.attempt === 0)}${icon('attempt-next', 'next', words.following, one.attempt === one.attempts - 1)}</span></div>`
    : ''
  const model = [one.model, one.effort].filter(Boolean).join(' · ')
  return `<div class="title">${icon('leave', 'back', words.toQueue)}<h1>${stepName(one.kind, one.name)}</h1>${worker(one.kind, one.who)}<span class="end">${mark(one.mark)}</span></div>
    <div class="totals"><span>${esc(short(one.task))}</span><span class="time">${time(one)}</span></div>${
    model && `<div class="totals"><span>${esc(model)}</span></div>`}${many}`
}

// A question in another open run must not go unnoticed behind the one on screen.
const alerts = () => (view?.asks ?? []).map((one) =>
  `<button type="button" class="task alert" data-run="${esc(one.id)}">${mark('ask')}<span class="name">${esc(one.title || words.queue)}</span><span class="state hot">${words.asks}</span></button>`).join('')

function card(): string {
  return mode.name === 'run' ? alerts() + about(view?.run) : ''
}

/** Starts a driver. It takes a moment to show itself, and until then there is nothing to press. */
const driver = (act: string, label: string, main = false) =>
  view?.starting ? button(act, words.starting, main, true) : button(act, label, main)

function about(run: Run | undefined): string {
  if (!run) return ''
  if (run.question) {
    const { task, text, criteria } = run.question
    const gist = criteria ? words.accept : text.replace(/[#*`>|]/g, '').split('\n').map((line) => line.trim()).find(Boolean) ?? ''
    return `<button type="button" class="task alert" data-act="ask">${mark('ask')}<span class="name">${esc(short(task))}<small class="gist">${esc(gist)}</small></span></button>`
  }
  if (run.failure && run.phase !== 'done' && run.phase !== 'cancelled') {
    const { task, step, reason, again } = run.failure
    const actions = confirming === 'again'
      ? `<p class="quiet">${esc(words.confirmAgain(step))}</p><div class="actions">${button('again-now', words.again, true)}${button('cancel', words.cancel)}</div>`
      : `<div class="actions">${agentButton(words.explain, true)}${again ? driver('again', words.again) : ''}</div>`
    return `<section class="card fail"><h2>${esc(words.stepFailed(step))}</h2><p class="quiet">${esc(short(task))}</p>${
      reason && folded(reason, 'reason', words.readMore, 240)}${actions}</section>`
  }
  if (run.phase === 'queued') return `<div class="go">${driver('start', words.start, true)}</div>`
  if (run.phase === 'stopped') return `<div class="go">${driver('resume', words.resume, true)}</div>`
  if (run.result) {
    const { branch, complete, merged, folder, obstacle } = run.result
    // Once merged there is nothing to decide, so the result takes one line.
    if (merged) {
      const tidy = folder === 'clean' ? `<div class="actions">${button('tidy', words.tidy)}</div>`
        : folder === 'changed' ? `<p class="quiet">${words.errors.changed}</p>` : ''
      return `<section class="merged"><p>${mark('done')}<span>${esc(words.merged(branch))}</span><span class="size">${changes(run.result)}</span></p>${tidy}</section>`
    }
    const actions = confirming === 'merge'
      ? `<p class="quiet">${esc(words.confirmMerge(branch))}</p><div class="actions">${button('merge-now', words.yesMerge, true)}${button('cancel', words.cancel)}</div>`
      : `<div class="actions">${button('review', words.review, true)}${obstacle ? '' : button('merge', words.merge(branch))}</div>${
        obstacle === 'branch' || obstacle === 'diverged'
          ? `<p class="quiet">${esc(obstacle === 'branch' ? words.otherBranch(branch) : words.errors.diverged)}</p>` : ''}`
    return `<section class="card"><h2>${esc(complete ? words.checked : words.partial)}</h2>
      <p>${changes(run.result)}</p>${actions}</section>`
  }
  return ''
}

function askText(ask: Question): string {
  const { criteria, subject = [], candidate } = ask
  const section = (title: string, body: string) => `<section class="outcome"><h3>${title}</h3>${body}</section>`
  // Without the spec at hand the words of Autopilot name the criteria and the commands to read them.
  const accepts = criteria && subject.length > 0
  return `${accepts ? `<div class="md"><p>${words.accept}</p></div>${section(words.toCheck, criteria.text
      ? folded(criteria.text, 'criteria', words.readMore, 1_500) : `<p>${words.inSpec(criteria.numbers)}</p>`)}`
      : folded(ask.text, ask.id, words.readMore, 500)}
    ${candidate ? `<p class="quiet">${words.version} ${esc(candidate.version)} · ${changes(candidate)}</p><div class="actions">${button('look', words.look)}</div>` : ''}
    ${subject.length ? section(accepts ? words.documents : words.subject, subject.map((one) => outputRows([one], 'subject-')).join('')) : ''}
    ${ask.details ? `<details data-key="exact"><summary>${words.details}</summary><pre>${esc(ask.details)}</pre></details>` : ''}`
}

function askFoot(run: Run): string {
  const ask = run.question!
  const more = run.moreQuestions ? `<p class="quiet">${words.more(run.moreQuestions)}</p>` : ''
  return ask.kind === 'approval'
    ? `${more}<div class="actions">${button('approve', words.approve, true)}${button('reject', words.reject)}${agentButton(words.discuss)}${copyButton()}</div>`
    : `${more}<textarea data-draft="${esc(ask.id)}" aria-label="${words.yourAnswer}" placeholder="${words.yourAnswer}"></textarea>
      <div class="actions">${button('answer', run.live ? words.answer : words.answerAndGo, true)}${agentButton(words.discuss)}${copyButton()}</div>`
}

const ACTS: Act[] = ['read', 'run', 'edit', 'other']
// Below that the list itself is short enough to read.
const MANY = 5

function entryHtml(entry: Entry, index: number): string {
  if (entry.kind === 'message') return folded(entry.text, `m${index}`, words.readMore, 900)
  if (entry.kind === 'output') return `<pre>${esc(entry.text)}</pre>`
  if (entry.kind === 'notice') return `<p class="quiet">${esc(words.notices[entry.code] ?? entry.text)}</p>`

  const last = entry.items.at(-1)!
  const running = last.ok === undefined
  const kinds = ACTS.filter((kind) => entry.kinds[kind])
  // An agent tries things, so a failed action is a fact and not an alarm.
  const facts = [
    ...(entry.count >= MANY && kinds.some((kind) => kind !== 'other') ? kinds.map((kind) => `${words.actKinds[kind]} ${entry.kinds[kind]}`) : []),
    ...(entry.failed ? [words.actsFailed(entry.failed)] : [])
  ].join(' · ')
  return `<details data-key="a${index}"><summary>${words.acts(entry.count)}${running ? ` · ${esc(last.name)}` : ''}${facts && `<small>${facts}</small>`}</summary><ul class="acts">${
    entry.hidden ? `<li class="quiet">${words.actsHidden(entry.hidden)}</li>` : ''}${entry.items.map((one) =>
    `<li><span>${esc(one.name)}${one.times ? ` <span class="quiet">×${one.times}</span>` : ''}</span><span class="${one.ok === false ? 'bad' : 'quiet'}">${
      one.ok === undefined ? '…' : one.ok ? '✓' : '✕'}</span></li>`).join('')}</ul></details>`
}

/** What a step or a task returned: words to read, files to open. */
function outputRows(all: Output[], key: string): string {
  const value = (one: Output) => {
    if (one.file) {
      const name = `${glyph('file')}<span>${esc(one.file)}</span>`
      return one.sha ? `<button type="button" class="file" data-file="${esc(one.sha)}" data-name="${esc(one.file)}">${name}</button>` : `<p class="file">${name}</p>`
    }
    if (one.text === 'true' || one.text === 'false') return `<p>${one.text === 'true' ? words.yes : words.no}</p>`
    return one.json ? `<pre>${esc(one.text)}</pre>` : folded(one.text!, `${key}${one.name}`, words.readMore, 500)
  }
  return all.map((one) => `<div class="output">${all.length > 1 || one.json ? `<p class="quiet">${esc(one.name)}</p>` : ''}${value(one)}</div>`).join('')
}

const FEW = 6

// The items of a foreach. A long list shows only what needs an eye until the person unfolds it.
function partRows(row: StepRow): string {
  const parts = row.parts!
  const open = parts.length <= FEW || wide.has(row.id)
  const some = open ? parts : parts.filter((one) => /^(run|ask|fail)$/.test(one.mark)).slice(0, FEW)
  const line = (one: Part) => {
    const body = `${mark(one.mark)}<span class="label">${esc(one.name)}</span><span class="time">${one.mark === 'fail' ? words.failed : time(one)}</span>`
    return one.log ? `<button type="button" class="part ${one.mark}" data-node="${esc(one.log)}">${body}</button>` : `<div class="part ${one.mark}">${body}</div>`
  }
  return `<div class="parts">${some.map(line).join('')}${
    parts.length > FEW ? `<button type="button" class="part more" data-wide="${esc(row.id)}">${open ? words.fewParts : words.allParts(parts.length)}</button>` : ''}</div>`
}

function stepState(row: StepRow): string {
  switch (row.mark) {
    case 'ask': return `<span class="hot">${row.kind === 'owner' ? words.approval : words.question}</span>`
    case 'fail': return `<span class="bad">${words.failed}</span>`
    case 'skip': return words.skipped
    // Before it runs again, the time of its last run is not news.
    case 'wait': return ''
  }
  const count = row.parts?.length ? `<span>${words.partsOf(row.ready!, row.parts.length)}</span>` : ''
  const returns = row.returns ? `<span>${words.returns(row.returns)}</span>` : ''
  // After a return the clock of the new attempt starts anew, so the whole time stands beside it.
  const whole = row.since !== undefined && row.before
    ? `<span data-whole="${row.since - row.before}">${words.total(clock(Date.now() - row.since + row.before))}</span>` : ''
  return [count, returns, time(row), whole].filter(Boolean).join('')
}

function stepRows(rows: StepRow[], asks: boolean): string {
  // One program behind every step is not news, and neither is a program named like its step.
  const programs = rows.filter((row) => row.kind === 'program')
  const same = programs.length > 1 && programs.every((row) => row.who === programs[0]!.who)
  const lanes = Math.max(...rows.map((row) => row.lane)) + 1
  return `<div class="steps" style="--rail:${lanes * 14 + 9}px"><svg width="${lanes * 14 + 10}" fill="none" stroke="var(--line)" stroke-width="1.5" aria-hidden="true"></svg>${rows.map((row) => {
    const press = row.log ? ` data-node="${esc(row.log)}"` : asks && row.mark === 'ask' ? ' data-act="ask"' : ''
    const tag = press ? 'button type="button"' : 'div'
    return `<${tag}${press} class="step ${row.mark}" data-step><span class="label">${stepName(row.kind, row.name)}</span>${row.kind === 'program' && (same || row.who === row.name) ? glyph('program', row.who) : worker(row.kind, row.who)}<span class="time">${
      stepState(row)}</span></${press ? 'button' : 'div'}>${row.parts?.length ? partRows(row) : ''}${
      row.said && row.mark === 'run' ? `<p class="said">${esc(row.said)}</p>` : ''}`
  }).join('')}</div>`
}

function taskRows(run: Run): string {
  const state = (task: Task) =>
    task.mark === 'ask' ? `<span class="state hot">${words.asks}</span>`
      : task.mark === 'fail' ? `<span class="state bad">${words.failed}</span>`
      : `<span class="state">${task.after.length ? esc(words.after(task.after.map(short))) : time(task)}</span>`
  const now = ({ kind, name, who, more }: NonNullable<Task['now']>) =>
    `<small class="now">${stepName(kind, name)}${worker(kind, who)}${more ? `<span>${words.moreNow(more)}</span>` : ''}</small>`
  const rows = run.tasks.map((task) => {
    const open = run.open?.task === task.id ? run.open : undefined
    return `<button type="button" class="task" data-task="${esc(task.id)}" aria-expanded="${!!open}">${mark(task.mark)}<span class="key" title="${esc(task.key)}">${esc(short(task.key))}</span><span class="name${open || task.now ? ' long' : ''}">${esc(task.name)}${
      task.now && !open ? now(task.now) : ''}</span>${open || task.now ? '' : `<span class="crew">${
      task.agents.map((who) => `<span title="${esc(who)}">${agentMark(who)}</span>`).join('')}</span>`}${state(task)}</button>${
      open?.outputs.length ? `<section class="outcome"><h3>${words.outcome}</h3>${outputRows(open.outputs, 'out-')}</section>` : ''}${
      open?.steps.length ? stepRows(open.steps, !!run.question) : ''}`
  }).join('')
  return `<div class="queue${run.tasks.some((task) => task.key) ? '' : ' plain'}">${rows}</div>`
}

function fileText(state: Extract<Mode, { name: 'file' }>): string {
  if (!state.bytes) return blank([words.loading, ''])
  if (state.text === undefined) return `<p class="quiet">${words.noPreview}</p>`
  // The header of a spec is for programs.
  return /\.(md|markdown)$/i.test(state.file) ? folded(state.text.replace(/^\+\+\+\r?\n[^]*?\n\+\+\+\r?\n/, ''), 'file', words.readMore, Infinity) : `<pre class="whole">${esc(state.text)}</pre>`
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
  if (mode.name === 'file') return fileText(mode)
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
    return blank(known ?? [words.broken, message], code === 'missing' ? guide(words.toInstall, true) : '') + others
  }
  if (view.kind === 'none') return blank(words.noProject, guide(words.toSetUp)) + others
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
  if (mode.name === 'file') return mode.bytes && orca.files ? button('save', words.save) : ''
  if (mode.name === 'settings') return ''
  if (mode.name === 'session') return view?.session ? agentButton(words.askStep) + copyButton() : ''
  if (!view?.run || mode.name === 'runs') return ''
  if (view.picked && /^(done|cancelled)$/.test(view.run.phase)) return button('screen', words.screen) + agentButton(words.discuss) + copyButton()
  const agent = agents.list.find((one) => one.id === agents.chosen)
  // A question and a failure bring this button with them.
  const discuss = agent && !view.run.question && !view.run.failure && view.run.phase !== 'queued'
    ? icon('discuss', 'chat', `${words.discuss}: ${agent.name}`) : ''
  return `${button('screen', words.screen)}${view.picked ? '' : button('add', words.addShort)}<span class="end">${discuss}${copyButton()}</span>`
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
  const parts = one ? [
    ...(one.command ? [{ kind: 'command', html: `<p><span>$</span> ${esc(one.command)}</p>` }] : []),
    ...one.entries.map((entry, index) => ({ kind: entry.kind, html: entryHtml(entry, index) })),
    ...(one.message ? [{ kind: 'message', html: folded(one.message, 'end', words.readMore, 900) }] : []),
    ...(one.outputs.length ? [{ kind: 'outcome', html: `<h3>${words.returned}</h3>${outputRows(one.outputs, 'back-')}` }] : [])
  ] : []
  const start = !one ? blank([words.loading, '']) : one.cut ? `<p class="quiet">${words.cut}</p>`
    : one.entries.length || one.message || one.outputs.length ? '' : blank([words.silent, ''])
  patch('list', `<div class="log" data-log="${esc(key)}">${start}</div>`)

  const box = $('list').firstElementChild!
  const offset = start ? 1 : 0
  for (const [index, { kind, html }] of parts.entries()) {
    const old = box.children[index + offset] as HTMLElement | undefined
    if (old && old.dataset.html === html) continue
    const next = document.createElement('div')
    next.className = `entry ${kind}`
    next.dataset.html = html
    next.innerHTML = html
    if (old) {
      reopen(next, opened(old))
      old.replaceWith(next)
    } else box.append(next)
  }
  while (box.children.length > parts.length + offset) box.lastElementChild!.remove()
  if (!atEnd) return
  main.scrollTop = main.scrollHeight
  // A finished step opens on the beginning of its last words, not in the middle of them.
  const end = fresh && one && !one.live ? [...box.querySelectorAll<HTMLElement>('.message')].at(-1) : undefined
  if (end) main.scrollTop = Math.min(main.scrollTop, end.offsetTop - main.offsetTop - 14)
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
  const x = rows.map((row) => 7 + row.lane * 14)
  const colour = { done: 'var(--good)', run: 'var(--signal)', ask: 'var(--signal)', fail: 'var(--orca-destructive, #dc2626)', wait: 'var(--quiet)', cancel: 'var(--quiet)', skip: 'var(--quiet)' }
  const link = (from: number, to: number) => {
    if (x[from] === x[to]) return `M${x[from]} ${y[from]}V${y[to]}`
    const side = Math.max(x[from]!, x[to]!)
    const turn = side === x[to] ? y[from]! + 26 : y[to]! - 26
    return side === x[to]
      ? `M${x[from]} ${y[from]}C${x[from]} ${turn - 10} ${side} ${turn - 12} ${side} ${turn}V${y[to]}`
      : `M${side} ${y[from]}V${turn}C${side} ${turn + 12} ${x[to]} ${turn + 10} ${x[to]} ${y[to]}`
  }
  const links = rows.flatMap((row, to) => row.from.map((from) => ({ mark: row.mark, d: link(from, to) })))
  const passed = links.filter((one) => !/^(wait|skip|cancel)$/.test(one.mark))
  const all = (some: typeof links) => some.map((one) => one.d).join('')
  const svg = box.querySelector('svg')!
  svg.setAttribute('height', String((box as HTMLElement).offsetHeight))
  svg.innerHTML = `<path d="${all(links)}"/><path class="passed" d="${all(passed)}"/>${passed.filter((one) => one.mark === 'run').map((one) =>
    `<path class="flow" pathLength="100" d="${one.d}"/>`).join('')}${rows.map((row, i) =>
    `${row.mark === 'ask' ? `<circle class="ring" cx="${x[i]}" cy="${y[i]}" r="4" stroke="var(--signal)"/>` : ''}<circle cx="${x[i]}" cy="${y[i]}" r="4" fill="${/^(wait|skip)$/.test(row.mark) ? 'var(--surface)' : colour[row.mark]}" stroke="${colour[row.mark]}"${row.mark === 'run' ? ' class="core"' : ''}/>`).join('')}`
  inStep()
}

// The names may reach into the picture, so its sky stays dark as far as they go.
function shade(): void {
  const range = document.createRange()
  const ends = [...document.querySelectorAll('[data-scene] :is(.title h1, .title .branch)')].map((one) => {
    range.selectNodeContents(one)
    return Math.min(range.getBoundingClientRect().right, one.getBoundingClientRect().right)
  })
  document.body.style.setProperty('--title', `${Math.max(0, ...ends)}px`)
}

// ---- motion

const stage = scene($('scene') as HTMLCanvasElement)

/** What has just finished. A part drawn again in the middle goes on from the same moment. */
let moment: { at: number; tasks: Set<string>; all: boolean; merged: boolean } | undefined
const LAST = 2_000
const still = matchMedia('(prefers-reduced-motion: reduce)')

// All endless animations keep one beat, and a part drawn again does not start it anew.
function inStep(): void {
  for (const one of document.getAnimations()) {
    if (one.effect?.getTiming().iterations === Infinity) one.startTime = 0
  }
}

function notice(next: View): void {
  const [run, before] = [next.run, view?.run]
  if (!run) return
  if (!view) {
    stage.play(4)
    moment = { at: performance.now(), tasks: new Set(), all: false, merged: false }
  }
  if (run.id !== before?.id) return
  const old = new Map(before.tasks.map((task) => [task.id, task.mark]))
  const tasks = new Set(run.tasks.filter((task) => task.mark === 'done' && old.has(task.id) && old.get(task.id) !== 'done').map((task) => task.id))
  const all = run.phase === 'done' && before.phase !== 'done'
  const merged = !!run.result?.merged && !!before.result && !before.result.merged
  if (all) stage.cheer()
  if (tasks.size || all || merged) moment = { at: performance.now(), tasks, all, merged }
}

/** The signal passes the logo and, at the end of a run, the whole line of tasks. */
function celebrate(): void {
  if (!moment || still.matches || performance.now() - moment.at > LAST) return
  const { at, tasks, all, merged } = moment
  const play = (one: Element | null | undefined, frames: Keyframe[], duration: number, delay = 0) => {
    const animation = one?.animate(frames, { duration, delay, easing: 'cubic-bezier(.3, 0, .2, 1)' })
    if (animation) animation.currentTime = performance.now() - at
  }
  const pop = [{ transform: 'scale(1)' }, { transform: 'scale(1.35)', offset: .35 }, { transform: 'scale(1)' }]
  const rise = [{ transform: 'scaleY(1)' }, { transform: 'scaleY(2.25)', offset: .35 }, { transform: 'scaleY(1)' }]

  if (view?.run?.phase !== 'running') {
    for (const path of document.querySelectorAll('.signal path')) play(path, [{ strokeDashoffset: 30 }, { strokeDashoffset: -100 }], 900)
    play(document.querySelector('.logo .core'), pop, 500, 650)
  }
  const parts = [...document.querySelectorAll('.segments i')]
  for (const [index, part] of parts.entries()) {
    if (all) play(part, rise, 450, 700 + (index * 500) / parts.length)
    else if (tasks.has(view!.run!.tasks[index]?.id ?? '')) play(part, rise, 450)
  }
  for (const id of tasks) play(document.querySelector(`[data-task="${CSS.escape(id)}"] .mark`), pop, 450)
  if (merged) play(document.querySelector('.merged .mark'), pop, 450)
}

function draw(): void {
  document.body.dataset.mode = mode.name
  document.body.dataset.phase = view?.run?.phase ?? ''
  document.body.toggleAttribute('data-asks', !!view?.run?.question)
  document.body.toggleAttribute('data-scene', mode.name === 'run' && !!view?.run)
  stage.set({ works: view?.run?.phase === 'running', calls: !!view?.run?.question })
  patch('head', head())
  patch('card', card())
  if (mode.name === 'session') drawSession(view?.session)
  else patch('list', list())
  patch('foot', foot())
  $('note').textContent = note
  rail()
  shade()
  inStep()
  celebrate()
}

function tick(): void {
  for (const cell of document.querySelectorAll<HTMLElement>('[data-since]')) cell.textContent = clock(Date.now() - Number(cell.dataset.since))
  for (const cell of document.querySelectorAll<HTMLElement>('[data-whole]')) cell.textContent = words.total(clock(Date.now() - Number(cell.dataset.whole)))
  for (const cell of document.querySelectorAll<HTMLElement>('[data-total]')) cell.textContent = words.span(Date.now() - Number(cell.dataset.total))
}

// ---- actions

function show(next: View): void {
  if (next.run?.id !== view?.run?.id) confirming = ''
  // The list of tasks to add belongs to the project it was read from.
  if (next.id !== view?.id) mode = { name: 'run' }
  if (mode.name === 'ask' && !next.run?.question) mode = { name: 'run' }
  notice(next)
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
      if (mode.name === 'file') {
        // The question may have gone while its document was open.
        mode = mode.back.name === 'ask' && !view?.run?.question ? { name: 'run' } : mode.back
        return draw()
      }
      if (mode.name === 'session') void request('session.close')
      mode = { name: 'run' }
      choosing = false
      return draw()
    case 'attempt-back':
    case 'attempt-next': {
      const { node, attempt } = view!.session!
      return void (await request('session.open', { ...shown(), node, attempt: attempt + (name === 'attempt-next' ? 1 : -1) }))
    }
    case 'look': return void (await ask(name, () => request('question.review', shown(), slow)))
    case 'review': return void (await ask(name, () => request('result.review', shown(), slow)))
    case 'tidy': return void (await ask(name, () => request('result.tidy', shown(), slow)))
    case 'merge':
    case 'cancel':
      confirming = name === 'merge' ? 'merge' : ''
      return draw()
    case 'merge-now':
      await ask(name, () => request('result.merge', shown()))
      confirming = ''
      return draw()
    case 'again': {
      const offer = await ask(name, () => request('run.offer', { ...shown(), node: view!.run!.failure!.node }))
      if (!offer || 'ok' in offer) return
      token = offer.token
      confirming = 'again'
      return draw()
    }
    case 'again-now':
      await ask(name, () => request('run.again', { ...shown(), node: view!.run!.failure!.node, ...(token && { token }) }))
      confirming = ''
      return draw()
    case 'copy': return copy()
    case 'save': {
      if (mode.name !== 'file' || !mode.bytes) return
      const { file, bytes } = mode
      return void (await orca.files?.saveAs({ suggestedName: file, data: bytes }).catch((error) => {
        note = explain(error)
        draw()
      }))
    }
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

/** The terms of a retry the person is looking at. */
let token: string | undefined

async function copy(): Promise<void> {
  const node = mode.name === 'session' ? view!.session!.node : undefined
  const reply = await ask('copy', () => request('run.brief', { ...shown(), ...(node && { node }) }))
  if (!reply || !('text' in reply)) return
  const { text } = reply
  // Orca may not let a panel write to the clipboard. The worker can.
  const done = await navigator.clipboard?.writeText(text).then(() => true, () => false)
  if (!done && !(await ask('copy', () => request('clipboard.write', { text })))) return
  copied = true
  draw()
  setTimeout(() => {
    copied = false
    draw()
  }, 2_000)
}

const BIG = 24 * 1024 * 1024
const READABLE = 200_000

async function openFile(sha: string, file: string): Promise<void> {
  const state: Extract<Mode, { name: 'file' }> = { name: 'file', file, back: mode }
  const target = shown()
  mode = state
  draw()
  document.querySelector('main')!.scrollTo(0, 0)
  const pieces: Uint8Array[] = []
  let from = 0
  for (let size = 1; from < size; ) {
    const reply = await request('file.read', { ...target, sha, from }, slow).catch((error) => ({ ok: false as const, code: 'failed', message: error.message }))
    if (mode !== state) return
    if ('ok' in reply || reply.size > BIG || (!reply.data && reply.size)) {
      note = explain('ok' in reply ? reply : { code: 'no_file', message: '' })
      mode = state.back
      return draw()
    }
    size = reply.size
    const piece = Uint8Array.from(atob(reply.data), (one) => one.charCodeAt(0))
    pieces.push(piece)
    from += piece.length
  }
  const bytes = new Uint8Array(from)
  pieces.reduce((at, piece) => (bytes.set(piece, at), at + piece.length), 0)
  state.bytes = bytes
  if (from <= READABLE) {
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      if (!text.includes('\0')) state.text = text
    } catch {
      // Not a text. It can still be saved.
    }
  }
  draw()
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
  choosing = false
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
  const { act, task, project, run, node, agent, language: pick, file, wide: group } = target.dataset
  if (file) void openFile(file, target.dataset.name!)
  if (group) {
    if (!wide.delete(group)) wide.add(group)
    draw()
  }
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
  if (event.key !== 'Escape' || event.defaultPrevented) return
  if (choosing) {
    choosing = false
    draw()
  } else if (confirming) void press('cancel')
  else if (mode.name === 'runs') void press('runs-close')
  else if (mode.name === 'add') void press('back')
  else if (mode.name !== 'run') void press('leave')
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
new ResizeObserver(() => (rail(), shade())).observe($('list'))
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
