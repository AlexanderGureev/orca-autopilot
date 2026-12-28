// What the panel and the worker say to each other. Both sides include this file.
export type Mark = 'done' | 'run' | 'ask' | 'fail' | 'wait' | 'cancel'

export interface Task {
  id: string
  /** Empty for a direct workflow: it is one task without a number. */
  key: string
  name: string
  mark: Mark
  /** Keys of the unfinished tasks this one waits for. */
  after: string[]
}

export interface StepRow {
  id: string
  /** Empty for the row that stands for the Git steps of the commit. */
  name: string
  who: string
  mark: Mark
  lane: number
  /** Indexes of the rows this one follows. */
  from: number[]
  since?: number
  /** The step whose log this row opens. Missing until the step has started. */
  log?: string
  said?: string
  returns: number
}

export type Entry =
  | { kind: 'message'; text: string }
  | { kind: 'output'; text: string }
  | { kind: 'acts'; items: { name: string; ok?: boolean }[]; count: number }
  | { kind: 'notice'; code: string; text: string }

/** The log of one step while it is open. */
export interface Session {
  node: string
  task: string
  name: string
  who: string
  mark: Mark
  since?: number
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
  /** The candidate an approval is about. */
  candidate?: { version: string; files: number; added: number; removed: number }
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
  open?: { task: string; steps: StepRow[] }
  question?: Question
  moreQuestions: number
  failure?: { task: string; step: string; reason: string }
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
