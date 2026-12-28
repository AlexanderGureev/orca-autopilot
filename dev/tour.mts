// Walks the demo queue through the panel the way a person does and saves a picture of each state.
//   node dev/tour.mts queue|question|return|accept|approval|history|session|settings|crew|board|start|failure|missing|flow|conflict|killed|readme
import { execFile, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { chromium, type Page } from 'playwright-core'
import { speak } from '../src/text.ts'

const run = promisify(execFile)
const route = process.argv[2] ?? 'question'
const locale = process.env.LOCALE ?? 'en'
const words = speak(locale)
const root = resolve(import.meta.dirname, '..')
const shots = join(root, 'dev/shots')
mkdirSync(shots, { recursive: true })
Object.assign(process.env, {
  DEMO_ROOT: join('/tmp/orca-autopilot-tour', `${route}-${locale}`),
  DEMO_PACE: /^(question|queue|session|flow|readme|crew)$/.test(route) ? '0.4' : '0.12',
  ...(route === 'failure' && { DEMO_FAIL: 'impl' }),
  ...(route === 'readme' && { DEMO_LANG: locale }),
  ...(route === 'missing' && { AP: '/nowhere/ap' }),
  ...(route === 'start' && { DEMO_BARE: '1' })
})
const tasks = { question: ['012', '013'], return: ['011'], failure: ['013'], missing: ['013'], start: ['010', '013'], accept: ['010'], approval: ['015'], history: ['010'], session: ['013'], settings: ['013'], flow: ['013'], crew: ['010', '013'], board: ['013'], conflict: ['016', '017'], killed: ['013'], queue: ['010', '011', '012', '013', '014'], readme: ['010', '011', '012', '013', '014'] }[route]!
rmSync(process.env.DEMO_ROOT!, { recursive: true, force: true })
execFileSync(join(root, 'demo/reset'), ['--force', ...tasks])
if (route === 'start') {
  // A shop whose state is gone has never had a run.
  const DEMO_ROOT = join(process.env.DEMO_ROOT!, 'llm-aggregator')
  execFileSync(join(root, 'demo/reset'), ['--force', '010'], { env: { ...process.env, DEMO_ROOT } })
  rmSync(join(DEMO_ROOT, 'home/.local'), { recursive: true })
  process.env.DEMO_MORE = 'llm-aggregator'
}
if (route === 'board') {
  const more = { clinic: ['012'], billing: ['013'], atlas: ['010', '013', '016'], docs: ['010'], wiki: ['010'] }
  process.env.DEMO_MORE = Object.keys(more).join(' ')
  await Promise.all(Object.entries(more).map(async ([name, tasks]) => {
    const DEMO_ROOT = join(process.env.DEMO_ROOT!, name)
    await run(join(root, 'demo/reset'), ['--force', ...tasks], { env: { ...process.env, DEMO_ROOT, DEMO_FAIL: name === 'billing' ? 'impl' : '', DEMO_PACE: name === 'atlas' ? '3' : '0.1' } })
    const ap = (...args: string[]) => run(join(root, 'demo/ap'), [...args, '--json'], { cwd: join(DEMO_ROOT, 'shop') }).catch(() => {})
    // A run lives on without this script, so nothing waits for the long one.
    if (name === 'wiki') await ap('cancel')
    else if (name === 'atlas') void ap('run')
    else await ap('run')
  }))
}

const { start } = await import('./harness.mts')
const harness = await start()
const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? join(homedir(), 'Library/Caches/ms-playwright/chromium_headless_shell-1260/chrome-headless-shell-mac-arm64/chrome-headless-shell')
})
const page: Page = await browser.newPage({ viewport: { width: Number(process.env.WIDTH ?? 340), height: Number(process.env.HEIGHT ?? 600) }, deviceScaleFactor: 2 })
const errors: string[] = []
page.on('pageerror', (error) => errors.push(error.message))
page.on('console', (line) => line.type() === 'error' && errors.push(line.text()))

