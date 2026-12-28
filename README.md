# Autopilot for Orca

A sidebar panel for [Autopilot](https://github.com/AlexanderGureev/autopilot): the queue of the focused project, questions from agents and the checked result.

![The panel while the queue works, when an agent asks and when the result is ready](assets/cover.png)

- See which tasks run, which agent or program works on them, for how long and what they wait for.
- Follow any workflow: programs, the items of a `foreach`, nested workflows, skipped steps and approvals. The agent that resolves a merge conflict has a line and a log of its own.
- Answer a question without leaving your tab, or discuss it first with any agent Orca has found, on the model and effort you pick for it.
- Approve a version with its criteria, documents and changes in sight.
- Open the result as a separate workspace, merge it after a confirmation and delete that workspace. One with edits of yours stays.
- Open the log of a step to see what its agent says and does, or what a program printed and returned, live or afterwards.
- Read the result of a workflow that ends in text or files, and save the files.
- After a failure read the reason and run the step again when Autopilot allows it.
- Copy the facts of a run and the commands to read more, and paste them to any agent.
- Look through the earlier runs of the project and find results that are not merged yet.
- The status bar shows when any of your projects needs an answer.

The graph and the sessions open in `ap watch`.

## Install

You need Orca 1.4.300 or later and Autopilot 1.6.1 or later.

    orca plugin install AlexanderGureev/orca-autopilot

Orca lists the access the plugin asks for and waits for your approval. The plugin runs `ap`, `git` and `orca` as you: `orca` lists and starts agents and deletes the workspaces opened for review. It adds no telemetry and makes no network requests of its own.

It works with projects on this computer. The panel speaks English and Russian and follows the language of Orca until you choose one in its settings. Autopilot may be installed later, the panel finds it. If `ap` is not in `~/.local/bin`, set its path in the plugin's settings in Orca. Orca does not pass `XDG_STATE_HOME` to plugins, so a run stored under a custom state directory is not visible.

## How it works

The plugin reads `ap … --json` and runs `ap` commands. It keeps no run state and decides nothing itself. A run started from the panel lives in an Orca terminal, so reloading the plugin does not stop it.

`src/worker.ts` follows runs and runs commands. `src/story.ts` reads the event log, where times and outcomes come from, `src/graph.ts` turns the plan into the steps a person follows and `src/view.ts` the rest of Autopilot's JSON into the view. `src/panel.ts` draws it, with the header in `src/scene.ts`, and `src/protocol.ts` is the contract between them. The walls of the workshop in the header, `src/factory.ts`, are a part of `docs/assets/shaft.webp` from the Autopilot repository.

The marks of Claude, Codex, OpenCode and Antigravity in `src/marks.ts` belong to their owners and only tell which agent works.

## Development

    npm install
    orca plugin types .
    npm run types
    orca plugin test .
    for route in queue question return accept approval history session settings failure missing flow conflict killed; do node dev/tour.mts $route & done; wait

`dev/tour.mts` walks the real worker and panel through the demo queue in a headless Chromium and saves pictures to `dev/shots/`. `node dev/cover.mts` puts three of them together as `assets/cover.png`. `CHROME` sets the browser, `LOCALE=ru` checks the Russian text and `WIDTH=280` a narrow panel.

The demo shop has stand-in agents. It calls no models and keeps its own state.

    demo/reset

Load this folder in Orca with `orca plugin dev load .`, set the plugin's Autopilot command to the full path of `demo/ap` and add `~/.local/share/orca-autopilot-demo/shop` as a project. In other projects `demo/ap` is the installed `ap`.
