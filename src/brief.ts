// What an agent has to know to talk about a run: the facts on screen and the commands to read more.
import type { Run } from './protocol.ts'
import type { Words } from './text.ts'

const TASKS = 40
const REASON = 600

export interface About {
  words: Words
  /** The command as a shell takes it. */
  ap: string
  project: string
  path: string
  branch: string
  run: Run
  /** The step on screen and the node its log belongs to. */
  step?: { name: string; task: string; node: string }
  quoted(text: string): string
}

export function brief({ words, ap, project, path, branch, run, step, quoted }: About): string {
  const say = words.brief
  const { question, failure, result } = run
  const line = (one: Run['tasks'][number]) => {
    const facts = [words.marks[one.mark], one.ms !== undefined && words.took(one.ms), one.agents.join(', '), one.conflict && say.conflict]
    return `- ${[one.id !== '1' && one.id, one.key, one.name].filter(Boolean).join(' ')}: ${facts.filter(Boolean).join(', ')}`
  }
  const time = run.durationMs === undefined ? '' : `, ${words.span(run.durationMs)}`
  const state = `${say.phase[run.phase]}. ${(run.direct ? words.steps : words.done)(run.ready, run.total)}${time}.`
  const id = `--run ${run.id}`

  return [
    say.about(run.title, project, branch),
    [
      state,
      result && say.result(result.merged, result.branch, `${words.files(result.files)}, +${result.added} −${result.removed}`)
    ].filter(Boolean).join(' '),
    run.tasks.length > 1 && run.tasks.slice(0, TASKS).map(line).concat(run.tasks.length > TASKS ? ['- …'] : []).join('\n'),
    step && say.step(step.name, step.task),
    question && !step && [say.question(question.task), question.text, question.criteria?.text].filter(Boolean).join('\n'),
    failure && !step && `${say.failure(failure.step, failure.task)}${failure.reason ? `\n${failure.reason.slice(0, REASON)}` : ''}`,
    [
      say.read(path),
      `- ${ap} status ${id}`,
      question && !step && `- ${ap} show ${quoted(question.id)} ${id}`,
      step && `- ${ap} logs ${quoted(step.node)} ${id} --tail 200`,
      (step || failure) && `- ${ap} inspect ${quoted(step?.node ?? failure!.node)} ${id}`,
      `- ${ap} events ${id} --timeline`
    ].filter(Boolean).join('\n'),
    say.rules
  ].filter(Boolean).join('\n\n')
}