const began = Date.now()
const say = (text: string) => console.log(`${route} ${((Date.now() - began) / 1000).toFixed(1)}s  ${text}`)
/** Icons that have left their row or lie on each other. */
const misplaced = () => page.evaluate(() => {
  const box = (one: Element) => one.getBoundingClientRect()
  return [...document.querySelectorAll('.step, .part, .task')].flatMap((row) => {
    const icons = [...row.querySelectorAll('.mark, .glyph, .agent')].filter((one) => box(one).width)
    const out = icons.filter((one) => box(one).left < box(row).left || box(one).top < box(row).top || box(one).bottom > box(row).bottom)
    const over = icons.filter((one, i) => icons.slice(0, i).some((two) =>
      box(one).left < box(two).right && box(two).left < box(one).right && box(one).top < box(two).bottom && box(two).top < box(one).bottom))
    return [...out, ...over].map(() => row.textContent)
  })
})
const shot = async (name: string) => {
  // A pointer left on a button would stay in the picture.
  await page.mouse.move(1, 300)
  expect(`icons in place on ${name}`, await misplaced(), [])
  for (const theme of ['light', 'dark']) {
    await page.evaluate((one) => (document.documentElement.className = one), theme)
    await page.screenshot({ path: join(shots, `${route}-${name}-${locale}${process.env.WIDTH ? `-${process.env.WIDTH}` : ''}-${theme}.png`) })
  }
  say(`${name}  ·  ${harness.bar?.text ?? 'no status item'}`)
}
const press = (name: string) => page.getByRole('button', { name, exact: true }).click()
const wait = (text: string | RegExp, timeout = 15_000) => page.getByText(text).first().waitFor({ timeout })
const steps = () => page.locator('[data-step] .label').allTextContents()
const expect = (what: string, got: unknown, want: unknown) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`)
}

const routes: Record<string, () => Promise<void>> = {
  async question() {
    await wait(words.start)
    await shot('queued')
    await press(words.start)
    await page.locator('.said').first().waitFor({ timeout: 15_000 })
    await shot('running')

    await wait('Import CSV only')
    await shot('waits')
    await page.locator('[data-act=ask]').click()
    const draft = page.getByLabel(words.yourAnswer)
    await draft.fill('CSV only.')
    await page.waitForTimeout(1_000)
    await shot('asked')
    // The options are in sight, the background is one press away and stays open.
    expect('folded', await page.getByText('Excel files also bring').isVisible(), false)
    await page.getByText(words.readMore).click()
    await shot('read')
    await page.waitForTimeout(600)
    expect('unfolded', await page.getByText('Excel files also bring').isVisible(), true)

    await page.locator('[data-act=agents]').click()
    await shot('agents')
    await page.locator('[data-agent=codex]').click()
    await press(`${words.discuss}: Codex`)
    await page.locator('[data-act=discuss]:enabled').waitFor()
    const cli = readFileSync(join(process.env.DEMO_ROOT!, 'cli.log'), 'utf8')
    expect('launch', /^agent launch --agent codex --worktree shop --prompt [^]*Import CSV only[^]* --focus --json$/m.test(cli), true)
    await press(words.answer)
    await draft.waitFor({ state: 'detached' })

    await press(words.pause)
    await wait(words.phase.paused)
    await shot('paused')
    await press(words.resume)
    await page.getByText(words.phase.paused).waitFor({ state: 'detached' })
    await wait(words.checked, 40_000)
    await shot('done')
  },

  // Another agent for a step of the run, and a choice that the next run starts with.
  async crew() {
    const hands = async () => (await page.locator('[data-at=crew]').allTextContents()).map((text) => text.trim())
    const settled = () => page.locator('.chooser').waitFor()
    await wait(words.start)
    await press(words.crew)
    await page.locator('[data-post="spec.author@1"]').click()
    await page.locator('[data-hand=codex]').click()
    await page.locator('[data-hand=codex][aria-pressed=true]').waitFor()
    await page.locator('[data-power=model]').selectOption('gpt-b')
    await page.locator('[data-power=model] option[value=gpt-b][selected]').waitFor({ state: 'attached' })
    await page.locator('[data-power=effort]').selectOption('medium')
    await page.locator('[data-power=effort] option[value=medium][selected]').waitFor({ state: 'attached' })
    await page.locator('[data-keep]').check()
    await page.locator('[data-keep]:enabled:checked').waitFor()
    await shot('screen')
    expect('agents', await hands(), ['implcodex', 'architecturecodex', 'reviewclaude', `${words.merging}codex`])
    await press(words.toQueue)

    // The review changes its agent in the graph while the author works, and only for this run.
    await press(words.start)
    await page.locator('[data-task=J1]').click()
    await page.locator('.said').first().waitFor()
    await page.locator('[data-step]', { hasText: 'review' }).locator('.chip').click()
    await settled()
    await shot('graph')
    await page.locator('[data-hand=codex]').click()
    await page.locator('[data-step]', { hasText: 'review' }).locator('.chip', { hasText: 'codex' }).waitFor()
    // The author has started, so another agent takes the next call.
    await page.locator('[data-step]', { hasText: 'impl' }).locator('.chip').click()
    await page.locator('.chooser [data-hand=claude]').click()
    await page.locator('.then').waitFor()
    await shot('next')
    await page.keyboard.press('Escape')
    await page.locator('.chooser').waitFor({ state: 'detached' })

    await wait(words.checked, 40_000)
    await press(words.crew)
    await wait(words.crewNext)
    // Both picks for the author were remembered, the one for the review was not.
    expect('next runs', (await hands()).slice(0, 3), ['implclaude', 'architecturecodex', 'reviewclaude'])
    await page.locator('[data-post="shop.architecture@1"]').click()
    await page.locator('[data-hand=claude]').click()
    await page.locator('[data-hand=claude][aria-pressed=true]').waitFor()
    await shot('later')
    await page.keyboard.press('Escape')
    await press(words.toQueue)

    // A queue added anywhere starts with the remembered agents.
    await run(join(root, 'demo/ap'), ['add', '012', '--json'], { cwd: join(process.env.DEMO_ROOT!, 'shop') })
    await wait(words.start)
    await press(words.crew)
    await page.locator('[data-post="shop.architecture@1"]', { hasText: 'claude' }).waitFor()
    await page.locator('[data-post="shop.architecture@1"]').click()
    await page.locator('[data-keep]:checked').waitFor()
    await shot('fresh')
  },

  // Six projects at once: two need the person, one works, one has a result and the rest is quiet.
  async board() {
    const ap = (name: string, ...args: string[]) => run(join(root, 'demo/ap'), [...args, '--json'], { cwd: join(process.env.DEMO_ROOT!, name, 'shop') })
    const group = async (label: string) => page.evaluate((text) => {
      const found: string[] = []
      const start = [...document.querySelectorAll('.group')].find((one) => one.textContent === text)
      for (let one = start?.nextElementSibling; one?.matches('.item'); one = one.nextElementSibling) found.push(one.querySelector('.name')!.textContent!)
      return found
    }, label)
    await wait(words.start)
    await page.locator('.alert .hot', { hasText: '2' }).waitFor()
    await wait(words.elsewhere)
    await shot('home')

    await page.locator('.all').click()
    await page.locator('.item').first().waitFor()
    await wait(words.takes, 40_000)
    expect('needs', (await group(words.needs)).toSorted(), ['billing', 'clinic'])
    expect('works', await group(words.works), ['atlas'])
    expect('takes', await group(words.takes), ['docs'])
    expect('quiet', await group(words.calm), ['wiki', 'shop'])
    expect('status bar', harness.bar.text, words.bar.counts(2, 1))
    await shot('all')

    // One thing after another, and Orca stays where it is.
    await page.locator('[data-need]', { hasText: 'clinic' }).click()
    await wait('No new dependency')
    await page.getByRole('heading', { name: 'clinic' }).waitFor()
    await shot('question')
    await page.getByLabel(words.yourAnswer).fill('CSV only.')
    await page.locator('[data-act=answer]').click()
    await wait(words.stepFailed('impl'))
    await page.getByRole('heading', { name: 'billing' }).waitFor()
    await shot('failure')
    writeFileSync(join(process.env.DEMO_ROOT!, 'billing/home/fail'), '')
    await page.locator('[data-act=again]').click()
    await page.locator('[data-act=again-now]').click()
    await wait(words.noNeeds)
    await page.locator('.item .now').nth(1).waitFor()
    await shot('settled')

    await page.locator('.item', { hasText: 'docs' }).click()
    await press(words.merge('main'))
    await press(words.yesMerge)
    await page.locator('[data-act=calm]').click()
    await page.locator('.item', { hasText: words.inMain }).waitFor()
    await shot('unfolded')
    expect('nothing to take', (await group(words.takes)).includes('docs'), false)
    expect('Orca has not moved', harness.calls.filter((one) => one.method === 'workspace.open').length, 0)

    await page.locator('.item', { hasText: 'atlas' }).click()
    await page.getByRole('heading', { name: 'atlas' }).waitFor()
    await shot('away')
    await page.keyboard.press('Escape')
    await page.getByRole('heading', { name: words.board }).waitFor()
    await page.keyboard.press('Escape')
    await wait(words.start)

    // Orca follows only when it is asked to.
    await page.locator('.all').click()
    await page.locator('.item', { hasText: 'atlas' }).click()
    await press(words.openProject)
    await page.locator('.back').waitFor({ state: 'detached' })
    await page.getByRole('heading', { name: 'atlas' }).waitFor()
    await ap('atlas', 'stop').catch(() => {})
  },

  async queue() {
    await press(words.start)
    await page.locator('.said').first().waitFor()
    await shot('running')
    await wait('Import CSV only')
    await shot('asked')
    await page.locator('[data-act=ask]').click()
    await page.getByLabel(words.yourAnswer).fill('CSV only.')
    await press(words.answer)
    await page.getByLabel(words.yourAnswer).waitFor({ state: 'detached' })
    await page.locator(`.task .mark[aria-label="${words.marks.done}"]`).first().waitFor({ timeout: 40_000 })
    await page.locator('[data-step].run').first().waitFor()
    await shot('progress')
  },

  async return() {
    await press(words.start)
    await wait(words.returns(1))
    expect('steps', await steps(), ['impl', 'architecture', 'review', words.commit])
    await shot('returned')

    // The review that sent the work back is the first of two attempts.
    await wait(words.checked)
    await page.locator('[data-node="J1/review"]').click()
    await wait(words.attempt(2, 2))
    await page.locator('[data-act=attempt-back]').click()
    await wait(words.attempt(1, 2))
    await wait('The last day of the range')
    await wait(words.notices.rejected!)
    await shot('attempt')
    await press(words.toQueue)
    await page.locator('[data-node="J1/"]').click()
    await wait('The check passed')
    await shot('verify')
  },

  // The log of a working step grows on screen and does not lose what the person opened.
  async session() {
    await wait(words.start)
    await press(words.settings)
    await page.locator('[data-agent=codex]').click()
    const [model, effort] = [page.locator('[data-tune=model]'), page.locator('[data-tune=effort]')]
    // An effort needs a model, so the default one is filled in. Another model keeps an effort it has.
    await effort.selectOption('max')
    await page.locator('[data-tune=model] option[value=gpt-a][selected]').waitFor({ state: 'attached' })
    await model.selectOption('gpt-b')
    await page.locator('[data-tune=model] option[value=gpt-b][selected]').waitFor({ state: 'attached' })
    expect('effort of another model', await effort.inputValue(), '')
    await effort.selectOption('medium')
    await wait('GPT B · Medium')
    await shot('models')
    await press(words.toQueue)

    await press(words.start)
    await page.locator('[data-node="J1/impl"]').click()
    await wait('Moving the colours')
    await page.locator('.acts summary').first().click()
    await shot('live')
    await wait('Adding the theme switch')
    expect('actions stay open', await page.locator('.acts details').first().getAttribute('open'), '')
    await wait('Done, the checks pass')
    await shot('done')
    await press(`${words.askStep}: Codex`)
    await page.locator('[data-act=discuss]:enabled').waitFor()
    const cli = readFileSync(join(process.env.DEMO_ROOT!, 'cli.log'), 'utf8')
    expect('launch', /agent launch --agent codex --model gpt-b --effort medium --worktree shop --prompt [^]*logs J1\/impl --run/.test(cli), true)
  },

  async accept() {
    await press(words.start)
    await wait(words.checked)
    // A second press returns to the same folder.
    for (const _ of [1, 2]) {
      await press(words.review)
      await page.locator('[data-act=review]:enabled').waitFor()
    }
    expect('result folders', harness.calls.filter((one) => one.method === 'workspace.create').map((one) => one.params.name), ['result-010'])

    await press(words.merge('main'))
    await shot('confirm')
    await press(words.yesMerge)
    await wait(words.merged('main'))
    await wait(words.tidy)
    await shot('merged')

    const note = join(process.env.DEMO_ROOT!, 'result-010/note.txt')
    writeFileSync(note, 'mine')
    await press(words.tidy)
    await wait(words.errors.changed!)
    expect('folder with a note', existsSync(note), true)
    await shot('changed')
    rmSync(note)
    await press(words.tidy)
    await page.getByText(words.tidy).waitFor({ state: 'detached' })
    expect('folder', existsSync(join(process.env.DEMO_ROOT!, 'result-010')), false)

    await press(words.addShort)
    await page.locator('[data-pick="015"]').check()
    await page.locator('[data-pick="014"]').check()
    await shot('add')
    await press(words.next)
    await wait(words.willAdd)
    await shot('preview')
    await press(words.confirmAdd)
    await wait(words.start)
    await shot('queue')
  },

  // One run is merged, main has moved on past the next one, a queue waits and a workflow asks.
  async history() {
    await wait(words.start)
    await press(words.runs)
    await wait(words.now)
    await shot('one')
    await press(words.back)

    const shop = join(process.env.DEMO_ROOT!, 'shop')
    const ap = (...args: string[]) => run(join(root, 'demo/ap'), [...args, '--json'], { cwd: shop })
    const git = (...args: string[]) => run('git', args, { cwd: shop })
    await ap('run')
    await wait(words.checked)
    await press(words.merge('main'))
    await press(words.yesMerge)
    await wait(words.merged('main'))
    await ap('add', '013')
    await ap('run')
    await git('commit', '-q', '--allow-empty', '-m', 'Another change')
    await ap('add', '012', '014')
    await ap('run', '--workflow', 'notes').catch(() => 'It stops at the question.')

    const alert = page.locator('.alert')
    await alert.waitFor()
    await wait(words.start)
    await shot('alert')
    await alert.click()
    await wait('formal or friendly')
    await shot('question')
    await press(words.toQueue)
    expect('steps', await steps(), ['draft', 'proofread'])
    await shot('workflow')
    await page.locator('[data-act=ask]').click()
    await page.getByLabel(words.yourAnswer).fill('Friendly.')
    await press(words.answerAndGo)
    await page.getByText(words.finished, { exact: true }).waitFor()

    await press(words.toRuns)
    await wait(words.notInMain)
    const rows = async () => (await page.locator('[data-run]').allTextContents()).map((text) => text.replace(/\d+:\d+.*/, ''))
    expect('runs', await rows(), [
      `012–014${words.phase.queued}`, 'notes', `013 dark-theme${words.notInMain}`, `010 export-csv${words.inMain}`
    ])
    await shot('list')

    await page.locator('[data-run]', { hasText: '013' }).click()
    await wait(words.errors.diverged!)
    expect('merge is offered', await page.locator('[data-act=merge]').count(), 0)
    await shot('old')
    await press(words.review)
    await page.locator('[data-act=review]:enabled').waitFor()
    const log = await run('git', ['log', '--format=%s', '-1', 'result-013'], { cwd: shop })
    expect('review folder holds the old result', /J1:/.test(log.stdout), true)

    await press(words.toCurrent)
    await wait(words.start)
  },

  async approval() {
    await press(words.start)
    await page.locator('[data-act=ask]').click()
    await wait(words.accept)
    await wait('src/order-notes.txt describes the finished feature.')
    await shot('asked')

    // Both documents and the changes belong to the version under approval.
    await press('015-order-notes.md')
    await wait('A note can be added to an order.')
    expect('header of the spec', await page.getByText('ownerCriteria').count(), 0)
    await shot('spec')
    await page.keyboard.press('Escape')
    await press(words.look)
    await page.locator('[data-act=look]:enabled').waitFor()
    expect('version', harness.calls.filter((one) => one.method === 'workspace.create').map(({ params }) => [params.name, params.baseBranch]), [['version-015', 'main']])
    expect('its changes', existsSync(join(process.env.DEMO_ROOT!, 'version-015/src/order-notes.txt')), true)

    await press(words.approve)
    await wait(words.checked)
    await press(words.merge('main'))
    await press(words.yesMerge)
    await press(words.tidy)
    await page.getByText(words.tidy).waitFor({ state: 'detached' })
    expect('version folder', existsSync(join(process.env.DEMO_ROOT!, 'version-015')), false)
    await press(words.screen)
    await page.waitForTimeout(300)
    const [method, params] = Object.values(harness.calls.filter((one) => /terminal.create/.test(one.method)).at(-1)!)
    expect('screen', [method, / watch --run /.test(params.command)], ['terminal.create', true])
  },

  async failure() {
    await press(words.start)
    await wait(words.stepFailed('impl'))
    await wait(words.phase.stopped)
    await wait('Could not find the schema')
    await shot('stopped')

    // Another agent takes the step over, for this run only.
    await page.locator('#card').getByRole('button', { name: words.changeAgent('impl', 'claude'), exact: true }).click()
    await page.locator('.chooser').waitFor()
    await shot('other')
    await page.locator('[data-hand=codex]').click()

    // A retry has terms, so it takes a second press. Autopilot checks the version the person saw.
    await press(`${words.again}: codex`)
    await wait(words.confirmAgain('impl'))
    await shot('again')
    writeFileSync(join(process.env.DEMO_ROOT!, 'home/fail'), '')
    await press(`${words.again}: codex`)
    await wait(words.checked)
    const { params } = harness.calls.filter((one) => one.method === 'terminal.create').at(-1)!
    expect('agent', await page.locator('[data-step]', { hasText: 'impl' }).locator('.who').textContent(), 'codex')
    expect('retry', / retry --run \S+ --confirm [0-9a-f]{64} -- J1\/impl$/.test(params.command), true)
  },

  // Programs, a foreach over what one of them returned, a skipped step and a file to read.
  async flow() {
    const shop = join(process.env.DEMO_ROOT!, 'shop')
    await run(join(root, 'demo/ap'), ['cancel', '--json'], { cwd: shop }).catch(() => {})
    const flow = run(join(root, 'demo/ap'), ['run', '--workflow', 'prices', '--json'], { cwd: shop })
    await wait(new RegExp(words.partsOf(0, 8).replace('0', '[1-7]')), 30_000)
    await shot('running')
    await flow
    await wait(words.finished)
    expect('steps', await steps(), ['suppliers', 'price', 'report', 'order'])
    await wait(words.skipped)
    await shot('done')
    expect('folded', await page.getByText('Larch').count(), 0)
    await press(words.allParts(8))
    await page.locator('[data-node="price/3"]').click()
    await wait('Asking Elm')
    await wait(/bin\/prices price/)
    await shot('part')
    await page.keyboard.press('Escape')

    await press('prices.md')
    await page.getByRole('cell', { name: 'Birch' }).waitFor()
    await shot('file')
    await press(words.save)
    expect('saved', await page.evaluate(() => (window as any).saved.suggestedName), 'prices.md')
    await page.keyboard.press('Escape')

    await press(words.copy)
    await page.getByRole('button', { name: words.copied }).waitFor()
    await shot('copied')
    const text = readFileSync(join(process.env.DEMO_ROOT!, 'clipboard.txt'), 'utf8')
    expect('brief', [/ap status --run \S+$/m.test(text), text.includes(words.brief.rules)], [true, true])
  },

  async conflict() {
    await press(words.start)
    await page.locator('.task .now').first().waitFor()
    await shot('running')
    await wait(words.checked, 40_000)
    const open = async (task: string) => {
      const row = page.locator(`[data-task=${task}]`)
      if ((await row.getAttribute('aria-expanded')) !== 'true') await row.click()
      await page.locator(`[data-task=${task}][aria-expanded=true]`).waitFor()
      await page.locator(`[data-node="${task}/impl"]`).waitFor()
      return steps()
    }
    // Either task may come second and meet the conflict.
    const all = [await open('J1'), await open('J2')]
    const plain = ['impl', 'architecture', 'review', words.commit]
    const merged = ['impl', 'architecture', 'review', words.merging, words.commit]
    expect('steps', all.toSorted((a, b) => a.length - b.length), [plain, merged])
    const second = all[1]!.length > all[0]!.length ? 'J2' : 'J1'
    await open(second)
    // The conflict is not a remark to the author.
    expect('returns', await page.getByText(words.returns(1)).count(), 0)
    await shot('done')
    await page.locator('[data-node$="#resolver"]').click()
    await wait('Keeping both')
    await shot('log')
  },

  // Nothing runs without a driver, whatever it left behind.
  async killed() {
    await press(words.start)
    await page.locator('.said').first().waitFor()
    harness.kill()
    await wait(words.phase.stopped)
    await shot('stopped')
    expect('clocks', await page.locator('[data-since]').count(), 0)
  },

  async settings() {
    const ru = speak('ru')
    await wait(words.start)
    await press(words.settings)
    await shot('english')
    await press('Русский')
    await page.getByRole('heading', { name: ru.settings }).waitFor()
    await page.locator('[data-agent=opencode]').click()
    await wait(ru.noModels)
    await shot('russian')
    await press(ru.toQueue)
    await wait(ru.start)
    await page.waitForTimeout(200)
    expect('status bar', harness.bar.text, 'shop · 0 из 1')
    await page.reload()
    await wait(ru.start)
    await press(ru.settings)
    await page.locator('[data-agent=opencode][aria-pressed=true]').waitFor()
    await press(ru.asInOrca)
    await page.getByRole('heading', { name: words.settings }).waitFor()
  },

  // The picture for the README of Autopilot: one queue at work, with a question and with its result.
  async readme() {
    await page.setViewportSize({ width: 340, height: 570 })
    await page.evaluate(() => (document.documentElement.className = 'dark'))
    const pictures: string[] = []
    // What has just finished still jumps for a moment, and the end of a run for two seconds.
    const take = async (calm = 700) => {
      await page.mouse.move(1, 300)
      await page.waitForTimeout(calm)
      pictures.push((await page.screenshot()).toString('base64'))
    }
    await press(words.start)
    await page.locator('.alert').click()
    const draft = page.getByLabel(words.yourAnswer)
    await draft.fill(locale === 'ru' ? 'Только CSV.' : 'CSV only.')
    await draft.blur()
    await take()
    await press(words.answer)
    await draft.waitFor({ state: 'detached' })
    await page.locator('[data-step].run', { hasText: words.returns(1) }).waitFor({ timeout: 40_000 })
    await take()
    await wait(words.checked, 60_000)
    await take(2_200)

    const [asked, works, done] = pictures
    const sheet = await browser.newPage({ viewport: { width: 1052, height: 570 }, deviceScaleFactor: 2 })
    await sheet.setContent(`<style>body { margin: 0; display: flex; gap: 16px } img { box-sizing: border-box; width: 340px; border: 1px solid #3a3a3a; border-radius: 12px }</style>${
      [works, asked, done].map((one) => `<img src="data:image/png;base64,${one}">`).join('')}`)
    await sheet.screenshot({ path: join(shots, `readme-${locale}.png`), omitBackground: true })
  },

  // A project without Autopilot, and one with an empty queue.
  async start() {
    await wait(words.noProject[0]!)
    await page.waitForTimeout(700)
    await shot('light')
    await page.waitForTimeout(2_500)
    await shot('none')
    await press(words.board)
    await page.locator('.item', { hasText: 'shop' }).click()
    await page.locator('.back').waitFor()
    await shot('back')
    await page.locator('.back [data-act=board]').click()
    await page.locator('.item', { hasText: 'llm-aggregator' }).click()
    await wait(words.empty[0]!)
    await shot('empty')
  },

  async missing() {
    await wait(words.missing[0]!)
    await page.waitForTimeout(2_000)
    await page.getByRole('button', { name: words.toInstall[0] }).waitFor()
    await shot('ap')
  }
}

page.setDefaultTimeout(15_000)
try {
  await page.goto(harness.url)
  await routes[route]!()
  expect('page errors', errors, [])
  expect('worker log', harness.logs, [])
  say('OK')
} catch (error) {
  await page.screenshot({ path: join(shots, `${route}-failed.png`) })
  say(`FAILED ${error}`)
  console.log({ errors, logs: harness.logs })
  process.exitCode = 1
} finally {
  if (process.env.CALLS) console.log(JSON.stringify(harness.calls.filter((one) => /create|launch/.test(one.method)), null, 1))
  await browser.close()
  await harness.close()
}
