// Every word a person reads. The panel follows the language of Orca.
const pad = (value: number) => String(value).padStart(2, '0')

export function clock(ms: number): string {
  const all = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(all / 3600)
  const minutes = Math.floor(all / 60) % 60
  return hours ? `${hours}:${pad(minutes)}:${pad(all % 60)}` : `${minutes}:${pad(all % 60)}`
}

function span(ms: number, hour: string, minute: string, less: string): string {
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return less
  const hours = Math.floor(minutes / 60)
  return [hours && `${hours} ${hour}`, minutes % 60 && `${minutes % 60} ${minute}`].filter(Boolean).join(' ')
}

/** How long a finished step took. */
function took(ms: number, hour: string, minute: string, second: string): string {
  const seconds = Math.floor(ms / 1000)
  if (seconds < 1) return `<1 ${second}`
  return seconds < 60 ? `${seconds} ${second}` : span(ms, hour, minute, '')
}

/** Today by the time, yesterday by the word, older by the date. */
function when(at: number, locale: string, now = Date.now()): string {
  const day = (time: number) => new Date(time).setHours(0, 0, 0, 0)
  const days = Math.round((day(now) - day(at)) / 86_400_000)
  const time = new Date(at).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  if (days === 0) return time
  if (days === 1) return `${new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-1, 'day')}, ${time}`
  const year = new Date(at).getFullYear() === new Date(now).getFullYear() ? undefined : 'numeric'
  return new Date(at).toLocaleDateString(locale, { day: 'numeric', month: 'short', year })
}

