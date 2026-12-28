# Autopilot for Orca

[Autopilot](https://github.com/AlexanderGureev/autopilot) runs commands and AI agents through a workflow you define once, for example from a task to a checked Git commit. This plugin puts its runs in the Orca sidebar: you see how the work goes and step in only when you are needed.

![The panel while the queue works, when an agent asks and when the result is ready](assets/cover.png)

- **Follow the work.** See what runs, which agent does it and what the rest waits for. Press a step to read its log.
- **Answer and approve.** Questions show up in the panel and the status bar. Discuss one with Claude, Codex or another agent before you decide.
- **Take the result.** Look at the changes in a separate workspace, then merge them.
- **Deal with failures.** Read the reason, ask an agent about it and, where Autopilot allows it, run the step again.
- **Manage the queue.** Add tasks, start, pause and continue. Earlier runs stay at hand.

## Install

1. Install [Autopilot](https://github.com/AlexanderGureev/autopilot#first-run) 1.6.1 or later. You also need Orca 1.4.300 or later.
2. Install the plugin. Orca lists the access it asks for and tells you how to approve it.

       orca plugin install AlexanderGureev/orca-autopilot

3. Open a project with an `autopilot.toml` file and choose Autopilot in the right sidebar. No such project yet? [Set one up](https://github.com/AlexanderGureev/autopilot#your-project).

## Good to know

- The plugin runs `ap`, `git` and `orca` with your permissions. It has no telemetry and makes no network requests of its own.
- It works with projects on this computer, in English and Russian.
- If `ap` is not in `~/.local/bin`, set its path in the plugin's settings in Orca. Runs under a custom `XDG_STATE_HOME` are not visible.

[Development](DEVELOPMENT.md) · [MIT](LICENSE)
