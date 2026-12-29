# Autopilot for Orca

[Autopilot](https://github.com/AlexanderGureev/autopilot) runs commands and AI agents through a workflow you define once, for example from a task to a checked Git commit. This plugin puts its runs in the Orca sidebar: you see how the work goes and step in only when you are needed.

![All projects at once, a queue at work with a choice of agents, and a question from an agent](assets/cover.png)

- **Follow the work.** See what runs, which agent does it and what the rest waits for. Press a step to read its log.
- **See all projects at once.** Press the logo or the item in the status bar: what needs you comes first, then what works and what is ready to merge. Settle questions one after another without switching projects in Orca.
- **Answer and approve.** Questions show up in the panel and the status bar. Discuss one with Claude, Codex or another agent before you decide.
- **Take the result.** Look at the changes in a separate workspace, then merge them.
- **Deal with failures.** Read the reason, ask an agent about it and, where Autopilot allows it, run the step again.
- **Change agents.** Press the agent of a step to give the work to another one, for example when a limit runs out. Remember the choice, and the next runs of the project start with it. `autopilot.toml` stays as it is.
- **Manage the queue.** Add tasks from any source of the project, start, pause and continue. Drag a task that has not started to another place, or remove it. Stop or cancel a run under ⋯, and what is already done can still be merged. Earlier runs stay at hand.
- **Run a workflow on its own.** Choose it under ⋯, fill in its inputs and look at the steps before they start. It runs beside the queue.
- **Keep packages up to date.** Under Settings, Packages shows the Git packages of the project. Check for new versions, then update them all.

## Install

1. Install [Autopilot](https://github.com/AlexanderGureev/autopilot#first-run) 1.6.1 or later, or 1.6.2 to change agents. Checking packages and choosing between several sources of tasks need the version after it. You also need Orca 1.4.300 or later.
2. Install the plugin. Orca lists the access it asks for and tells you how to approve it.

       orca plugin install AlexanderGureev/orca-autopilot

3. Open a project with an `autopilot.toml` file and choose Autopilot in the right sidebar. No such project yet? [Set one up](https://github.com/AlexanderGureev/autopilot#your-project).

## Good to know

- The plugin runs `ap`, `git` and `orca` with your permissions. It has no telemetry and makes no network requests of its own.
- It works with projects on this computer, in English and Russian.
- The agents to choose from are those in `[agents]` of `autopilot.toml`. A remembered choice reaches a run started outside the panel within a few seconds, while Orca is open. A step that has already started keeps its agent.
- If `ap` is not in `~/.local/bin`, set its path in the plugin's settings in Orca. Runs under a custom `XDG_STATE_HOME` are not visible.

[Development](DEVELOPMENT.md) · [MIT](LICENSE)