const en = {
  noProject: ['No Autopilot here yet', 'Add an autopilot.toml file to the root of the project, and its tasks will show up here.'],
  empty: ['The queue is empty', 'Add tasks and they will show up here.'],
  missing: ['ap is not found', 'Install Autopilot and this panel will find it. Another path to ap goes into the settings of this plugin in Orca.'],
  toInstall: ['How to install', 'https://github.com/AlexanderGureev/autopilot#first-run'],
  toSetUp: ['How to set it up', 'https://github.com/AlexanderGureev/autopilot#your-project'],
  outdated: ['Update Autopilot', 'This plugin needs a newer version. Run ap update.'],
  tooNew: ['Update the plugin', 'Autopilot is newer than this plugin understands.'],
  broken: 'Autopilot did not answer',
  loading: 'Reading the state',

  allDone: 'All tasks are done',
  done: (ready: number, total: number) => `${ready} of ${total} done`,
  phase: { queued: 'not started', paused: 'paused', stopped: 'stopped', cancelled: 'cancelled', running: '', done: '' },
  after: (keys: string[]) => `after ${keys.join(', ')}`,
  asks: 'needs an answer',
  failed: 'failed',
  commit: 'commit',
  returns: (count: number) => `returned${count > 1 ? ` ×${count}` : ''}`,
  merging: 'merge',
  owner: 'you',
  skipped: 'skipped',
  partsOf: (ready: number, total: number) => `${ready} of ${total}`,
  allParts: (count: number) => `Show all ${count}`,
  fewParts: 'Show fewer',
  moreNow: (count: number) => `+${count}`,
  total: (time: string) => `total ${time}`,
  marks: { done: 'done', run: 'running', ask: 'needs an answer', fail: 'failed', wait: 'waiting', cancel: 'cancelled', skip: 'skipped' },
  span: (ms: number) => span(ms, 'h', 'min', 'under a minute'),
  took: (ms: number) => took(ms, 'h', 'min', 's'),
  files: (count: number) => `${count} ${count === 1 ? 'file' : 'files'}`,

  start: 'Start',
  starting: 'Starting…',
  pause: 'Pause',
  resume: 'Continue',
  answer: 'Answer',
  answerAndGo: 'Answer and continue',
  yourAnswer: 'Your answer',
  approve: 'Approve',
  reject: 'Reject',
  discuss: 'Discuss',
  explain: 'Look into it',
  again: 'Run again',
  confirmAgain: (step: string) => `Run the step ${step} again? Its costs and effects may repeat.`,
  copy: 'Copy the run for an agent',
  copyStep: 'Copy the step for an agent',
  copied: 'Copied',
  outcome: 'Result',
  returned: 'Returned',
  save: 'Save as…',
  noPreview: 'This file has no text to show. Save it to open it in another program.',
  yes: 'yes',
  no: 'no',
  askStep: 'Ask about this step',
  chooseAgent: 'Choose an agent',
  crew: 'Agents',
  changeAgent: (step: string, name: string) => `Change the agent of ${step}, now ${name}`,
  keepAgent: 'Remember for the next runs',
  crewNow: 'Counts from the next call. A step at work is finished by the agent that has started it.',
  crewNext: 'For the next runs of this project. autopilot.toml stays as it is.',
  noCrew: ['Nobody to change', 'No step here calls an agent, or an older Autopilot has started this run.'],
  asInProject: 'as in the project',
  tuneAgent: 'Model and effort',
  thenAgent: (name: string) => `then ${name}`,
  refusedAgent: (agent: string, step: string) => `${step} did not get ${agent}`,
  byDefault: 'default in Orca',
  toQueue: 'Queue',
  settings: 'Settings',
  language: 'Language',
  asInOrca: 'As in Orca',
  agent: 'Agent to discuss with',
  model: 'Model',
  effort: 'Effort',
  asInAgent: 'As set in the agent',
  readingModels: 'Reading the models',
  noModels: 'This agent does not list its models, so it starts with its own settings.',
  agentNote: 'It opens as a chat or a terminal, as set in Orca, and starts on the question at once.',
  readMore: 'Read more',
  attempt: (one: number, of: number) => `Attempt ${one} of ${of}`,
  previous: 'Previous attempt',
  following: 'Next attempt',
  acts: (count: number) => `${count} ${count === 1 ? 'action' : 'actions'}`,
  actKinds: { read: 'reads', run: 'commands', edit: 'edits', other: 'other' },
  actsFailed: (count: number) => `failed ${count}`,
  actsHidden: (count: number) => `${count} earlier`,
  cut: 'The beginning of the log is not shown.',
  silent: 'Nothing here yet.',
  notices: {
    rejected: 'The result was not accepted', failed: 'The step ended with an error', unstarted: 'The program did not start',
    empty: 'No messages', gap: 'A part of the log is lost'
  } as Record<string, string>,
  question: 'question',
  approval: 'needs a decision',
  version: 'Version',
  accept: 'Accept this version?',
  toCheck: 'For you to check',
  inSpec: (numbers: number[]) => `${numbers.length > 1 ? 'Criteria' : 'Criterion'} ${numbers.join(', ')} of the spec below.`,
  documents: 'Documents of this version',
  subject: 'What you approve',
  look: 'See the changes',
  details: 'Details',
  more: (count: number) => `More questions: ${count}`,
  stepFailed: (step: string) => `Step ${step} failed`,

  checked: 'The result is checked',
  partial: 'The result is incomplete',
  merged: (branch: string) => `Merged into ${branch}`,
  review: 'Review',
  merge: (branch: string) => `Merge into ${branch}`,
  confirmMerge: (branch: string) => `Merge the result into ${branch}?`,
  yesMerge: 'Merge',
  tidy: 'Delete the review folder',
  cancel: 'Cancel',

  screen: 'Graph and sessions',
  add: 'Add tasks',
  addShort: 'Add',
  runs: 'Runs',
  now: 'Now',
  earlier: 'Earlier',
  toRuns: 'Runs',
  toCurrent: 'To the current run',
  runOf: (when: string) => `Run of ${when}`,
  queue: 'Queue',
  steps: (ready: number, total: number) => `${ready} of ${total} steps done`,
  finished: 'Done',
  inMain: 'merged',
  notInMain: 'not merged',
  otherBranch: (branch: string) => `This result belongs to ${branch}. Open that branch to merge it.`,
  when,
  back: 'Back to the queue',
  choose: 'What to add to the queue',
  nothing: 'No free tasks.',
  willAdd: 'Will join the queue',
  willStart: 'The queue is running, so new tasks may start at once.',
  next: 'Next',
  confirmAdd: 'Add',

  board: 'All projects',
  needs: 'Need you',
  works: 'At work',
  takes: 'Ready to take',
  calm: 'Quiet',
  counted: (name: string, count: number) => `${name}: ${count}`,
  noNeeds: 'Nothing needs you',
  elsewhere: 'Other projects need you',
  openProject: 'Open in Orca',
  andMore: (names: string[], more: number) => `${names.join(', ')}${more ? ` and ${more} more` : ''}`,
  projects: (count: number) => `${count} ${count === 1 ? 'project' : 'projects'}`,
  haltedAt: (ready: number, total: number) => `Stopped, ${ready} of ${total} done`,
  noTasks: 'the queue is empty',
  wentWrong: 'That did not work',
  errors: {
    dirty: 'The project folder has uncommitted changes. Commit or remove them and try again.',
    branch: 'The project folder is on another branch. Switch to the original one and try again.',
    partial: 'The result is incomplete, it is too early to merge.',
    stale_request: 'The question has changed. Read the new one and answer it.',
    changed: 'The review folder has changes of yours. Delete it yourself when you are done.',
    diverged: 'The branch has moved on, so the result needs a real merge.',
    no_agent: 'Orca found no installed agent.',
    noCrew: 'Agents can be changed with Autopilot 1.6.2 or later. Run ap update.',
    no_project: 'Orca does not know the project of this folder.',
    moved: 'The run has changed meanwhile. Check the screen and repeat.',
    version_conflict: 'The step has changed meanwhile. Check it and repeat.',
    clipboard: 'The clipboard is not available.',
    no_file: 'Autopilot no longer keeps this file.'
  } as Record<string, string>,

  bar: {
    asks: 'needs an answer', stopped: 'stopped', of: (ready: number, total: number) => `${ready} of ${total}`,
    counts: (needs: number, works: number) => [needs && `need you: ${needs}`, works && `at work: ${works}`].filter(Boolean).join(' · ')
  },
  /** What the agent does first. The facts of the run follow. */
  helpAnswer: 'An agent in an Autopilot run asked a question. Help me choose the answer: explain the options and what follows from them.',
  helpApprove: 'An Autopilot run waits for my approval. Help me decide: check the version against what I have to approve and name the risks.',
  helpPast: 'Go through a finished Autopilot run: what was done, what was sent back and what to look at in the result.',
  helpNow: 'Tell me briefly how this Autopilot run is going: what is done, what works now and whether anything needs my attention.',
  helpStep: (step: string) => `I want to understand the step ${step} of an Autopilot run. Tell me briefly what it did and why, then wait for my questions.`,
  helpFailure: 'An Autopilot run has stopped. Explain why and suggest what to do next.',
  brief: {
    about: (title: string, project: string, branch: string) => `Autopilot run ${title}, project ${project}${branch && `, branch ${branch}`}.`,
    phase: { queued: 'Not started', running: 'Running', paused: 'Paused', stopped: 'Stopped', done: 'Finished', cancelled: 'Cancelled' },
    result: (merged: boolean, branch: string, size: string) => `The result is ${merged ? '' : 'not '}merged into ${branch}: ${size}.`,
    conflict: 'a merge conflict was resolved',
    step: (name: string, task: string) => `This is about the step “${name}” of the task ${task}.`,
    question: (task: string) => `The task ${task} waits for my answer. The question:`,
    failure: (step: string, task: string) => `The step ${step} of the task ${task} has failed.`,
    read: (path: string) => `Folder: ${path}\nTo learn more:`,
    rules: 'Read status first. Do not control the run and do not answer the questions of its agents for me: the decisions are mine.'
  }
}

