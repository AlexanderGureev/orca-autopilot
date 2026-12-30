// What the panel and the worker say to each other. Both sides include this file.
export type Mark = 'done' | 'run' | 'ask' | 'fail' | 'wait' | 'cancel' | 'skip'
/** Who does a step. merge is an agent that resolves a conflict, commit stands for the Git steps. */
export type Kind = 'agent' | 'program' | 'owner' | 'merge' | 'commit'

export interface Task {
  id: string
  /** Empty for a direct workflow: it is one task without a number. */
  key: string
  name: string
  mark: Mark
  /** The unfinished tasks this one waits for. */
  after: string[]
  /** The agents that have worked on it, in order. */
  agents: string[]
  /** An agent had to resolve a merge conflict. */
  conflict?: boolean
  /** Its first start while something works, or the whole time. */
  since?: number
  ms?: number
  /** The step that works now, and how many more do. */
  now?: { kind: Kind; name: string; who: string; more: number }
  /**
   * It has not started, so its place in the queue on screen can still change. `holds` are the tasks that
   * wait for it: it cannot leave the queue without them.
   */
  free?: { holds: string[] }
}

export interface StepRow {
  id: string
  kind: Kind
  /** Empty for the rows of a commit. */
  name: string
  /** The agent or the program. */
  who: string
  /** The name of the agent in the project, when it differs from its program. */
  alias?: string
  /** The agent of the next call, once it is another one than works now. */
  next?: Pick<Hand, 'name' | 'executor'>
  /** The operation behind a step whose agent can still be changed. */
  operation?: string
  mark: Mark
  lane: number
  /** Indexes of the rows this one follows. */
  from: number[]
  /** The start of the attempt that works, and the time of the ones before it. */
  since?: number
  before?: number
  /** The time of all attempts once none works. */
  ms?: number
  /** The key of its log. Missing until there is something to read. */
  log?: string
  said?: string
  returns: number
  /** The items of a foreach. */
  parts?: Part[]
  ready?: number
}

export interface Part {
  id: string
  /** The value of the item, or its number. */
  name: string
  mark: Mark
  since?: number
  ms?: number
  log?: string
}

/** A value to read or a file to open. `sha` is missing for files that Autopilot does not keep. */
export interface Output {
  name: string
  text?: string
  json?: boolean
  file?: string
  sha?: string
}

export type Entry =
  | { kind: 'message'; text: string }
  | { kind: 'output'; text: string }
  | { kind: 'acts'; items: { name: string; ok?: boolean; times?: number }[]; count: number; hidden: number; failed: number; kinds: Record<Act, number> }
  | { kind: 'notice'; code: string; text: string }

export type Act = 'read' | 'run' | 'edit' | 'other'

/** The log of one step while it is open. */
export interface Session {
  node: string
  task: string
  name: string
  kind: Kind
  who: string
  mark: Mark
  /** Of the attempt on screen. */
  since?: number
  ms?: number
  model?: string
  effort?: string
  /** The command line of a program. */
  command?: string
  /** What the program said at the end, and what the step returned. */
  message?: string
  outputs: Output[]
  /** How the person let this attempt start after a failure. */
  way?: Way['mode']
  /** Counted from zero. */
  attempt: number
  attempts: number
  live: boolean
  /** The beginning is left out. */
  cut: boolean
  entries: Entry[]
}

export interface Bots {
  list: { id: string; name: string; ready: boolean }[]
  chosen: string
  problem?: string
}

export interface Agents {
  /** `tuned` names the model and the effort the person picked for the agent. */
  list: { id: string; name: string; byDefault: boolean; tuned?: string }[]
  chosen?: string
}

/** What an agent starts with. Without a model it uses its own settings. */
export interface Tuning {
  agent: string
  /** Empty when the agent does not list its models. */
  models: { id: string; name: string; byDefault: boolean; efforts: { id: string; name: string }[] }[]
  model?: string
  effort?: string
}

/** An agent as the project declares it, or as a step will call it. */
export interface Hand {
  name: string
  executor: string
  model?: string
  effort?: string
}

/** An agent the person picked. Without a model or an effort it keeps those of the project. */
export type Choice = {
  agent: string
  model?: string
  effort?: string
}

