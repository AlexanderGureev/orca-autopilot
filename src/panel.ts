// Draws the view the worker sends. Autopilot decides what is possible; the panel only offers it.
import type { Act, Agents, Board, Bots, Calm, Choice, Crew, Entry, Field, Flow, Hand, Item, Kind, Mark, Need, Output, Package, Packages, Part, Post, Question, Row, Run, Session, StepRow, Take, Task, Tuning, View, Way, Work } from './protocol.ts'
import { esc, firstLine, folded } from './markdown.ts'
import { logo } from './logo.ts'
import { agentMark } from './marks.ts'
import { scene } from './scene.ts'
import { glide, range, sorting } from './sort.ts'
import { clock, language, speak } from './text.ts'

type Mode = { name: 'run' | 'runs' | 'ask' | 'session' | 'settings' | 'crew' | 'packages' | 'board' }
  | { name: 'add'; items?: Item[]; sources?: string[]; source?: string; picked: Set<string>; added?: string[] }
  /** The workflows of the project, one of them, and its steps once its inputs are checked. */
  | { name: 'flow'; flows?: Flow[]; open?: Flow; steps?: StepRow[] }
  | { name: 'file'; file: string; back: Mode; bytes?: Uint8Array<ArrayBuffer>; text?: string }

let locale = orca.locale
let words = speak(locale)
/** auto, en or ru. */
let saved = 'auto'

let view: View | undefined
let mode: Mode = { name: 'run' }
let telegram: Bots | undefined
let tested = false
let agents: Agents = { list: [] }
let tuning: Tuning | undefined
let choosing = false
let crew: Crew | undefined
let packages: Packages | undefined
/** The source the person took tasks from the last time, by project. */
const taken = new Map<string, string>()
/** The operation whose agents are unfolded, and the place on screen they were asked for. */
let picking: { operation: string; at: string } | undefined
/** What each program of the crew can run on, once Orca has told. */
const models = new Map<string, Tuning['models']>()
let confirming: '' | 'merge' | 'again' | 'stop' | 'abort' = ''
/** The rest of what can be done with a run, unfolded above the buttons. */
let menu = false
let copied = false
/** The groups of a foreach the person has unfolded. */
const wide = new Set<string>()
/** The quiet projects of the board are unfolded. */
let calm = false
/** The order the person has given to the tasks, until the queue of Autopilot has it too. */
let order: string[] | undefined
/** The task whose removal is one press away, and the one that is on its way out. */
let dropping = ''
let leaving = ''
let pending = ''
let note = ''
const drafts = new Map<string, string>()
/** What the person has entered for a workflow. It stays until the panel is closed. */
const answers = new Map<string, Record<string, string>>()

const $ = (id: string) => document.getElementById(id)!