export type Words = typeof en

const ru: Words = {
  noProject: ['Здесь пока нет Autopilot', 'Добавьте autopilot.toml в корень проекта, и его задачи появятся здесь.'],
  empty: ['Очередь пуста', 'Добавьте задачи, и они появятся здесь.'],
  missing: ['Не найден ap', 'Установите Autopilot, и панель сама его найдёт. Другой путь к ap укажите в настройках этого плагина в Orca.'],
  toInstall: ['Как установить', 'https://github.com/AlexanderGureev/autopilot/blob/main/README.ru.md#первый-запуск'],
  toSetUp: ['Как подключить', 'https://github.com/AlexanderGureev/autopilot/blob/main/README.ru.md#свой-проект'],
  outdated: ['Обновите Autopilot', 'Плагину нужна версия новее. Выполните ap update.'],
  tooNew: ['Обновите плагин', 'Autopilot новее, чем понимает этот плагин.'],
  broken: 'Autopilot не ответил',
  loading: 'Читаю состояние',

  allDone: 'Все задачи готовы',
  done: (ready, total) => `Готово ${ready} из ${total}`,
  phase: { queued: 'не запущено', paused: 'на паузе', stopped: 'остановлено', cancelled: 'отменено', running: '', done: '' },
  after: (keys) => `после ${keys.join(', ')}`,
  asks: 'ждёт ответа',
  failed: 'не выполнено',
  commit: 'коммит',
  returns: (count) => `возврат${count > 1 ? ` ×${count}` : ''}`,
  merging: 'слияние',
  owner: 'вы',
  skipped: 'пропущен',
  partsOf: (ready, total) => `${ready} из ${total}`,
  allParts: (count) => `Показать все ${count}`,
  fewParts: 'Свернуть',
  moreNow: (count) => `+${count}`,
  total: (time) => `всего ${time}`,
  marks: { done: 'готово', run: 'в работе', ask: 'ждёт ответа', fail: 'не выполнено', wait: 'ожидает', cancel: 'отменено', skip: 'пропущено' },
  span: (ms) => span(ms, 'ч', 'мин', 'меньше минуты'),
  took: (ms) => took(ms, 'ч', 'мин', 'с'),
  files: (count) => {
    const tail = count % 100
    const last = count % 10
    const word = tail > 10 && tail < 15 ? 'файлов' : last === 1 ? 'файл' : last > 1 && last < 5 ? 'файла' : 'файлов'
    return `${count} ${word}`
  },

  start: 'Запустить',
  starting: 'Запускаю…',
  pause: 'Пауза',
  resume: 'Продолжить',
  answer: 'Ответить',
  answerAndGo: 'Ответить и продолжить',
  yourAnswer: 'Ваш ответ',
  approve: 'Одобрить',
  reject: 'Отклонить',
  discuss: 'Обсудить',
  explain: 'Разобраться',
  again: 'Повторить',
  confirmAgain: (step) => `Повторить шаг ${step}? Расходы и внешние действия могут повториться.`,
  copy: 'Скопировать запуск для агента',
  copyStep: 'Скопировать шаг для агента',
  copied: 'Скопировано',
  outcome: 'Результат',
  returned: 'Вернул',
  save: 'Сохранить как…',
  noPreview: 'В этом файле нет текста для показа. Сохраните его и откройте в другой программе.',
  yes: 'да',
  no: 'нет',
  askStep: 'Спросить о шаге',
  chooseAgent: 'Выбрать агента',
  crew: 'Агенты',
  changeAgent: (step, name) => `Сменить агента шага ${step}, сейчас ${name}`,
  keepAgent: 'Запомнить для следующих запусков',
  crewNow: 'Действует со следующего вызова. Начатый шаг закончит прежний агент.',
  crewNext: 'Для следующих запусков этого проекта. autopilot.toml не меняется.',
  noCrew: ['Менять некого', 'Здесь нет шагов с агентами, или запуск начат прошлой версией Autopilot.'],
  asInProject: 'как в проекте',
  tuneAgent: 'Модель и effort',
  thenAgent: (name) => `дальше ${name}`,
  refusedAgent: (agent, step) => `Не удалось поставить ${agent} на ${step}`,
  byDefault: 'по умолчанию в Orca',
  toQueue: 'Очередь',
  settings: 'Настройки',
  language: 'Язык',
  asInOrca: 'Как в Orca',
  agent: 'Агент для обсуждений',
  model: 'Модель',
  effort: 'Effort',
  asInAgent: 'Как настроено у агента',
  readingModels: 'Читаю список моделей',
  noModels: 'Этот агент не отдаёт список моделей, поэтому запустится со своими настройками.',
  agentNote: 'Откроется чатом или терминалом, как настроено в Orca, и сразу займётся вопросом.',
  readMore: 'Подробнее',
  attempt: (one, of) => `Попытка ${one} из ${of}`,
  previous: 'Предыдущая попытка',
  following: 'Следующая попытка',
  acts: (count) => {
    const tail = count % 100
    const last = count % 10
    return `${count} ${tail > 10 && tail < 15 ? 'действий' : last === 1 ? 'действие' : last > 1 && last < 5 ? 'действия' : 'действий'}`
  },
  actKinds: { read: 'чтение', run: 'команды', edit: 'правки', other: 'прочее' },
  actsFailed: (count) => `с ошибкой ${count}`,
  actsHidden: (count) => `и ещё ${count} раньше`,
  cut: 'Начало журнала не показано.',
  silent: 'Здесь пока ничего нет.',
  notices: {
    rejected: 'Результат не принят', failed: 'Шаг завершился ошибкой', unstarted: 'Программа не запустилась',
    empty: 'Сообщений нет', gap: 'Часть журнала потеряна'
  },
  question: 'вопрос',
  approval: 'нужно решение',
  version: 'Версия',
  accept: 'Принять эту версию?',
  toCheck: 'Что проверить вам',
  inSpec: (numbers) => `${numbers.length > 1 ? 'Критерии' : 'Критерий'} ${numbers.join(', ')} из спеки ниже.`,
  documents: 'Документы этой версии',
  subject: 'Что вы согласуете',
  look: 'Посмотреть изменения',
  details: 'Подробности',
  more: (count) => `Ещё вопросов: ${count}`,
  stepFailed: (step) => `Шаг ${step} не выполнен`,

  checked: 'Результат проверен',
  partial: 'Результат неполный',
  merged: (branch) => `Влито в ${branch}`,
  review: 'Посмотреть',
  merge: (branch) => `Влить в ${branch}`,
  confirmMerge: (branch) => `Влить результат в ${branch}?`,
  yesMerge: 'Влить',
  tidy: 'Удалить папку просмотра',
  cancel: 'Отмена',

  screen: 'Граф и сессии',
  add: 'Добавить задачи',
  addShort: 'Добавить',
  runs: 'Запуски',
  now: 'Сейчас',
  earlier: 'Раньше',
  toRuns: 'Запуски',
  toCurrent: 'К текущему',
  runOf: (when) => `Запуск: ${when}`,
  queue: 'Очередь',
  steps: (ready, total) => `Готово шагов: ${ready} из ${total}`,
  finished: 'Готово',
  inMain: 'влито',
  notInMain: 'не влито',
  otherBranch: (branch) => `Это результат ветки ${branch}. Чтобы влить, откройте её.`,
  when,
  back: 'Назад к очереди',
  choose: 'Что добавить в очередь',
  nothing: 'Свободных задач нет.',
  willAdd: 'Добавятся в очередь',
  willStart: 'Очередь уже работает, поэтому новые задачи могут начаться сразу.',
  next: 'Дальше',
  confirmAdd: 'Добавить',

  board: 'Все проекты',
  needs: 'Ждут вас',
  works: 'Работают',
  takes: 'Можно забрать',
  calm: 'Спокойно',
  counted: (name, count) => `${name}: ${count}`,
  noNeeds: 'От вас ничего не нужно',
  elsewhere: 'Ждут вас в других проектах',
  openProject: 'Открыть в Orca',
  andMore: (names, more) => `${names.join(', ')}${more ? ` и ещё ${more}` : ''}`,
  projects: (count) => {
    const tail = count % 100
    const last = count % 10
    return `${count} ${tail > 10 && tail < 15 ? 'проектов' : last === 1 ? 'проект' : last > 1 && last < 5 ? 'проекта' : 'проектов'}`
  },
  haltedAt: (ready, total) => `Остановлено, готово ${ready} из ${total}`,
  noTasks: 'очередь пуста',
  wentWrong: 'Не получилось',
  errors: {
    dirty: 'В папке проекта есть незакоммиченные изменения. Закоммитьте или уберите их и повторите.',
    branch: 'Папка проекта сейчас на другой ветке. Переключитесь на исходную и повторите.',
    partial: 'Результат неполный, вливать его рано.',
    stale_request: 'Вопрос изменился. Прочитайте новый и ответьте на него.',
    changed: 'В папке просмотра есть ваши изменения. Удалите её сами, когда закончите.',
    diverged: 'Ветка ушла вперёд, без слияния результат не влить.',
    no_agent: 'Orca не нашла установленных агентов.',
    noCrew: 'Менять агентов умеет Autopilot 1.6.2 и новее. Выполните ap update.',
    no_project: 'Orca не знает проект этой папки.',
    moved: 'Запуск за это время сменился. Проверьте экран и повторите.',
    version_conflict: 'Шаг за это время изменился. Проверьте его и повторите.',
    clipboard: 'Буфер обмена недоступен.',
    no_file: 'Autopilot больше не хранит этот файл.'
  },

  bar: {
    asks: 'нужен ответ', stopped: 'остановлено', of: (ready, total) => `${ready} из ${total}`,
    counts: (needs, works) => [needs && `ждут: ${needs}`, works && `работают: ${works}`].filter(Boolean).join(' · ')
  },
  helpAnswer: 'Агент в запуске Autopilot задал вопрос. Помоги мне выбрать ответ: объясни варианты и последствия.',
  helpApprove: 'Запуск Autopilot ждёт моего согласования. Помоги решить: сверь версию с тем, что я согласую, и назови риски.',
  helpPast: 'Разбери завершённый запуск Autopilot: что сделано, что возвращали на доработку и на что обратить внимание в результате.',
  helpNow: 'Кратко расскажи, как идёт этот запуск Autopilot: что готово, что сейчас в работе и требуется ли что-то от меня.',
  helpStep: (step) => `Хочу разобраться в шаге ${step} запуска Autopilot. Кратко расскажи, что он сделал и почему, и жди моих вопросов.`,
  helpFailure: 'Запуск Autopilot остановился. Объясни причину и предложи, что сделать дальше.',
  brief: {
    about: (title, project, branch) => `Запуск Autopilot ${title}, проект ${project}${branch && `, ветка ${branch}`}.`,
    phase: { queued: 'Не запущен', running: 'Работает', paused: 'На паузе', stopped: 'Остановлен', done: 'Завершён', cancelled: 'Отменён' },
    result: (merged, branch, size) => `Результат ${merged ? 'влит' : 'не влит'} в ${branch}: ${size}.`,
    conflict: 'был конфликт слияния',
    step: (name, task) => `Речь о шаге «${name}» задачи ${task}.`,
    question: (task) => `Задача ${task} ждёт моего ответа. Вопрос:`,
    failure: (step, task) => `Шаг ${step} задачи ${task} не выполнен.`,
    read: (path) => `Папка: ${path}\nПодробности:`,
    rules: 'Сначала прочитай status. Не управляй запуском и не отвечай за меня на вопросы его агентов: решения принимаю я.'
  }
}

/** The saved choice, or the language of Orca. */
export const language = (saved: unknown, orca: string): string => (saved === 'en' || saved === 'ru' ? saved : orca)

export const speak = (locale: string): Words => (locale.toLowerCase().startsWith('ru') ? ru : en)
