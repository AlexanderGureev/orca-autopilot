# Autopilot for Orca

[Autopilot](https://github.com/AlexanderGureev/autopilot) runs commands and AI agents through a workflow you define once, for example from a task to a checked Git commit. This plugin puts its runs in the Orca sidebar: you see how the work goes and step in only when you are needed.

![All projects at once, a queue at work with a choice of agents, and a question from an agent](assets/cover.png)

- **Follow the work.** See what runs, which agent does it and what the rest waits for. Press a step to read its log.
- **See all projects at once.** Press the logo or the item in the status bar: what needs you comes first, then what works and what is ready to merge. Settle questions one after another without switching projects in Orca.
- **Answer and approve.** Questions show up in the panel and the status bar. Discuss one with Claude, Codex or another agent before you decide.
- **Take the result.** Look at the changes in a separate workspace, then merge them.
- **Deal with failures.** Read the reason, ask an agent about it and, where Autopilot allows it, run the step again. An agent can go on in the same session or start a new one, and the files stay either way.
- **Change agents.** Press the agent of a step to give the work to another one, for example when a limit runs out. Remember the choice, and the next runs of the project start with it. `autopilot.toml` stays as it is.
- **Manage the queue.** Add tasks from any source of the project, start, pause and continue. Drag a task that has not started to another place, or remove it. Stop or cancel a run under ⋯, and what is already done can still be merged. Earlier runs stay at hand.
- **Run a workflow on its own.** Choose it under ⋯, fill in its inputs and look at the steps before they start. It runs beside the queue.
- **Keep packages up to date.** Under Settings, Packages shows the Git packages of the project. Check for new versions, then update them all.

## Telegram

Answer agents, accept results and follow all your projects from the phone. The plugin sends the alerts, and a bot of Orca acts on your replies. It needs Orca 1.4.324 or later, and the computer has to be on with Orca running.

| The alert | You reply | What happens |
| --- | --- | --- |
| 🟠 Question | your answer | The agent gets it, and the run continues |
| 🟠 Your decision | “accept” or “reject” | The version in the alert is accepted or not, and the run continues |
| 🔴 Failed | “continue session”, “new session” or “give it to another agent”, as the alert offers | The step runs once more in that way |
| ⚠️ Waiting to be continued | “continue” | The run goes on, and steps that were cut off start anew |
| ✅ Done | “merge” | The result comes into its branch |

Use Reply, so that the bot sees which run you mean. You can also ask anything else: what has changed, why a step failed, what is going on in all projects. What you do yourself, such as a pause or a cancellation, sends no alert.

1. Create a bot in Orca on this computer. Give it only the Telegram connector, keep **Who can ask** set to **Only you** and send it a private message.
2. Copy [BOT.md](BOT.md) into the bot's `SOUL.md` and the [Autopilot skill](https://github.com/AlexanderGureev/autopilot/tree/main/skills/autopilot) to `skills/autopilot` in its folder. The bot acts with your permissions, so choose an agent and a permission mode you trust. Turn off Look around and Memory upkeep if you don't want scheduled model work.
3. Choose the bot in the panel under **Settings → Telegram** and send a test.

Alerts are off until you choose a bot. They come from the local projects Orca knows, even with the panel closed. Questions, reasons of failures and short results are quoted and may contain private text. Full logs and inputs are never sent, and the token of the connector stays in Orca. Changes that came and went while Orca was closed can be missed, and a crash at the wrong moment can repeat an alert.

## Install

1. Install [Autopilot](https://github.com/AlexanderGureev/autopilot#first-run) 1.6.1 or later, or 1.6.2 to change agents. Checking packages needs the version after it, and choosing the session of a retry needs 1.7.1. You also need Orca 1.4.300 or later.
2. Install the plugin. Orca lists the access it asks for and tells you how to approve it.

       orca plugin install AlexanderGureev/orca-autopilot

3. Open a project with an `autopilot.toml` file and choose Autopilot in the right sidebar. No such project yet? [Set one up](https://github.com/AlexanderGureev/autopilot#your-project).

## Good to know

- The plugin runs `ap`, `git` and `orca` with your permissions. It has no telemetry and makes no network requests of its own.
- It works with projects on this computer, in English and Russian.
- The agents to choose from are those in `[agents]` of `autopilot.toml`. A remembered choice reaches a run started outside the panel within a few seconds, while Orca is open. A step that has already started keeps its agent.
- If `ap` is not in `~/.local/bin`, set its path in the plugin's settings in Orca. Runs under a custom `XDG_STATE_HOME` are not visible.

[Development](DEVELOPMENT.md) · [MIT](LICENSE)