const glyphs = {
  pause: '<rect x="3" y="2" width="3" height="10" rx="1"/><rect x="8" y="2" width="3" height="10" rx="1"/>',
  resume: '<path d="M4 2.2v9.6L11.5 7z"/>',
  runs: '<g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><circle cx="7" cy="7" r="5.3"/><path d="M7 4v3.2l2.1 1.3"/></g>',
  next: '<path d="m5.2 3 4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
  settings: '<g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M2 4.2h5.4M11 4.2h1M2 9.8h1M6.6 9.8H12"/><circle cx="9.2" cy="4.2" r="1.8"/><circle cx="4.8" cy="9.8" r="1.8"/></g>',
  back: '<path d="M8.8 3 4.8 7l4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
  copy: '<g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="4.7" y="4.7" width="7.3" height="7.3" rx="1.6"/><path d="M9.3 2.6A1.6 1.6 0 0 0 7.9 2H3.6A1.6 1.6 0 0 0 2 3.6v4.3c0 .6.3 1.1.7 1.4"/></g>',
  same: '<path d="M2 4a1.8 1.8 0 0 1 1.8-1.8h6.4A1.8 1.8 0 0 1 12 4v3.8a1.8 1.8 0 0 1-1.8 1.8H6.6l-2.8 2.2V9.6A1.8 1.8 0 0 1 2 7.8zM4.7 5.9h4.4M7.5 4.2l1.7 1.7-1.7 1.7" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>',
  fresh: '<path d="M2 4a1.8 1.8 0 0 1 1.8-1.8h6.4A1.8 1.8 0 0 1 12 4v3.8a1.8 1.8 0 0 1-1.8 1.8H6.6l-2.8 2.2V9.6A1.8 1.8 0 0 1 2 7.8zM7 4.1v3.6M5.2 5.9h3.6" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>',
  tick: '<path d="m2.5 7.5 3 3 6-7" fill="none" stroke="var(--good)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  chat: '<path d="M2 4a1.8 1.8 0 0 1 1.8-1.8h6.4A1.8 1.8 0 0 1 12 4v3.8a1.8 1.8 0 0 1-1.8 1.8H6.6l-2.8 2.2V9.6A1.8 1.8 0 0 1 2 7.8z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>',
  more: '<circle cx="2.8" cy="7" r="1.25"/><circle cx="7" cy="7" r="1.25"/><circle cx="11.2" cy="7" r="1.25"/>',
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
/** The logo leads to all projects. */
const homeLogo = () => !view || view.projects < 2 ? logo
  : `<button type="button" class="all" data-act="board" aria-label="${words.board}" title="${words.board}">${logo}</button>`
/** The way back to the board from a project that was opened there. */
function tourRow(): string {
  if (!view?.tour) return ''
  const { at, of } = view.tour
  return `<div class="back"><button type="button" data-act="board">${words.board}</button>${at && of > 1 ? `<span>${words.partsOf(at, of)}</span>` : ''}${
    view.away ? `<button type="button" data-act="visit">${words.openProject}</button>` : ''}</div>`
}
const button = (act: string, label: string, main: boolean | 'danger' = false, off = false) =>
  `<button type="button" class="button${main ? ' main' : ''}${main === 'danger' ? ' danger' : ''}" data-act="${act}"${off || pending ? ' disabled' : ''}>${esc(label)}</button>`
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

/** A few names in a sentence. */
const some = (names: string[]) => words.andMore(names.slice(0, 4), Math.max(0, names.length - 4))
const plainStep = (kind: Kind, name: string) => (kind === 'merge' || kind === 'commit' ? words[kind === 'merge' ? 'merging' : 'commit'] : name)

/** Who works: an agent by its mark, a program, or the person. */
function worker(kind: Kind, who: string, alias = who): string {
  if (kind === 'commit') return ''
  if (kind === 'owner') return `${glyph('owner')}<span class="who">${words.owner}</span>`
  return who && `${kind === 'program' ? glyph('program') : agentMark(who)}<span class="who">${esc(alias)}</span>`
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

function telegramSettings(): string {
  if (!telegram) return ''
  const { list, chosen, problem } = telegram
  const text = words.telegram
  const current = list.find((one) => one.id === chosen)
  const options = [{ id: '', name: text.off }, ...list]
  if (chosen && !current) options.push({ id: chosen, name: chosen })
  return `<p class="group">${text.label}</p>
    <label class="tune"><span>${text.bot}</span><select data-bot${pending ? ' disabled' : ''}>${options.map((one) =>
      `<option value="${esc(one.id)}"${one.id === chosen ? ' selected' : ''}>${esc(one.name)}</option>`).join('')}</select></label>
    ${problem || (!current?.ready && (chosen || !list.length)) ? `<p class="tuned bad">${esc(problem || text.connect)}</p>` : ''}
    ${chosen ? `<div class="tuned">${button('telegram-test', text.test)}${tested ? `<span>${text.sent}</span>` : ''}</div>` : ''}
    <p class="group telegram-note">${text.note}</p>`
}

function settings(): string {
  const languages = [['auto', words.asInOrca], ['en', 'English'], ['ru', 'Русский']]
  // Most projects have no packages, and then there is nothing to say about them.
  const own = packages && (packages.list.length || packages.unsynced)
    ? `<button type="button" class="item row" data-act="packages"><span class="name">${words.packages}</span><span class="at">${packages.unsynced ? words.packageChange.added : packages.list.length}</span></button>` : ''
  return `${own}<p class="group">${words.language}</p><div class="agents">${languages.map(([id, name]) =>
      `<button type="button" data-language="${id}" aria-pressed="${id === saved}"><span>${name}</span></button>`).join('')}</div>
    ${telegramSettings()}
    ${agents.list.length ? `<p class="group">${words.agent}</p><div class="agents">${agentRows()}</div>${tuningRows()}<p class="group">${words.agentNote}</p>` : ''}`
}

// ---- packages

function packageRow({ name, version, pinned, change, next }: Package): string {
  const about = change === 'updated' ? '' : change ? words.packageChange[change] : pinned ? words.pinned : ''
  return `<div class="package"${pinned ? ` title="${words.pinnedHint}"` : ''}><span class="name">${esc(name)}</span>${about && `<span class="quiet">${about}</span>`}<span class="version">${
    esc(version)}${next ? `<span class="then">→</span><b>${esc(next)}</b>` : ''}</span></div>`
}

function packageRows(): string {
  if (!packages) return blank([words.loading, ''])
  const { list, unsynced, checked, changed, dirty, queue } = packages
  if (unsynced && !checked) return blank(words.notSynced)
  if (!list.length) return blank(words.noPackages)
  const facts = [checked && !changed && words.upToDate, changed && queue && words.queueKeeps, dirty && words.commitThem]
  return list.map(packageRow).join('') + facts.filter(Boolean).map((one) => `<p class="group">${one}</p>`).join('')
}

function packageFoot(): string {
  if (!packages) return ''
  if (pending === 'packages-update') return button('packages-update', words.updating, true)
  if (packages.unsynced && !packages.checked) return button('packages-update', words.installAll, true)
  if (packages.changed) return button('packages-update', words.updateAll, true)
  return button('packages-check', pending === 'packages-check' ? words.checking : words.checkUpdates, !packages.checked)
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

// ---- who does the steps

const arrow = '<svg class="arrow" width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="m2 3.5 3 3 3-3"/></svg>'
const powers = ({ model, effort }: Pick<Hand, 'model' | 'effort'>) => [model, effort].filter(Boolean).join(' · ')
const postName = ({ steps, merge, operation }: Post): string =>
  [...steps, ...(merge ? [words.merging] : [])].join(', ') || operation.replace(/@\d+$/, '')
const isPicking = (operation: string, at: string) => picking?.operation === operation && picking.at === at

/** The agents for an operation. In a graph that is all, the model and the effort have their own screen. */
function chooser(operation: string, whole = false): string {
  const post = crew?.posts.find((one) => one.operation === operation)
  if (!crew || !post) return `<div class="chooser"><p class="quiet">${crew ? words.noCrew[0] : words.loading}</p></div>`
  const now = post.hands.length === 1 ? post.hands[0] : undefined
  const rows = crew.agents.map((one) => {
    const own = one.name === now?.name
    return `<button type="button" data-hand="${esc(one.name)}" aria-pressed="${own}">${agentMark(one.executor)}<span>${esc(one.name)}</span><small>${
      esc(powers(own ? now! : one))}${one.name === post.declared ? `<i>${words.asInProject}</i>` : ''}</small></button>`
  }).join('')
  const keep = crew.live
    ? `<label class="keep"><input type="checkbox" data-keep="${esc(operation)}"${post.kept ? ' checked' : ''}${post.choice ? '' : ' disabled'}>${words.keepAgent}</label>` : ''
  const more = whole ? (now ? powerRows(post, now) : '')
    : `<button type="button" class="link" data-act="crew-more">${words.tuneAgent}</button>`
  return `<div class="chooser" role="group" aria-label="${words.chooseAgent}"><div class="agents">${rows}</div>${whole ? more + keep : `<div class="under">${keep}${more}</div>`}</div>`
}

function powerRows(post: Post, now: Hand): string {
  const list = models.get(now.executor)
  if (!list) return `<p class="quiet">${words.readingModels}</p>`
  const declared = crew!.agents.find((one) => one.name === now.name)
  const model = list.find((one) => one.id === now.model) ?? (now.model ? undefined : list.find((one) => one.byDefault))
  const select = (name: 'model' | 'effort', label: string, known: { id: string; name: string }[]) => {
    const own = declared?.[name]
    const picked = post.choice?.[name] ?? ''
    // What the project names may be news to Orca, and the empty choice stands for it.
    const options = [...known.filter((one) => one.id !== own), ...(picked && picked !== own && !known.some((one) => one.id === picked) ? [{ id: picked, name: picked }] : [])]
    const plain = own ? known.find((one) => one.id === own)?.name ?? own : words.asInAgent
    return options.length ? `<label class="tune"><span>${label}</span><select data-power="${name}"${pending ? ' disabled' : ''}><option value="">${esc(plain)}</option>${options.map((one) =>
      `<option value="${esc(one.id)}"${one.id === picked ? ' selected' : ''}>${esc(one.name)}</option>`).join('')}</select></label>` : ''
  }
  return select('model', words.model, list) + select('effort', words.effort, model?.efforts ?? [])
}

function crewRows(): string {
  if (!crew) return blank([words.loading, ''])
  if (!crew.posts.length) return blank(words.noCrew)
  return `${crew.posts.map((post) => {
    const open = isPicking(post.operation, 'crew')
    const hands = post.hands.map((one) => `${agentMark(one.executor)}<span class="who">${esc(one.name)}</span>`).join('')
    return `<button type="button" class="task post" data-post="${esc(post.operation)}" data-at="crew" aria-expanded="${open}"><span class="name">${esc(postName(post))}</span><span class="hands">${hands}</span>${arrow}</button>${
      open ? chooser(post.operation, true) : ''}`
  }).join('')}<p class="group">${crew.live ? words.crewNow : words.crewNext}</p>`
}

const copyButton = () => icon('copy', copied ? 'tick' : 'copy', copied ? words.copied : mode.name === 'session' ? words.copyStep : words.copy)

// ---- parts of the screen

function head(): string {
  if (mode.name === 'file') return `<div class="title">${icon('leave', 'back', words.toQueue)}<h1>${esc(mode.file)}</h1></div>`
  if (mode.name === 'packages') return `<div class="title">${icon('settings', 'back', words.settings)}<h1>${words.packages}</h1></div>`
  if (mode.name === 'settings' || mode.name === 'crew') return `<div class="title">${icon('leave', 'back', words.toQueue)}<h1>${words[mode.name]}</h1></div>`
  if (mode.name === 'board' && view?.board) return boardHead(view.board)
  if (mode.name === 'flow') return `<div class="title">${icon('flow-back', 'back', words.back)}<h1>${esc(mode.open?.name ?? words.flows)}</h1></div>`
  if (!view) return ''
  if (view.kind === 'none') return `<div class="title">${logo}<h1>Autopilot</h1><span class="branch"></span>${icon('settings', 'settings', words.settings)}</div>`
  if (mode.name === 'runs') {
    return `<div class="title">${icon('runs-close', 'back', words.back)}<h1>${words.runs}</h1><span class="branch">${esc(view.project)}</span></div>`
  }

  const run = view.run
  if (mode.name === 'ask' && run?.question) {
    const { tour } = view
    if (!tour) return `<div class="title">${icon('leave', 'back', words.toQueue)}<h1>${esc(short(run.question.task))}</h1></div>`
    return `<div class="title">${icon('board', 'back', words.board)}<h1>${esc(view.project)}</h1><span class="branch">${esc(short(run.question.task))}</span>${
      tour.at && tour.of > 1 ? `<span class="turn">${words.partsOf(tour.at, tour.of)}</span>` : ''}</div>`
  }
  if (mode.name === 'session') return view.session ? sessionHead(view.session) : `<div class="title">${icon('leave', 'back', words.toQueue)}</div>`

  const control = run?.phase === 'running' ? 'pause' : run?.phase === 'paused' ? 'resume' : undefined
  const at = run?.finishedAt ?? run?.since
  const label = view.picked && at ? words.runOf(words.when(at, locale)) : view.branch
  const back = view.tour ? tourRow() : view.picked
    ? `<div class="back"><button type="button" data-act="runs">${words.toRuns}</button><button type="button" data-act="current">${words.toCurrent}</button></div>`
    : ''
  const title = `${back}<div class="title">${homeLogo()}<h1>${esc(view.project)}</h1><span class="branch">${esc(label)}</span>${
    view.runs && mode.name === 'run' && !view.picked ? icon('runs', 'runs', words.runs) : ''}${mode.name === 'run' && !view.picked ? icon('settings', 'settings', words.settings) : ''}${control ? icon(control, control, words[control]) : ''}</div>`
  if (!run || mode.name === 'add') return title

  const parts = run.direct
    ? run.open?.steps.map((step) => step.mark) ?? Array.from({ length: run.total }, (_, i) => (i < run.ready ? 'done' : 'wait'))
    : inOrder(run).map((task) => task.mark)
  const ready = run.phase === 'done' ? (run.direct ? words.finished : words.allDone)
    : (run.direct ? words.steps : words.done)(run.ready, run.total)
  const ticking = run.phase === 'running' && run.since
  const spent = ticking ? words.span(Date.now() - run.since!) : run.durationMs ? words.span(run.durationMs) : ''
  return `${title}
    <div class="totals"><span>${ready}</span><span${ticking ? ` data-total="${run.since}"` : ''}>${run.phase === 'stopped' && run.question ? words.asks : words.phase[run.phase] || spent}</span></div>
    <div class="segments${parts.length > 24 ? ' many' : ''}" aria-hidden="true">${parts.map((part) => `<i class="${part}"></i>`).join('')}</div>`
}

function sessionHead(one: Session): string {
  const many = one.attempts > 1
    ? `<div class="totals"><span>${words.attempt(one.attempt + 1, one.attempts)}${one.way ? ` · ${words.wayTaken[one.way]}` : ''}</span><span class="turns">${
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
  if (mode.name !== 'run') return ''
  const elsewhere = view?.elsewhere && !view.tour
    ? `<button type="button" class="task alert" data-act="board">${mark('ask')}<span class="name">${words.elsewhere}</span><span class="state hot">${view.elsewhere}</span></button>` : ''
  // It changes nothing now, so it takes one quiet line until the person wants to know more.
  const outdated = view?.outdated ? `<details class="outdated" data-key="outdated"><summary>${words.settingsChanged}</summary><p>${words.settingsKept}</p></details>` : ''
  return elsewhere + alerts() + refusal() + about(view?.run) + outdated
}

// ---- all projects

function boardHead({ needs, works, takes, calm }: Board): string {
  const parts: Mark[] = [...needs.map((one): Mark => (one.kind === 'question' || one.kind === 'approval' ? 'ask' : 'fail')),
    ...works.map((): Mark => 'run'), ...takes.map((): Mark => 'done'), ...calm.map((): Mark => 'wait')]
  return `<div class="title">${logo}<h1>${words.board}</h1><span class="branch"></span>${icon('settings', 'settings', words.settings)}</div>
    <div class="totals"><span${needs.length ? ' class="hot"' : ''}>${needs.length ? words.counted(words.needs, needs.length) : words.noNeeds}</span><span>${
      works.length ? words.counted(words.works, works.length) : '&nbsp;'}</span></div>
    <div class="segments${parts.length > 24 ? ' many' : ''}" aria-hidden="true">${parts.map((part) => `<i class="${part}"></i>`).join('')}</div>`
}

const spot = ({ name, branch }: { name: string; branch?: string }) => `<span class="name">${esc(name)}${branch ? ` <span class="quiet">${esc(branch)}</span>` : ''}</span>`
/** How long something waits. After a day the date says more. */
const waited = (since: number | undefined): string => since === undefined ? ''
  : Date.now() - since > 86_400_000 ? words.when(since, locale) : `<span data-total="${since}">${words.span(Date.now() - since)}</span>`

function boardRows({ needs, works, takes, calm: quiet }: Board): string {
  const item = (project: string, kind: Mark, key: string | undefined, body: string) =>
    `<button type="button" class="item${key ? ' need' : ''}" data-visit="${esc(project)}"${key ? ` data-need="${esc(key)}"` : ''}>${mark(kind)}${body}</button>`
  const needRow = (one: Need) => {
    const about = one.kind === 'retry' ? words.cutOne(one.step) : one.kind === 'approval' && !one.text ? words.accept : one.kind === 'stopped' ? words.haltedAt(one.ready, one.total)
      : one.kind === 'failure' ? `${words.stepFailed(one.step)}. ${firstLine(one.text)}` : one.text || words.asks
    return item(one.project, /^(failure|stopped)$/.test(one.kind) ? 'fail' : 'ask', one.key, `${spot(one)}<span class="at">${waited(one.since)}</span><span class="sub gist">${esc(about)}</span>`)
  }
  const workRow = (one: Work) => item(one.project, 'run', undefined,
    `${spot(one)}<span class="at">${one.since === undefined ? '' : `<span data-since="${one.since}">${clock(Date.now() - one.since)}</span>`}</span><span class="segments${one.marks.length > 24 ? ' many' : ''}" aria-hidden="true">${
      one.marks.map((part) => `<i class="${part}"></i>`).join('')}</span>${one.now ? `<span class="sub now"><span>${esc(one.now.task)} · ${stepName(one.now.kind, one.now.name)}</span>${
      one.now.kind === 'agent' || one.now.kind === 'merge' ? `<span title="${esc(one.now.who)}">${agentMark(one.now.who)}</span>` : ''}${one.now.more ? `<span>${words.moreNow(one.now.more)}</span>` : ''}</span>` : ''}`)
  const takeRow = (one: Take) => item(one.project, 'done', undefined, `${spot(one)}<span class="at">${changes(one)}</span>`)
  const calmRow = (one: Calm) => `<button type="button" class="item idle" data-visit="${esc(one.project)}">${spot(one)}<span class="at">${esc(calmState(one))}</span></button>`
  const group = <T>(label: string, some: T[], row: (one: T) => string) => (some.length ? `<p class="group">${label}</p>${some.map(row).join('')}` : '')

  const shown = quiet.slice(0, 2).map((one) => one.name)
  const fold = quiet.length > 2 ? `<button type="button" class="item fold" data-act="calm" aria-expanded="${calm}">${mark('wait')}<span class="name">${
    esc(calm ? words.projects(quiet.length) : words.andMore(shown, quiet.length - shown.length))}</span>${arrow}</button>` : ''
  return group(words.needs, needs, needRow) + group(words.works, works, workRow) + group(words.takes, takes, takeRow)
    + (quiet.length ? `<p class="group">${words.calm}</p>${fold}${calm || !fold ? quiet.map(calmRow).join('') : ''}` : '')
}

function calmState({ problem, phase, ready, total, merged, at }: Calm): string {
  if (problem) return words.broken
  if (!phase || !total) return words.noTasks
  if (phase === 'queued') return words.phase.queued
  if (phase === 'paused' || phase === 'stopping' || phase === 'stopped') return `${words.phase[phase]}, ${words.partsOf(ready!, total)}`
  return [phase === 'cancelled' ? words.phase.cancelled : merged ? words.inMain : words.finished, at && words.when(at, locale)].filter(Boolean).join(' · ')
}

/** The choice for this run did not work out, and the run would go on with the agent of the project. */
function refusal(): string {
  if (!view?.refused) return ''
  const { agent, operation, message } = view.refused
  return `<section class="card"><h2>${esc(words.refusedAgent(agent, operation.replace(/@\d+$/, '')))}</h2><p class="quiet">${esc(message)}</p><div class="actions">${button('crew', words.crew)}</div></section>`
}

/** Runs a failed step again. Another agent can take it over: the choice is right beside. */
function againButton({ again, step, operation, next }: NonNullable<Run['failure']>): string {
  if (!again) return ''
  if (!next || view?.starting) return driver('again', words.again)
  const other = words.changeAgent(step, next.name)
  return `<span class="split">${agentAct('again', words.again, next)}${operation
    ? `<button type="button" class="button" data-post="${esc(operation)}" data-at="card" aria-label="${esc(other)}" title="${esc(other)}" aria-expanded="${isPicking(operation, 'card')}">${arrow}</button>` : ''}</span>`
}
/** A button that calls an agent, with the mark of that agent. */
const agentAct = (act: string, label: string, { name, executor }: Pick<Hand, 'name' | 'executor'>, main = false) =>
  `<button type="button" class="button called${main ? ' main' : ''}" data-act="${act}"${pending ? ' disabled' : ''}>${pending === act ? words.starting : `${label}: ${agentMark(executor)}${esc(name)}`}</button>`

/**
 * What a new start costs, and how it can go. With a choice every way is a button of its own, so the
 * decision is one press.
 */
function againWays({ step, again, lost, wakes, next }: NonNullable<Run['failure']>): string {
  const ways = Array.isArray(again) ? again : []
  const cancel = button('cancel', words.cancel)
  const risk = [words.mayRepeat, wakes && words.alsoWakes].filter(Boolean).join(' ')
  const [only] = ways
  if (!next || !only?.mode) {
    const start = next ? agentAct('again-now', words.again, next, true) : button('again-now', words.again, true)
    return `<p class="quiet">${esc(words.confirmAgain(step))} ${risk}</p><div class="actions">${start}${cancel}</div>`
  }
  if (ways.length === 1) {
    // The card has already said that the session is gone.
    const why = only.mode === 'new' && !lost ? words.onlyNew(next.name) : `${words.wayHint[only.mode](next.name)}.`
    return `<p class="quiet">${esc(why)} ${risk}</p><div class="actions">${agentAct(`way-${only.mode}`, words.way[only.mode], next, true)}${cancel}</div>`
  }
  const row = ({ mode }: Way, index: number) => `<button type="button" class="way${index ? '' : ' main'}" data-act="way-${mode}"${pending ? ' disabled' : ''}>${
    glyph(mode === 'new' ? 'fresh' : 'same')}<span>${pending === `way-${mode}` ? words.starting : words.way[mode!]}<small>${esc(words.wayHint[mode!](next.name))}</small></span></button>`
  return `<div class="ways" role="group" aria-label="${esc(words.confirmAgain(step))}">${ways.map(row).join('')}</div><div class="terms"><p class="quiet">${risk}</p>${cancel}</div>`
}

/** Starts a driver. It takes a moment to show itself, and until then there is nothing to press. */
const driver = (act: string, label: string, main = false) =>
  view?.starting ? button(act, words.starting, main, true) : button(act, label, main)

function about(run: Run | undefined): string {
  if (!run) return ''
  if (run.question) {
    const { task, text, criteria, retry } = run.question
    const gist = retry ? words.cutOne(retry) : criteria ? words.accept : firstLine(text)
    return `<button type="button" class="task alert" data-act="ask">${mark('ask')}<span class="name">${esc(short(task))}<small class="gist">${esc(gist)}</small></span></button>`
  }
  if (run.failure && run.phase !== 'done' && run.phase !== 'cancelled') {
    const { task, step, reason, operation, again, lost, log } = run.failure
    const actions = confirming === 'again' && again ? againWays(run.failure)
      : `<div class="actions">${agentButton(words.explain, true)}${againButton(run.failure)}</div>${
        operation && isPicking(operation, 'card') ? chooser(operation) : ''}`
    return `<section class="card fail"><h2>${esc(words.stepFailed(step))}</h2><div class="where"><span>${esc(short(task))}</span>${
      log ? `<button type="button" class="link" data-act="diagnose">${words.diagnose}</button>` : ''}</div>${
      lost ? `<div class="md"><p>${words.lostSession}</p></div>` : reason && folded(reason, 'reason', words.readMore, 240)}${actions}</section>`
  }
  if (run.cut) {
    const steps = run.cut.map(({ task, step }) => [short(task), step].filter(Boolean).join(' '))
    return `<section class="card"><h2>${esc(capital(words.phase.stopped))}</h2><p class="quiet">${esc(words.wasCut(some(steps)))}</p><div class="actions">${driver('resume', words.resume, true)}</div></section>`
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
      ? `<p class="quiet">${esc(complete ? words.confirmMerge(branch) : words.confirmPart(branch))}</p><div class="actions">${button('merge-now', words.yesMerge, true)}${button('cancel', words.cancel)}</div>`
      : `<div class="actions">${button('review', words.review, true)}${obstacle ? '' : button('merge', words.merge(branch))}</div>${
        obstacle === 'branch' || obstacle === 'diverged'
          ? `<p class="quiet">${esc(obstacle === 'branch' ? words.otherBranch(branch) : words.errors.diverged)}</p>` : ''}`
    return `<section class="card"><h2>${esc(complete ? words.checked : obstacle === 'partial' ? words.partial : words.partDone)}</h2>
      <p>${changes(run.result)}</p>${actions}</section>`
  }
  return ''
}

const capital = (text: string) => text[0]!.toUpperCase() + text.slice(1)

function askText(ask: Question): string {
  const { criteria, subject = [], candidate, retry } = ask
  const section = (title: string, body: string) => `<section class="outcome"><h3>${title}</h3>${body}</section>`
  // Without the spec at hand the words of Autopilot name the criteria and the commands to read them.
  const accepts = criteria && subject.length > 0
  return `${retry ? `<div class="md"><p>${esc(words.cutOne(retry))}</p><p>${words.cutWhy}</p></div>` : accepts ? `<div class="md"><p>${words.accept}</p></div>${section(words.toCheck, criteria.text
      ? folded(criteria.text, 'criteria', words.readMore, 1_500) : `<p>${words.inSpec(criteria.numbers)}</p>`)}`
      : folded(ask.text, ask.id, words.readMore, 500)}
    ${candidate ? `<p class="quiet">${words.version} ${esc(candidate.version)} · ${changes(candidate)}</p><div class="actions">${button('look', words.look)}</div>` : ''}
    ${subject.length && !retry ? section(accepts ? words.documents : words.subject, subject.map((one) => outputRows([one], 'subject-')).join('')) : ''}
    ${ask.details ? `<details data-key="exact"><summary>${words.details}</summary><pre>${esc(ask.details)}</pre></details>` : ''}`
}

function askFoot(run: Run): string {
  const ask = run.question!
  const more = run.moreQuestions ? `<p class="quiet">${words.more(run.moreQuestions)}</p>` : ''
  return ask.kind === 'approval'
    ? `${more}<div class="actions">${button('approve', ask.retry ? words.again : words.approve, true)}${button('reject', ask.retry ? words.notAgain : words.reject)}${agentButton(words.discuss)}${copyButton()}</div>`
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

/** The agent of a step that has a call ahead. A press unfolds the others. */
function agentChip({ id, name, operation, kind, who, alias = who, next }: StepRow): string {
  const label = words.changeAgent(name || words.merging, next ? `${alias}, ${words.thenAgent(next.name)}` : alias)
  return `<button type="button" class="chip" data-post="${esc(operation!)}" data-at="${esc(id)}" aria-expanded="${isPicking(operation!, id)}" aria-label="${esc(label)}" title="${esc(label)}">${worker(kind, who, alias)}${
    next ? `<span class="then">→</span>${agentMark(next.executor)}` : ''}${arrow}</button>`
}

function stepRows(rows: StepRow[], asks: boolean): string {
  // One program behind every step is not news, and neither is a program named like its step.
  const programs = rows.filter((row) => row.kind === 'program')
  const same = programs.length > 1 && programs.every((row) => row.who === programs[0]!.who)
  const lanes = Math.max(...rows.map((row) => row.lane)) + 1
  return `<div class="steps" style="--rail:${lanes * 14 + 9}px"><svg width="${lanes * 14 + 10}" fill="none" stroke="var(--line)" stroke-width="1.5" aria-hidden="true"></svg>${rows.map((row) => {
    const press = row.log ? ` data-node="${esc(row.log)}"` : asks && row.mark === 'ask' ? ' data-act="ask"' : ''
    const tag = press ? 'button type="button"' : 'div'
    const name = `<span class="label">${stepName(row.kind, row.name)}</span>`
    const state = `<span class="time">${stepState(row)}</span>`
    // A button cannot hold another one, so the agent stands beside the button that opens the step.
    const line = row.operation
      ? `<div class="step both ${row.mark}" data-step>${press && `<button type="button" class="cover"${press} aria-label="${esc(row.name || words.merging)}"></button>`}${name}${agentChip(row)}${state}</div>`
      : `<${tag}${press} class="step ${row.mark}" data-step>${name}${row.kind === 'program' && (same || row.who === row.name) ? glyph('program', row.who) : worker(row.kind, row.who, row.alias)}${state}</${press ? 'button' : 'div'}>`
    return `${line}${row.operation && isPicking(row.operation, row.id) ? chooser(row.operation) : ''}${row.parts?.length ? partRows(row) : ''}${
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
  const rows = inOrder(run).map((task) => {
    const open = run.open?.task === task.id ? run.open : undefined
    const kind = `slot${task.free ? ' free' : ''}${dropping === task.id ? ' asks' : ''}${leaving === task.id ? ' leaving' : ''}`
    return `<div class="${kind}" data-slot="${esc(task.id)}"><button type="button" class="task" data-task="${esc(task.id)}" aria-expanded="${!!open}"${
      task.free ? ' aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Delete"' : ''}>${mark(task.mark)}${task.free ? grip() : ''}<span class="key" title="${esc(task.key)}">${esc(short(task.key))}</span><span class="name${open || task.now ? ' long' : ''}">${esc(task.name)}${
      task.now && !open ? now(task.now) : ''}</span>${open || task.now ? '' : `<span class="crew">${
      task.agents.map((who) => `<span title="${esc(who)}">${agentMark(who)}</span>`).join('')}</span>`}${state(task)}</button>${dropButton(task)}${
      open?.outputs.length ? `<section class="outcome"><h3>${words.outcome}</h3>${outputRows(open.outputs, 'out-')}</section>` : ''}${
      open?.steps.length ? stepRows(open.steps, !!run.question) : ''}</div>`
  }).join('')
  return `<div class="queue${run.tasks.some((task) => task.key) ? '' : ' plain'}">${rows}</div>`
}

// ---- the place of a task that has not started

const inOrder = (run: Run): Task[] => !order ? run.tasks : run.tasks.toSorted((a, b) => order!.indexOf(a.id) - order!.indexOf(b.id))

/** Under the pointer it takes the place of the mark. */
const grip = () => `<span class="grip" title="${words.dragHint}"><svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true">${
  [3.4, 7, 10.6].map((y) => `<circle cx="5" cy="${y}" r="1.1"/><circle cx="9" cy="${y}" r="1.1"/>`).join('')}</svg></span>`

/** The first press asks, so a slip of the hand removes nothing. */
function dropButton({ id, key, name, free }: Task): string {
  if (!free) return ''
  const held = free.holds.length ? words.held(free.holds.map(short)) : ''
  if (dropping === id && held) return `<span class="drop held" role="status">${esc(held)}</span>`
  if (dropping === id) return `<button type="button" class="drop yes" data-drop="${esc(id)}">${words.yesDrop}</button>`
  return `<button type="button" class="drop" data-drop="${esc(id)}" tabindex="-1" aria-label="${esc(`${words.drop}: ${key} ${name}`)}" title="${esc(held ? `${words.noDrop}: ${held}` : words.drop)}"><svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="m2.5 2.5 7 7M9.5 2.5l-7 7"/></svg></button>`
}

let moves: Promise<void> = Promise.resolve()
/** Puts a task in its new place at once and tells Autopilot. The next move does not wait for that. */
function place(id: string, to: number): void {
  const ids = inOrder(view!.run!).map((one) => one.id)
  if (ids[to] === id) return draw()
  const next = ids.filter((one) => one !== id)
  next.splice(to, 0, id)
  const input = { ...shown(), id, ...(next[to + 1] && { before: next[to + 1]! }) }
  order = next
  note = ''
  draw()
  moves = moves.then(async () => {
    const reply = await request('queue.move', input, slow).catch((error) => ({ ok: false as const, code: 'failed', message: error.message }))
    if (reply.ok) {
      // Somebody else may have changed the order too, and then the queue is right.
      setTimeout(() => {
        if (order !== next) return
        order = undefined
        draw()
      }, 1_500)
      return
    }
    note = explain(reply)
    order = undefined
    draw()
  })
}

async function drop(id: string): Promise<void> {
  if (dropping !== id) {
    dropping = id
    return draw()
  }
  dropping = ''
  leaving = id
  if (!(await ask('drop', () => request('queue.remove', { ...shown(), id }, slow)))) leaving = ''
  draw()
}

/** The same without a mouse. */
function arrangeByKey(event: KeyboardEvent, row: HTMLElement): void {
  const slot = row.closest<HTMLElement>('.slot.free')
  if (!slot || !row.matches('.task')) return
  const id = slot.dataset.slot!
  if (event.key === 'Delete' || event.key === 'Backspace') {
    dropping = id
    draw()
    document.querySelector<HTMLElement>(`button[data-drop="${CSS.escape(id)}"]`)?.focus()
  } else if (event.altKey && /^Arrow(Up|Down)$/.test(event.key)) {
    const slots = [...slot.parentElement!.children]
    const { first, last } = range(slots)
    const to = slots.indexOf(slot) + (event.key === 'ArrowUp' ? -1 : 1)
    if (to >= first && to <= last) glide($('list'), () => place(id, to))
  } else return
  event.preventDefault()
}

// ---- workflows beside the queue

/** Two projects may have workflows of one name, and the fields may change while the panel is open. */
const formOf = (flow: Flow) => JSON.stringify([view!.id, flow.name, flow.fields])
const given = (flow: Flow): Record<string, string> => {
  const known = answers.get(formOf(flow))
  if (known) return known
  const fresh = Object.fromEntries(flow.fields.map(({ name, kind, options }) => [name, kind === 'flag' ? 'false' : kind === 'choice' ? options![0]! : '']))
  answers.set(formOf(flow), fresh)
  return fresh
}
const isFilled = (flow: Flow) => flow.fields.every(({ name, optional }) => optional || given(flow)[name]!.trim())

function fieldRow({ name, kind, about, options, optional, min, max }: Field): string {
  const label = esc(about ?? name)
  const id = `data-field="${esc(name)}"`
  if (kind === 'flag') return `<label class="field flag"><input type="checkbox" ${id}><span>${label}</span></label>`
  const hint = kind === 'file' ? words.filePath : kind === 'list' ? words.eachLine
    : min !== undefined || max !== undefined ? words.range(min, max) : optional ? words.mayBeEmpty : ''
  const input = kind === 'choice' ? `<select ${id}>${options!.map((one) => `<option>${esc(one)}</option>`).join('')}</select>`
    : kind === 'number' ? `<input type="number" step="any" ${id}>`
    : kind === 'file' ? `<input type="text" spellcheck="false" ${id}>` : `<textarea rows="1" ${id}></textarea>`
  return `<label class="field"><span>${label}${hint && `<small>${hint}</small>`}</span>${input}</label>`
}

function givenRow({ name, kind, about }: Field, value: string): string {
  const text = kind === 'flag' ? (value === 'true' ? words.yes : words.no) : value.trim() || words.nothingGiven
  return `<dt>${esc(about ?? name)}</dt><dd>${esc(text)}</dd>`
}

function flowText({ flows, open, steps }: Extract<Mode, { name: 'flow' }>): string {
  if (!flows) return blank([words.loading, ''])
  if (!open) {
    return flows.length ? flows.map((one) =>
      `<button type="button" class="item flow" data-flow="${esc(one.name)}"><span class="name">${esc(one.name)}</span>${one.about ? `<span class="sub">${esc(one.about)}</span>` : ''}</button>`).join('')
      : blank(words.noFlows)
  }
  const about = open.about ? `<p class="about">${esc(open.about)}</p>` : ''
  if (open.command) return `${about}<p class="about quiet">${words.inTerminal}</p><pre class="shell">${esc(open.command)}</pre>`
  if (steps) {
    const values = given(open)
    return `${about}${open.fields.length ? `<dl class="given">${open.fields.map((one) => givenRow(one, values[one.name]!)).join('')}</dl>` : ''}
      <p class="group">${words.flowSteps}</p>${stepRows(steps, false)}`
  }
  return open.fields.length ? `${about}<div class="fields">${open.fields.map(fieldRow).join('')}</div>` : blank([words.loading, ''])
}

function flowFoot({ open, steps }: Extract<Mode, { name: 'flow' }>): string {
  if (!open) return ''
  if (open.command) return button('flow-copy', copied ? words.copied : words.copyCommand, true)
  if (steps) return button('flow-start', pending === 'flow-start' ? words.starting : words.launch, true) + (open.fields.length ? button('flow-back', words.change) : '')
  return open.fields.length ? button('flow-next', words.next, true, !isFilled(open)) : ''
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
  if (state.sources && !state.sources.length) return blank(words.noSources, button('flows', words.flows))
  const from = (state.sources?.length ?? 0) > 1 ? `<div class="sources" role="group" aria-label="${words.sources}">${state.sources!.map((one) =>
    `<button type="button" data-source="${esc(one)}" aria-pressed="${one === state.source}">${esc(one)}</button>`).join('')}</div>` : ''
  if (!state.items.length) return from + blank([words.nothing, ''])
  return `${from || `<p class="group">${words.choose}</p>`}${state.items.map((item) => `<label class="pick"><input type="checkbox" data-pick="${esc(item.key)}"${
    state.picked.has(item.key) ? ' checked' : ''}${item.problem ? ' disabled' : ''}>${item.number ? `<span class="key">${esc(item.number)}</span>` : ''}<span class="name">${esc(item.title)}${
    item.problem || item.references.length ? `<small>${esc(item.problem ?? words.after(item.references))}</small>` : ''}</span></label>`).join('')}`
}

function list(): string {
  if (mode.name === 'settings') return settings()
  if (mode.name === 'crew') return crewRows()
  if (mode.name === 'packages') return packageRows()
  if (mode.name === 'file') return fileText(mode)
  if (!view) return blank([words.loading, ''])
  if (mode.name === 'board') return view.board ? boardRows(view.board) : blank([words.loading, ''])
  if (mode.name === 'add') return picker(mode)
  if (mode.name === 'flow') return flowText(mode)
  if (mode.name === 'ask' && view.run?.question) return askText(view.run.question)
  if (mode.name === 'runs') return view.rows ? runRows(view.rows) : blank([words.loading, ''])
  if (view.kind === 'problem') {
    const { code, message } = view.problem!
    const known = { missing: words.missing, outdated: words.outdated, tooNew: words.tooNew }[code]
    return blank(known ?? [words.broken, message], code === 'missing' ? guide(words.toInstall, true) : '')
  }
  if (view.kind === 'none') return blank(words.noProject, view.projects ? button('board', words.board, true) + guide(words.toSetUp) : guide(words.toSetUp, true))
  if (view.kind === 'reading') return blank([words.loading, ''])
  if (!view.run || isLeft(view)) {
    // What waits to be taken comes before new tasks.
    const { result } = view.run ?? {}
    return blank(words.empty, button('add', words.add, !result || result.merged) + button('flows', words.flows))
  }
  return taskRows(view.run)
}

const isOver = (run: Run) => run.phase === 'done' || run.phase === 'cancelled'
/** The queue was cancelled, and only the card with what it has finished is still of use. */
const isLeft = ({ run, picked }: View) => run?.phase === 'cancelled' && !picked
const canStop = (run: Run) => run.live && /^(running|paused)$/.test(run.phase)

function menuRows(run: Run): string {
  const item = (act: string, label: string, hint: string) => `<button type="button" data-act="${act}"><span>${label}<small>${hint}</small></span></button>`
  return `<div class="menu" role="group" aria-label="${words.rest}">${item('flows', words.flows, words.flowsHint)}${
    canStop(run) ? item('stop', words.stop, words.stopHint) : ''}${isOver(run) || run.phase === 'stopping' ? '' : item('abort', words.abort, words.abortHint)}</div>`
}

/** What follows from a stop or a cancellation, before the person decides. */
function sure(run: Run): string {
  const busy = run.tasks.flatMap(({ key, now }) => now ? [short([run.direct ? '' : key, plainStep(now.kind, now.name)].filter(Boolean).join(' '))] : [])
  if (confirming === 'stop') {
    const running = run.phase === 'running'
    return `<div class="sure"><h2>${words.confirmStop}</h2><p>${esc(busy.length ? words.willCut(some(busy)) : words.nothingCut)}${
      busy.length && running ? ` ${words.pauseHint}` : ''}</p><div class="actions">${button('stop-now', words.stopNow, true)}${
      busy.length && running ? button('pause', words.pause) : ''}${button('cancel', words.cancel)}</div></div>`
  }
  const facts = [words.abortEnds, busy.length && words.abortCuts, !run.direct && run.ready && words.abortKeeps, !run.direct && run.ready < run.total && words.abortFrees(run.ready > 0)]
  return `<div class="sure"><h2>${words.confirmAbort}</h2><p>${facts.filter(Boolean).join(' ')}</p><div class="actions">${
    button('abort-now', words.abort, 'danger')}${button('cancel', words.keepRun)}</div></div>`
}

function foot(): string {
  if (mode.name === 'add') {
    return mode.added
      ? button('add-now', words.confirmAdd, true) + button('add-again', words.cancel)
      : button('add-next', words.next, true, !mode.picked.size) + button('back', words.back)
  }
  if (mode.name === 'flow') return flowFoot(mode)
  if (mode.name === 'ask' && view?.run?.question) return askFoot(view.run)
  if (mode.name === 'file') return mode.bytes && orca.files ? button('save', words.save) : ''
  if (mode.name === 'settings' || mode.name === 'crew') return ''
  if (mode.name === 'packages') return packageFoot()
  if (mode.name === 'session') return view?.session ? agentButton(words.askStep) + copyButton() : ''
  if (mode.name === 'runs' || mode.name === 'board') return ''
  if (!view?.run || isLeft(view)) return view?.run || view?.kind === 'empty' ? button('crew', words.crew) : ''
  if (view.picked && /^(done|cancelled)$/.test(view.run.phase)) return button('screen', words.screen) + agentButton(words.discuss) + copyButton()
  if (confirming === 'stop' || confirming === 'abort') return sure(view.run)
  const agent = agents.list.find((one) => one.id === agents.chosen)
  // A question and a failure bring this button with them.
  const discuss = agent && !view.run.question && !view.run.failure && view.run.phase !== 'queued'
    ? icon('discuss', 'chat', `${words.discuss}: ${agent.name}`) : ''
  const more = `<button type="button" class="icon" data-act="more" aria-label="${words.rest}" title="${words.rest}" aria-expanded="${menu}"${pending ? ' disabled' : ''}>${glyph('more')}</button>`
  return `${menu ? menuRows(view.run) : ''}${button('screen', words.screen)}${view.picked ? '' : button('add', words.addShort)}${button('crew', words.crew)}<span class="end">${discuss}${copyButton()}${more}</span>`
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
  for (const one of root.querySelectorAll<HTMLInputElement>('[data-field]')) {
    const value = mode.name === 'flow' && mode.open ? given(mode.open)[one.dataset.field!]! : ''
    if (one.type === 'checkbox') one.checked = value === 'true'
    else one.value = value
  }
  if (!key) return
  const next = root.querySelector<HTMLElement>(`[data-${key[0]}="${CSS.escape(key[1]!)}"]`)
  next?.focus()
  if (caret && next instanceof HTMLTextAreaElement) next.setSelectionRange(caret[0]!, caret[1]!)
}

// The rows may wrap, so the rail takes their real positions.
function rail(): void {
  const rows = mode.name === 'flow' ? mode.steps : view?.run?.open?.steps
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

// Behind the title it is the last workshop. A higher header shows more of the shaft above it.
const stage = scene($('scene') as HTMLCanvasElement, (width, height) => ({ x: 1097 - width / .39, y: 915 - height / .39, scale: .39 }))
// A screen without tasks has room for the whole factory. A wide one shows more of its last conveyor.
const plant = scene($('plant') as HTMLCanvasElement, (width, height) => {
  // The name of a project may be long, so there the first workshop starts below it.
  const title = view?.kind === 'none' ? 0 : $('head').offsetHeight
  const scale = Math.min(.75, width / 770, title ? (height - title) / 790 : Infinity)
  return { x: Math.min(56, 1200 - width / scale), y: 886 - height / scale, scale }
})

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
  if (!moment || !view?.run || still.matches || performance.now() - moment.at > LAST) return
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

const queue = sorting($('list'), document.querySelector('main')!, place)

let welcomed = false
function draw(): void {
  document.body.dataset.mode = mode.name
  // Over all projects the workshop works while any of them does.
  const works = view?.board ? view.board.works.length > 0 : view?.run?.phase === 'running'
  const calls = view?.board ? view.board.needs.length > 0 : !!view?.run?.question
  document.body.dataset.phase = view?.board ? (works ? 'running' : 'done') : view?.run?.phase ?? ''
  document.body.toggleAttribute('data-asks', calls)
  document.body.toggleAttribute('data-scene', (mode.name === 'run' && !!view?.run) || (mode.name === 'board' && !!view?.board))
  stage.set({ works, calls })
  const starts = mode.name === 'run' && /^(none|empty|problem)$/.test(view?.kind ?? '')
  const start = starts ? `${view!.kind}${view!.tour ? ' back' : ''}` : ''
  const other = start !== (document.body.dataset.start ?? '')
  if (starts) document.body.dataset.start = start
  else delete document.body.dataset.start
  patch('head', head())
  patch('card', card())
  if (mode.name === 'session') drawSession(view?.session)
  // The rows stay while one of them is in the hand.
  else if (!queue.active()) patch('list', list())
  patch('foot', foot())
  if (starts && other) {
    // The light goes on once. Later the factory only shows that it is alive.
    if (!welcomed) plant.light()
    if (!welcomed) plant.cheer()
    plant.play(welcomed ? 4 : 10)
    welcomed = true
  }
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
  // The run may have come to its end while the person was thinking.
  if ((confirming === 'stop' && !(next.run && canStop(next.run))) || (confirming === 'abort' && (!next.run || isOver(next.run)))) confirming = ''
  // The agents belong to a run, and once it is over to the next ones.
  const other = eraOf(next) !== eraOf(view)
  if (other) [crew, picking] = [undefined, undefined]
  // The list of tasks to add belongs to the project it was read from.
  if (next.id !== view?.id || !!next.board !== !!view?.board) mode = { name: next.board ? 'board' : 'run' }
  if ((mode.name === 'ask' && !next.run?.question) || (mode.name === 'session' && !next.run)) mode = { name: 'run' }
  if (termsOf(next) !== termsOf(view)) offeredAt = performance.now()
  if (confirming === 'again' && !next.run?.failure?.again) confirming = ''
  arranged(next.run)
  notice(next)
  view = next
  draw()
  if (other && mode.name === 'crew') void readCrew()
}
/** What the person is doing with the order has to fit what has become of the queue. */
function arranged(run: Run | undefined): void {
  const ids = run?.id === view?.run?.id ? run?.tasks.map((one) => one.id) ?? [] : []
  if (order && (order.length !== ids.length || order.join() === ids.join() || !ids.every((id) => order!.includes(id)))) order = undefined
  const waits = (id: string) => ids.includes(id) && !!run!.tasks.find((one) => one.id === id)!.free
  if (!waits(leaving)) leaving = ''
  if (!waits(dropping)) dropping = ''
  const held = document.querySelector<HTMLElement>('.lifted')?.dataset.slot
  if (held !== undefined && !waits(held)) queue.cancel()
}
const eraOf = (one: View | undefined): string => [one?.id, one?.run?.id, /^(done|cancelled)$/.test(one?.run?.phase ?? '')].join()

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
const shown = () => {
  const run = view!.run?.id ?? view!.queue
  return { project: view!.id!, ...(run && { run }) }
}

async function press(name: string): Promise<void> {
  const question = view?.run?.question
  // Once it is settled, it is on the way no more.
  const tour = !!view?.tour?.at
  if (name !== 'more') menu = false
  switch (name) {
    case 'answer': {
      const text = drafts.get(question!.id)?.trim()
      if (!text) return document.querySelector<HTMLElement>('[data-draft]')?.focus()
      if (!(await ask(name, () => request('run.answer', { ...shown(), question: question!.id, text })))) return
      drafts.delete(question!.id)
      return onward(tour)
    }
    case 'approve':
    case 'reject':
      if (await ask(name, () => request('run.decide', { ...shown(), question: question!.id, approve: name === 'approve' }))) await onward(tour)
      return
    case 'board': return go(() => request('board.open', { open: true }, slow))
    case 'visit': return void (await request('project.open', { id: view!.id! }))
    case 'calm':
      calm = !calm
      return draw()
    case 'more':
      menu = !menu
      return draw()
    case 'pause':
      confirming = ''
      return void (await ask(name, () => request('run.pause', shown())))
    case 'resume': {
      const again = view!.run!.cut?.map((one) => one.request)
      if (await ask(name, () => request('run.continue', { ...shown(), ...(again && { again }) }))) await onward(tour)
      return
    }
    case 'stop':
    case 'abort':
      confirming = name
      return draw()
    case 'stop-now':
    case 'abort-now':
      // An agent may need a moment to let go.
      await ask(name, () => request(name === 'stop-now' ? 'run.stop' : 'run.cancel', shown(), slow))
      confirming = ''
      return draw()
    case 'flows': {
      const state: Extract<Mode, { name: 'flow' }> = { name: 'flow' }
      mode = state
      const reply = await ask(name, () => request('flows.list', { project: view!.id! }, slow))
      if (reply && 'flows' in reply) state.flows = reply.flows
      else if (mode === state) mode = { name: 'run' }
      return draw()
    }
    case 'flow-next': return planFlow()
    case 'flow-start': {
      if (mode.name !== 'flow') return
      const { open } = mode
      const input = { project: view!.id!, name: open!.name, values: given(open!) }
      if (!(await ask(name, () => request('flow.start', input, slow)))) return
      answers.delete(formOf(open!))
      mode = { name: 'run' }
      draw()
      return document.querySelector('main')!.scrollTo(0, 0)
    }
    case 'flow-back':
      if (mode.name !== 'flow') return
      note = ''
      if (mode.steps && mode.open!.fields.length) mode.steps = undefined
      else if (mode.open) mode = { name: 'flow', flows: mode.flows }
      else mode = { name: 'run' }
      return draw()
    case 'flow-copy':
      if (mode.name === 'flow') await toClipboard(mode.open!.command!)
      return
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
    case 'crew':
      mode = { name: 'crew' }
      picking = undefined
      return void readCrew()
    case 'crew-more':
      mode = { name: 'crew' }
      picking &&= { ...picking, at: 'crew' }
      document.querySelector('main')!.scrollTo(0, 0)
      return void readCrew()
    case 'telegram-test': {
      tested = !!(await ask(name, () => request('bots.test', undefined, slow)))
      if (tested) telegram = await request('bots.get').catch(() => telegram)
      return draw()
    }
    case 'settings':
      note = ''
      tested = false
      void request('bots.get').then((value) => {
        telegram = value
        if (mode.name === 'settings') draw()
      }).catch((error) => {
        if (mode.name === 'settings') {
          note = String(error.message)
          draw()
        }
      })
      mode = { name: 'settings' }
      draw()
      if (!view?.board && view?.id) void readPackages()
      agents = await request('agents.get').catch(() => agents)
      draw()
      return void readTuning()
    case 'packages':
      mode = { name: 'packages' }
      return draw()
    case 'packages-check':
    case 'packages-update': {
      const what = name === 'packages-check' ? 'packages.check' : 'packages.update'
      const reply = await ask(name, () => request(what, { project: view!.id! }, { timeoutMs: 120_000 }))
      if (reply && 'list' in reply) packages = reply
      return draw()
    }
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
      mode = { name: view?.board ? 'board' : 'run' }
      choosing = false
      picking = undefined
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
      const merged = await ask(name, () => request('result.merge', shown()))
      confirming = ''
      draw()
      // A folder opened for the review still has to go, and that is offered here.
      if (merged && view?.tour && !view.run?.result?.folder) await go(() => request('board.open', { open: true }, slow))
      return
    case 'again':
      confirming = 'again'
      picking = undefined
      offeredAt = performance.now()
      note = ''
      return draw()
    case 'again-now':
    case 'way-continue':
    case 'way-new': {
      const { node, again } = view!.run!.failure!
      if (performance.now() - offeredAt < SETTLE) return
      const way = Array.isArray(again) ? again.find((one) => name === `way-${one.mode}`) ?? again[0] : undefined
      // After a refusal the ways stay on screen: Autopilot has read them anew, and the person decides again.
      if (!(await ask(name, () => request('run.again', { ...shown(), node, ...(way && { token: way.token }) })))) return
      confirming = ''
      draw()
      return onward(tour)
    }
    case 'diagnose': return openSession()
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
    case 'add': return readItems(taken.get(view!.id!))
    case 'add-next': {
      if (mode.name !== 'add') return
      const state = mode
      const keys = state.items!.filter((item) => state.picked.has(item.key)).map((item) => item.key)
      const reply = await ask(name, () => request('queue.preview', { ...shown(), keys, ...(state.source && { source: state.source }) }, slow))
      if (reply && 'added' in reply) state.added = reply.added
      return draw()
    }
    case 'add-now': {
      if (mode.name !== 'add') return
      const { picked, items, source } = mode
      const keys = items!.filter((item) => picked.has(item.key)).map((item) => item.key)
      if (await ask(name, () => request('queue.add', { ...shown(), keys, ...(source && { source }) }, slow))) mode = { name: 'run' }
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

/** Turns the panel to all projects or to one of them. */
async function go(work: () => Promise<View | { ok: false; code: string; message: string }>): Promise<void> {
  if (pending) return
  const next = await ask('go', work)
  if (!next || 'ok' in next) return
  show(next)
  if (next.tour?.at && next.run?.question) mode = { name: 'ask' }
  draw()
  document.querySelector('main')!.scrollTo(0, 0)
}
/** From the board one settles things in a row. */
const onward = async (tour: boolean): Promise<void> => (tour ? go(() => request('board.next', undefined, slow)) : undefined)

/**
 * When the ways to run a step again came on screen or changed. The second half of a double press, or a
 * press meant for what stood there before, is no choice.
 */
let offeredAt = 0
const SETTLE = 500
const termsOf = (one: View | undefined) => JSON.stringify([one?.run?.id, one?.run?.failure], (key, value) => (key === 'token' ? undefined : value))

async function copy(): Promise<void> {
  const node = mode.name === 'session' ? view!.session!.node : undefined
  const reply = await ask('copy', () => request('run.brief', { ...shown(), ...(node && { node }) }))
  if (reply && 'text' in reply) await toClipboard(reply.text)
}

async function toClipboard(text: string): Promise<void> {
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

function openFlow(name: string): void {
  if (mode.name !== 'flow' || pending) return
  mode.open = mode.flows!.find((one) => one.name === name)
  draw()
  document.querySelector('main')!.scrollTo(0, 0)
  // Without anything to ask, the steps are what is left to see.
  if (!mode.open!.fields.length && !mode.open!.command) void planFlow()
  else document.querySelector<HTMLElement>('[data-field]')?.focus()
}

/** Autopilot checks what the person has entered and says which steps will follow. */
async function planFlow(): Promise<void> {
  if (mode.name !== 'flow' || !mode.open || (mode.open.fields.length && !isFilled(mode.open))) return
  const state = mode
  const open = mode.open
  const reply = await ask('flow-next', () => request('flow.plan', { project: view!.id!, name: open.name, values: given(open) }, slow))
  if (mode !== state || state.open !== open) return
  if (reply && 'steps' in reply) state.steps = reply.steps
  // The reason is on screen, and without fields there is nothing to correct here.
  else if (!open.fields.length) state.open = undefined
  // Autopilot names the input it refuses: "… input.discount: expected integer, constraint maximum = 90, expected --input …".
  const [, name, why] = /input\.([\w-]+): (?:.*?constraint )?(.*?)(?:, expected --input|$)/.exec(note) ?? []
  const field = open.fields.find((one) => one.name === name)
  if (field) note = words.badField(field.about ?? field.name, why!)
  draw()
  if (field) document.querySelector<HTMLElement>(`[data-field="${CSS.escape(field.name)}"]`)?.focus()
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

async function readPackages(): Promise<void> {
  const project = view!.id!
  packages = undefined
  const reply = await request('packages.get', { project }, slow).catch(() => undefined)
  // Without an answer the settings simply do not name them.
  if (view?.id !== project || !reply || 'ok' in reply) return
  packages = reply
  draw()
}

/** The free tasks of one source. Every one of them has its own list and its own picks. */
async function readItems(source: string | undefined): Promise<void> {
  const sources = mode.name === 'add' ? mode.sources : undefined
  const state: Extract<Mode, { name: 'add' }> = { name: 'add', picked: new Set(), ...(source !== undefined && { source }), ...(sources && { sources }) }
  mode = state
  const reply = await ask('add', () => request('queue.items', { ...shown(), ...(source !== undefined && { source }) }, slow))
  if (mode !== state) return
  if (reply && 'items' in reply) {
    Object.assign(state, { items: reply.items, sources: reply.sources, source: reply.source })
    if (reply.source !== undefined) taken.set(view!.id!, reply.source)
  } else mode = { name: 'run' }
  draw()
}

async function readCrew(): Promise<void> {
  draw()
  const reply = await request('crew.get', shown(), slow).catch((error) => ({ ok: false as const, code: 'failed', message: error.message }))
  if ('ok' in reply) {
    note = explain(reply)
    picking = undefined
    if (mode.name === 'crew') mode = { name: 'run' }
  } else crew = reply
  draw()
  if (mode.name === 'crew') void readModels()
}

/** The models of the agent that is unfolded on the screen of agents. */
async function readModels(): Promise<void> {
  const hand = crew?.posts.find((one) => one.operation === picking?.operation)?.hands[0]
  if (!hand || models.has(hand.executor)) return
  models.set(hand.executor, await request('crew.models', { executor: hand.executor }, slow).catch(() => []))
  draw()
}

function openPost(operation: string, at: string): void {
  picking = isPicking(operation, at) ? undefined : { operation, at }
  if (at !== 'crew') return picking ? void readCrew() : draw()
  draw()
  void readModels()
}

async function assign(operation: string, choice: Choice): Promise<void> {
  const post = crew?.posts.find((one) => one.operation === operation)
  if (!post || pending) return
  const reply = await ask('assign', () => request('crew.choose', { ...shown(), operation, choice, keep: post.kept }, slow))
  if (reply && 'posts' in reply) crew = reply
  draw()
  if (mode.name === 'crew') void readModels()
}

async function keepAgent(operation: string, keep: boolean): Promise<void> {
  const reply = await ask('keep', () => request('crew.keep', { ...shown(), operation, keep }, slow))
  if (reply && 'posts' in reply) crew = reply
  // A refusal gives the box its old state back.
  drawn.clear()
  draw()
}

/** Without a node it is the attempt that has failed. */
async function openSession(node?: string): Promise<void> {
  mode = { name: 'session' }
  if (view) view.session = undefined
  choosing = false
  draw()
  const reply = await request('session.open', { ...shown(), ...(node !== undefined && { node }) }).catch((error) => ({ ok: false as const, code: 'failed', message: error.message }))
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
  if (menu && !(event.target as Element).closest('.menu, [data-act=more]')) {
    menu = false
    draw()
  }
  if (!target) return
  const { drop: away, source, flow, act, task, run, node, agent, language: pick, file, wide: group, post, at, hand, visit, need } = target.dataset
  if (visit) void go(() => request('board.visit', { project: visit, ...(need && { need }) }, slow))
  if (away) void drop(away)
  if (source && target.getAttribute('aria-pressed') !== 'true') void readItems(source)
  if (flow) openFlow(flow)
  if (post) openPost(post, at!)
  if (hand && target.getAttribute('aria-pressed') !== 'true') void assign(picking!.operation, { agent: hand })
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
})
document.addEventListener('input', (event) => {
  const target = event.target
  if (target instanceof HTMLTextAreaElement && target.dataset.draft) drafts.set(target.dataset.draft, target.value)
  const field = (target as HTMLInputElement).dataset.field
  if (field && mode.name === 'flow') {
    const { type, checked, value } = target as HTMLInputElement
    given(mode.open!)[field] = type === 'checkbox' ? String(checked) : value
    patch('foot', foot())
  }
  if (target instanceof HTMLInputElement && target.dataset.pick && mode.name === 'add') {
    if (target.checked) mode.picked.add(target.dataset.pick)
    else mode.picked.delete(target.dataset.pick)
    patch('foot', foot())
  }
})
document.addEventListener('change', (event) => {
  const target = event.target
  if (target instanceof HTMLSelectElement && target.hasAttribute('data-bot')) {
    const id = target.value
    tested = false
    void ask('telegram', () => request('bots.choose', { id })).then((value) => {
      if (value) telegram = id ? value : { chosen: '', list: telegram?.list ?? [] }
      draw()
    })
    return
  }
  if (target instanceof HTMLInputElement && target.dataset.keep) return void keepAgent(target.dataset.keep, target.checked)
  if (target instanceof HTMLSelectElement && target.dataset.power) {
    const { agent, model, effort } = crew!.posts.find((one) => one.operation === picking!.operation)!.choice!
    const next: Choice = { agent }
    if (target.dataset.power === 'effort') Object.assign(next, model && { model }, target.value && { effort: target.value })
    else if (target.value) {
      next.model = target.value
      // Another model may not know the effort the agent would start with.
      const hand = crew!.agents.find((one) => one.name === agent)
      const efforts = models.get(hand?.executor ?? '')?.find((one) => one.id === next.model)?.efforts ?? []
      const wanted = effort ?? hand?.effort
      const fits = !wanted || !efforts.length || efforts.some((one) => one.id === wanted)
      if (!fits) next.effort = efforts.at(-1)!.id
      else if (effort) next.effort = effort
    }
    return void assign(picking!.operation, next)
  }
  if (!(target instanceof HTMLSelectElement) || !tuning) return
  const { model, effort } = tuning
  // Back to the model of the agent also drops the effort: Orca takes no effort without a model.
  void readTuning(target.dataset.tune === 'effort' ? { model, effort: target.value }
    : target.value ? { model: target.value, effort } : {})
})
document.addEventListener('pointerover', (event) => {
  // Once the row is drawn again, the browser reports the list around it for a moment.
  const row = dropping && document.querySelector('.slot.asks')
  if (!row || row.contains(event.target as Element) || (event.target as Element).contains(row)) return
  dropping = ''
  draw()
})
// A ring around what was pressed with the mouse only gets in the way.
document.addEventListener('pointerdown', () => document.body.removeAttribute('data-keys'), { capture: true })
document.addEventListener('keydown', (event) => {
  if (/^(Tab|Arrow\w+)$/.test(event.key)) document.body.setAttribute('data-keys', '')
  arrangeByKey(event, event.target as HTMLElement)
  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && (event.target as HTMLElement).dataset.draft) void press('answer')
  // A line ends with Enter, a longer text with the same keys as an answer.
  const field = (event.target as HTMLElement).dataset.field && !event.isComposing
  if (field && event.key === 'Enter' && (event.metaKey || event.ctrlKey || event.target instanceof HTMLInputElement)) void press('flow-next')
  if (event.key !== 'Escape' || event.defaultPrevented) return
  if (queue.active()) queue.cancel()
  else if (dropping) {
    dropping = ''
    draw()
  } else if (menu) {
    menu = false
    draw()
  } else if (choosing) {
    choosing = false
    draw()
  } else if (picking) {
    picking = undefined
    draw()
  } else if (confirming && mode.name === 'run') void press('cancel')
  else if (mode.name === 'runs') void press('runs-close')
  else if (mode.name === 'add') void press('back')
  else if (mode.name === 'flow') void press('flow-back')
  else if (mode.name === 'packages') void press('settings')
  // Back through the board to the project that is open in Orca, if it has Autopilot.
  else if (mode.name === 'board') void go(() => request('board.open', { open: false }))
  else if (view?.tour && /^(run|ask)$/.test(mode.name)) void press('board')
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
