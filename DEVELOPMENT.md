# Development

## How it works

The plugin reads `ap … --json` and runs `ap` commands. It keeps no run state and decides nothing itself. A run started from the panel has no terminal: its driver is a process with a session of its own, so neither reloading the plugin nor quitting Orca stops it. The person's shell starts it, because agents need the proxy, the certificates and the variables from its profile. Such a driver ends when only a person can move the run on, and an answer or a new task starts the next one. “Graph and sessions” opens `ap watch` in a terminal.

`src/worker.ts` follows runs and runs commands. `src/story.ts` reads the event log, where times and outcomes come from, `src/graph.ts` turns the plan into the steps a person follows and `src/view.ts` the rest of Autopilot's JSON into the view. `src/panel.ts` draws it, `src/sort.ts` lets a person drag its tasks, `src/scene.ts` points the camera at the factory, and `src/protocol.ts` is the contract between them. `src/board.ts` puts all projects on one screen. A project opened from there is shown while Orca stays in another one, so the worker asks for the project on screen and not for the focused one. `src/flows.ts` turns the inputs of a workflow into fields and its plan into the steps shown before a start. `src/packages.ts` compares the Git packages with those of `ap sync --dry-run`. `src/crew.ts` changes agents with `ap switch`. The choice for the next runs lives in the settings by project. Every new run gets it once, with the same command.

`src/notifications.ts` follows the worker's history and watch updates. It reads the whole attention list, including problems the board defers. What the person has done themselves, a pause, a stop or a cancellation, is no news. A closed history row also covers workflows that finished between scans, and it is newer than the summary that was read while the run worked. A message takes its facts from the same functions as the panel. It ends with a code: the ID of a request, which ends with the ID of its run, or that of the run. Between an answer and the resume no driver works either, so a run counts as waiting only after two quiet minutes. `BOT.md` tells the bot what the replies mean. When a message changes, change its table too. The selected bot ID is a setting. The plugin's private storage holds identities for the initial scan and for alerts already queued. A run ID is local to this host. Keep that host with the ID if adding remote sources. Messages reach the local Orca CLI on stdin. The factory in the header and on a screen without tasks is the one of the site: `src/factory.ts` follows `docs/factory.js` from the Autopilot repository, and `src/shaft.ts` is its `docs/assets/shaft.webp`, smaller.

`ap move` and `ap remove` take no run, so the worker first checks that the queue of the branch is the one on screen. Autopilot refuses a change when the queue has moved on while it was checked, and a working driver moves it often, so the worker tries again for a few seconds. After a stop Autopilot asks about every step it has cut off. The panel shows them together, and one press on “Continue” allows exactly the steps it has named.

A failed agent runs again on the terms of `ap retry`. `src/failure.ts` reads them for the panel and for the alerts, so both offer the same. The worker does it once for every version of the run, and the panel shows a button for each of `sessionChoices` in their order. A token goes back only with the way it came with. After `version_conflict` the ways stay on screen with new terms, and the person presses again. Autopilot before 1.7.1 gives a single `confirmation`, and then there is one “Run again”. What the panel says about a lost session comes from the outcome of the attempt and never from the words of an error.

The marks of Claude, Codex, OpenCode and Antigravity in `src/marks.ts` belong to their owners and only tell which agent works.

## Checks

    npm install
    orca plugin types .
    npm run types
    orca plugin test .
    for route in queue question waiting return accept approval history session settings crew board start arrange stop cancel workflow sources packages failure missing flow conflict killed; do bun dev/tour.mts $route & done; wait

Orca runs the worker on Bun, and Bun reads the output of programs differently, so walk the routes on Bun too. `orca plugin test` runs on Node and does not see that.

`dev/tour.mts` walks the real worker and panel through the demo queue in a headless Chromium and saves pictures to `dev/shots/`. `bun dev/cover.mts` puts three of them together as `assets/cover.png`. The route `readme` makes the picture for the README of Autopilot. `CHROME` sets the browser, `LOCALE=ru` checks the Russian text and `WIDTH=280` a narrow panel.

The demo shop has stand-in agents. It calls no models and keeps its own state. The routes `failure` and `board` need Autopilot 1.7.1.

    demo/reset

`DEMO_EXTRA=1 demo/reset` adds a second source of tasks and four packages: two have a new version, one has none and one is pinned. The routes `sources` and `packages` do the same. `AUTOPILOT_BIN` names a build of Autopilot that is not installed, and the shop keeps a copy of it.

Load this folder in Orca with `orca plugin dev load .`, set the plugin's Autopilot command to the full path of `demo/ap` and add `~/.local/share/orca-autopilot-demo/shop` as a project. In other projects `demo/ap` is the installed `ap`.