/** An operation that agents do, with the agent of its next call. */
export interface Post {
  operation: string
  /** The steps that use it. Empty when no known run has them. */
  steps: string[]
  /** It resolves merge conflicts. */
  merge?: boolean
  /** More than one when tasks of the run differ. */
  hands: Hand[]
  choice?: Choice
  /** The agent the project names for it. */
  declared?: string
  /** The next runs start with this same choice. */
  kept: boolean
}

export interface Crew {
  /** The changes go to the run on screen. Otherwise they are for the next runs. */
  live: boolean
  posts: Post[]
  agents: Hand[]
}

export interface Question {
  id: string
  jobId: string
  task: string
  kind: 'question' | 'approval'
  text: string
  /** The commit an approval is about. */
  candidate?: { version: string; files: number; added: number; removed: number }
  /** The criteria the owner checks, with their text from the spec unless it cannot be told for sure. */
  criteria?: { numbers: number[]; text?: string }
  /** What an approval is about besides a commit: a text to read, files and documents to open. */
  subject?: Output[]
  /** The approval word for word, with its subject and exact revision. */
  details?: string
  /** The step to run again: it was cut off, and nobody knows what it has done. */
  retry?: string
}

export interface Result {
  files: number
  added: number
  removed: number
  branch: string
  complete: boolean
  merged: boolean
  /** Why the panel cannot merge it. */
  obstacle?: 'partial' | 'branch' | 'diverged'
  /** The workspace opened for review, once the result is merged and it is no longer needed. */
  folder?: 'clean' | 'changed'
}

/** A way to run a failed step again. Autopilot takes it only with the token of this very offer. */
export interface Way {
  /** In the conversation the agent already has, or in a new one. An older Autopilot does not tell. */
  mode?: 'continue' | 'new'
  token: string
}

export interface Run {
  id: string
  /** Task numbers of a queue or the name of a direct workflow. Empty for a queue without tasks. */
  title: string
  direct: boolean
  ready: number
  total: number
  /** stopping: the steps at work are being cut off. */
  phase: 'queued' | 'running' | 'paused' | 'stopping' | 'stopped' | 'done' | 'cancelled'
  live: boolean
  since?: number
  finishedAt?: number
  durationMs?: number
  tasks: Task[]
  open?: { task: string; steps: StepRow[]; outputs: Output[] }
  question?: Question
  moreQuestions: number
  /** The steps a halt has cut off. They start anew when the run goes on, by the requests named here. */
  cut?: { request: string; task: string; step: string }[]
  failure?: {
    task: string; node: string; step: string; reason: string
    /** How Autopilot lets the step run once more, if it does: together with the run, or in one of these ways. */
    again?: 'resume' | Way[]
    /** The provider no longer has the conversation the step had to continue. */
    lost?: boolean
    /** To run it again also ends a pause or a stop. */
    wakes?: boolean
    /** The attempt that failed has a log. */
    log?: boolean
    /** Of an agent that can be replaced before the step runs again, with the agent of that next call. */
    operation?: string; next?: Pick<Hand, 'name' | 'executor'>
  }
  result?: Result
}

/** A line in the list of runs. */
export interface Row {
  id: string
  title: string
  open: boolean
  mark: Mark
  phase?: Run['phase']
  /** Named only when it is not the branch of the project. */
  branch?: string
  ready?: number
  total?: number
  at?: number
  merged?: boolean
}

/** What the panel showed when the person pressed. A command never goes to another project or run. */
export interface Target {
  project: string
  run?: string
}

export interface View {
  /** The workspace, unless it has no Autopilot project. */
  id?: string
  kind: 'none' | 'empty' | 'reading' | 'run' | 'problem' | 'board'
  project: string
  branch: string
  problem?: { code: string; message: string }
  run?: Run
  /** The open queue behind the empty screen: all its tasks were removed. */
  queue?: string
  /** A driver was started and has not shown itself yet. */
  starting?: boolean
  /** The project has changed its definitions since this queue was created, and the queue keeps the old ones. */
  outdated?: boolean
  /** The shown run is not the current one: the person picked it in the list. */
  picked?: boolean
  /** Other open runs of this project that wait for an answer. */
  asks: { id: string; title: string }[]
  /** How many runs the project has, of all branches. */
  runs: number
  /** The list of runs while it is open. */
  rows?: Row[]
  session?: Session
  /** A choice for the next runs that this run did not take. */
  refused?: { agent: string; operation: string; message: string }
  /** All projects at once, while they are on screen instead of one. */
  board?: Board
  /** How many projects there are, and how much waits for the person in the others. */
  projects: number
  elsewhere: number
  /** The project was opened from the board. `at` counts from one and is there while it needs the person. */
  tour?: { at?: number; of: number }
  /** Orca itself stands in another project. */
  away?: boolean
}

