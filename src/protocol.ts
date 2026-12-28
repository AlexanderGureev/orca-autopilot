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
}

export interface StepRow {
  id: string
  kind: Kind
  /** Empty for the rows of a commit. */
  name: string
  /** The agent or the program. */
  who: string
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
  /** Counted from zero. */
  attempt: number
  attempts: number
  live: boolean
  /** The beginning is left out. */
  cut: boolean
  entries: Entry[]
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

export interface Run {
  id: string
  /** Task numbers of a queue or the name of a direct workflow. Empty for a queue without tasks. */
  title: string
  direct: boolean
  ready: number
  total: number
  phase: 'queued' | 'running' | 'paused' | 'stopped' | 'done' | 'cancelled'
  live: boolean
  since?: number
  finishedAt?: number
  durationMs?: number
  tasks: Task[]
  open?: { task: string; steps: StepRow[]; outputs: Output[] }
  question?: Question
  moreQuestions: number
  /** `again` is how Autopilot lets the step run once more, if it does. */
  failure?: { task: string; node: string; step: string; reason: string; again?: 'resume' | 'retry' }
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
  kind: 'none' | 'empty' | 'reading' | 'run' | 'problem'
  project: string
  branch: string
  problem?: { code: string; message: string }
  run?: Run
  /** A driver was started and has not shown itself yet. */
  starting?: boolean
  /** The shown run is not the current one: the person picked it in the list. */
  picked?: boolean
  /** Other open runs of this project that wait for an answer. */
  asks: { id: string; title: string }[]
  /** How many runs the project has, of all branches. */
  runs: number
  /** The list of runs while it is open. */
  rows?: Row[]
  session?: Session
  /** Other projects with an open question. */
  others: { id: string; name: string }[]
}

export interface Item {
  key: string
  title: string
  references: string[]
  problem?: string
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
    'run.continue': { input: Target; output: Reply }
    'run.start': { input: Target; output: Reply }
    'run.screen': { input: Target; output: Reply }
    /** Starts the chosen agent on the question, the failure, the finished run or one step. */
    'run.discuss': { input: Target & { node?: string }; output: Reply }
    'session.open': { input: Target & { node: string; attempt?: number }; output: Reply }
    'session.close': { output: Reply }
    'agents.get': { output: Agents }
    'agents.choose': { input: { id: string }; output: Agents }
    'agents.tuning': { input: { agent: string }; output: Tuning }
    'agents.tune': { input: { agent: string; model?: string; effort?: string }; output: Tuning }
    /** Asks for the terms of a retry. Autopilot gives a token when an agent has to start again. */
    'run.offer': { input: Target & { node: string }; output: { token?: string } | Failure }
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
    'queue.items': { input: Target; output: { items: Item[] } | Failure }
    'queue.preview': { input: Target & { keys: string[] }; output: { added: string[] } | Failure }
    'queue.add': { input: Target & { keys: string[] }; output: Reply }
    'project.open': { input: { id: string }; output: Reply }
  }
  interface PluginPanelEvents {
    view: View
  }
}
