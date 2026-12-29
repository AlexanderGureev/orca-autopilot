# Development

## How it works

The plugin reads `ap … --json` and runs `ap` commands. It keeps no run state and decides nothing itself. A run started from the panel has no terminal: its driver is a process with a session of its own, so neither reloading the plugin nor quitting Orca stops it. The person's shell starts it, because agents need the proxy, the certificates and the variables from its profile. Such a driver ends when only a person can move the run on, and an answer or a new task starts the next one. “Graph and sessions” opens `ap watch` in a terminal.

`src/worker.ts` follows runs and runs commands. `src/story.ts` reads the event log, where times and outcomes come from, `src/graph.ts` turns the plan into the steps a person follows and `src/view.ts` the rest of Autopilot's JSON into the view. `src/panel.ts` draws it, `src/sort.ts` lets a person drag its tasks, `src/scene.ts` points the camera at the factory, and `src/protocol.ts` is the contract between them. `src/board.ts` puts all projects on one screen. A project opened from there is shown while Orca stays in another one, so the worker asks for the project on screen and not for the focused one. `src/flows.ts` turns the inputs of a workflow into fields and its plan into the steps shown before a start. `src/packages.ts` compares the Git packages with those of `ap sync --dry-run`. `src/crew.ts` changes agents with `ap switch`. The choice for the next runs is the only thing about runs that the plugin keeps itself: it lives in the settings by project, and every new run gets it once, with the same command. The factory in the header and on a screen without tasks is the one of the site: `src/factory.ts` follows `docs/factory.js` from the Autopilot repository, and `src/shaft.ts` is its `docs/assets/shaft.webp`, smaller.

`ap move` and `ap remove` take no run, so the worker first checks that the queue of the branch is the one on screen. Autopilot refuses a change when the queue has moved on while it was checked, and a working driver moves it often, so the worker tries again for a few seconds. After a stop Autopilot asks about every step it has cut off. The panel shows them together, and one press on “Continue” allows exactly the steps it has named.

The marks of Claude, Codex, OpenCode and Antigravity in `src/marks.ts` belong to their owners and only tell which agent works.

## Checks

    npm install
    orca plugin types .
    npm run types
    orca plugin test .
    for route in queue question waiting return accept approval history session settings crew board start arrange stop cancel workflow sources packages failure missing flow conflict killed; do bun dev/tour.mts $route & done; wait

Orca runs the worker on Bun, and Bun reads the output of programs differently, so walk the routes on Bun too. `orca plugin test` runs on Node and does not see that.

`dev/tour.mts` walks the real worker and panel through the demo queue in a headless Chromium and saves pictures to `dev/shots/`. `bun dev/cover.mts` puts three of them together as `assets/cover.png`. The route `readme` makes the picture for the README of Autopilot. `CHROME` sets the browser, `LOCALE=ru` checks the Russian text and `WIDTH=280` a narrow panel.

The demo shop has stand-in agents. It calls no models and keeps its own state.

    demo/reset

`DEMO_EXTRA=1 demo/reset` adds a second source of tasks and four packages: two have a new version, one has none and one is pinned. The routes `sources` and `packages` do the same. `AUTOPILOT_BIN` names a build of Autopilot that is not installed, and the shop keeps a copy of it.

Load this folder in Orca with `orca plugin dev load .`, set the plugin's Autopilot command to the full path of `demo/ap` and add `~/.local/share/orca-autopilot-demo/shop` as a project. In other projects `demo/ap` is the installed `ap`.