export interface Item {
  key: string
  /** The number of the task. Missing when the title says the same. */
  number?: string
  title: string
  references: string[]
  problem?: string
}

interface Spot {
  project: string
  name: string
  /** Only where a project is on the board twice. */
  branch?: string
}

/** Something that waits for the person in one of the projects. */
export interface Need extends Spot {
  key: string
  run: string
  kind: 'question' | 'approval' | 'retry' | 'failure' | 'stopped'
  task: string
  step: string
  /** The question or the reason. Empty for an approval of criteria. */
  text: string
  ready: number
  total: number
  since?: number
}

export interface Work extends Spot {
  run: string
  marks: Mark[]
  now?: NonNullable<Task['now']> & { task: string }
  since?: number
}

/** A checked result that is not merged yet. */
export interface Take extends Spot {
  run: string
  tasks: number
  files: number
  added: number
  removed: number
}

/** A project that neither works nor needs anybody, with its last run. */
export interface Calm extends Spot {
  problem?: boolean
  phase?: Run['phase']
  ready?: number
  total?: number
  merged?: boolean
  at?: number
}

export interface Board {
  /** The longest wait first. */
  needs: Need[]
  works: Work[]
  takes: Take[]
  calm: Calm[]
}

/** What a workflow asks for before it starts. */
export interface Field {
  name: string
  /** A list has one text a line. */
  kind: 'text' | 'file' | 'number' | 'flag' | 'choice' | 'list'
  about?: string
  options?: string[]
  /** An empty text is fine too. */
  optional?: boolean
  /** Of a number. */
  min?: number
  max?: number
}

/** A workflow of the project that runs by itself, beside the queue. */
export interface Flow {
  name: string
  about?: string
  fields: Field[]
  /** The command for a terminal, when the panel has no field for one of the inputs. */
  command?: string
}

/** A Git package of the project. */
export interface Package {
  name: string
  /** Its tag or the beginning of its commit. */
  version: string
  /** autopilot.toml names the exact version, so an update does not touch it. */
  pinned: boolean
  /** What an update would do, once that is known. */
  change?: 'added' | 'updated' | 'removed'
  next?: string
}

export interface Packages {
  list: Package[]
  /** The installed ones are not those that autopilot.toml declares. */
  unsynced?: boolean
  /** The repositories were asked for new versions, and an update would change something. */
  checked?: boolean
  changed?: boolean
  /** autopilot.lock or autopilot.vendor are not committed. */
  dirty: boolean
  /** An open queue goes on with the versions it was created with. */
  queue?: boolean
}

export type Failure = { ok: false; code: string; message: string }
export type Reply = { ok: true } | Failure

