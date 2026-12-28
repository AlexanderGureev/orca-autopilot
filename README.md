# Autopilot for Orca

A sidebar panel for [Autopilot](https://github.com/AlexanderGureev/autopilot): the queue of the focused project, questions from agents and the checked result.

![The panel while the queue works, when an agent asks and when the result is ready](assets/cover.png)

- See which tasks run, who works on them and what they wait for.
- Answer a question or approve a version without leaving your tab, or discuss it first with any agent Orca has found, on the model and effort you pick for it..
- Open the result as a separate workspace, merge it after a confirmation and delete that workspace. One with edits of yours stays.
- Open the log of a step to see what its agent says and does, live or afterwards.
- Look through the earlier runs of the project and find results that are not merged yet.
- The status bar shows when any of your projects needs an answer.

The graph and the sessions open in `ap watch`.

## Install

You need Orca 1.4.300 or later and Autopilot 1.6.1 or later.

    orca plugin install AlexanderGureev/orca-autopilot

Orca lists the access the plugin asks for and waits for your approval. The plugin runs `ap` and `git` as you. It adds no telemetry and makes no network requests of its own.

It works with projects on this computer. The panel speaks English and Russian and follows the language of Orca until you choose one in its settings. If `ap` is not in `~/.local/bin`, set its path in the plugin's settings in Orca. Orca does not pass `XDG_STATE_HOME` to plugins, so a run stored under a custom state directory is not visible.

## How it works

The plugin reads `ap … --json` and runs `ap` commands. It keeps no run state and decides nothing itself. A run started from the panel lives in an Orca terminal, so reloading the plugin does not stop it.

`src/worker.ts` follows runs and runs commands, `src/view.ts` turns Autopilot's JSON into the view, `src/panel.ts` draws it and `src/protocol.ts` is the contract between them.

## Development

    npm install
    orca plugin types .
    npm run types
    orca plugin test .
    for route in queue question return accept approval history session settings failure missing; do node dev/tour.mts $route & done; wait

`dev/tour.mts` walks the real worker and panel through the demo queue in a headless Chromium and saves pictures to `dev/shots/`. `CHROME` sets the browser and `LOCALE=ru` checks the Russian text.

The demo shop has stand-in agents. It calls no models and keeps its own state.

    demo/reset

Load this folder in Orca with `orca plugin dev load .`, set the plugin's Autopilot command to the full path of `demo/ap` and add `~/.local/share/orca-autopilot-demo/shop` as a project. In other projects `demo/ap` is the installed `ap`.