declare module 'orca' {
  interface PluginRequests {
    /** The worker has no locale of its own, so the panel brings Orca's. */
    'view.get': { input: { locale: string }; output: View }
    /** Stays pending while the panel is on screen, so the worker follows details only then. */
    'panel.hold': { output: null }
    'runs.list': { input: Target & { open: boolean }; output: Reply }
    /** Null returns to the current run. */
    'runs.pick': { input: { project: string; run: string | null }; output: Reply }
    'task.open': { input: Target & { id: string | null }; output: Reply }
    'run.answer': { input: Target & { question: string; text: string }; output: Reply }
    'run.decide': { input: Target & { question: string; approve: boolean }; output: Reply }
    'run.pause': { input: Target; output: Reply }
    /** `again` names the requests of the steps that were cut off: the person lets them run once more. */
    'run.continue': { input: Target & { again?: string[] }; output: Reply }
    /** Cuts off the steps at work. The run can go on later. */
    'run.stop': { input: Target; output: Reply }
    /** Ends the run for good. Its history and what it has finished stay. */
    'run.cancel': { input: Target; output: Reply }
    'run.start': { input: Target; output: Reply }
    'run.screen': { input: Target; output: Reply }
    /** Starts the chosen agent on the question, the failure, the finished run or one step. */
    'run.discuss': { input: Target & { node?: string }; output: Reply }
    /** Without a node it is the attempt that has failed. */
    'session.open': { input: Target & { node?: string; attempt?: number }; output: Reply }
    'session.close': { output: Reply }
    /** Who does the steps of the run on screen, or of the next runs when it is over. */
    'crew.get': { input: Target; output: Crew | Failure }
    /** Changes the agent of an operation. With `keep` the next runs start with it too. */
    'crew.choose': { input: Target & { operation: string; choice: Choice; keep: boolean }; output: Crew | Failure }
    'crew.keep': { input: Target & { operation: string; keep: boolean }; output: Crew | Failure }
    'crew.models': { input: { executor: string }; output: Tuning['models'] }
    'bots.get': { output: Bots }
    'bots.choose': { input: { id: string }; output: Bots | Failure }
    'bots.test': { output: Reply }
    'agents.get': { output: Agents }
    'agents.choose': { input: { id: string }; output: Agents }
    'agents.tuning': { input: { agent: string }; output: Tuning }
    'agents.tune': { input: { agent: string; model?: string; effort?: string }; output: Tuning }
    /** Runs a failed step again. The token is that of the way the person has chosen. */
    'run.again': { input: Target & { node: string; token?: string }; output: Reply }
    /** The facts about the run and the commands to read more, for a conversation with any agent. */
    'run.brief': { input: Target & { node?: string }; output: { text: string } | Failure }
    'clipboard.write': { input: { text: string }; output: Reply }
    /** A piece of a result file in base64. */
    'file.read': { input: Target & { sha: string; from: number }; output: { data: string; size: number } | Failure }
    /** Opens the commit an approval is about. */
    'question.review': { input: Target; output: Reply }
    'result.review': { input: Target; output: Reply }
    'result.merge': { input: Target; output: Reply }
    'result.tidy': { input: Target; output: Reply }
    /**
     * The free tasks of a source. `source` is there only when the project has more than one, and
     * `sources` is missing when Autopilot is too old to name them.
     */
    'queue.items': { input: Target & { source?: string }; output: { items: Item[]; sources?: string[]; source?: string } | Failure }
    'queue.preview': { input: Target & { keys: string[]; source?: string }; output: { added: string[] } | Failure }
    'queue.add': { input: Target & { keys: string[]; source?: string }; output: Reply }
    /** Both only for a task that has not started. Without `before` it goes to the end. */
    'queue.move': { input: Target & { id: string; before?: string }; output: Reply }
    'queue.remove': { input: Target & { id: string }; output: Reply }
    /** The Git packages: the installed ones, what an update would change, and the update itself. */
    'packages.get': { input: { project: string }; output: Packages | Failure }
    'packages.check': { input: { project: string }; output: Packages | Failure }
    'packages.update': { input: { project: string }; output: Packages | Failure }
    /** The workflows that run beside the queue. They belong to the project, whatever run is on screen. */
    'flows.list': { input: { project: string }; output: { flows: Flow[] } | Failure }
    /** Checks the inputs and shows the steps. Nothing starts. */
    'flow.plan': { input: { project: string; name: string; values: Record<string, string> }; output: { steps: StepRow[] } | Failure }
    /** Starts it in a terminal and turns the panel to its run. */
    'flow.start': { input: { project: string; name: string; values: Record<string, string> }; output: Reply }
    /** Shows all projects, or goes back to the one that is open in Orca. */
    'board.open': { input: { open: boolean }; output: View }
    /** Opens a project from the board without switching Orca to it. */
    'board.visit': { input: { project: string; need?: string }; output: View | Failure }
    /** Goes on to the next one that needs the person, or back to the board. */
    'board.next': { output: View }
    'project.open': { input: { id: string }; output: Reply }
  }
  interface PluginPanelEvents {
    view: View
  }
}
