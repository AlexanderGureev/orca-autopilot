# Development

## How it works

The plugin reads `ap … --json` and runs `ap` commands. It keeps no run state and decides nothing itself. A run started from the panel lives in an Orca terminal, so reloading the plugin does not stop it.

`src/worker.ts` follows runs and runs commands. `src/story.ts` reads the event log, where times and outcomes come from, `src/graph.ts` turns the plan into the steps a person follows and `src/view.ts` the rest of Autopilot's JSON into the view. `src/panel.ts` draws it, `src/scene.ts` points the camera at the factory, and `src/protocol.ts` is the contract between them. `src/board.ts` puts all projects on one screen. A project opened from there is shown while Orca stays in another one, so the worker asks for the project on screen and not for the focused one. `src/crew.ts` changes agents with `ap switch`. The choice for the next runs is the only thing about runs that the plugin keeps itself: it lives in the settings by project, and every new run gets it once, with the same command. The factory in the header and on a screen without tasks is the one of the site: `src/factory.ts` follows `docs/factory.js` from the Autopilot repository, and `src/shaft.ts` is its `docs/assets/shaft.webp`, smaller.

The marks of Claude, Codex, OpenCode and Antigravity in `src/marks.ts` belong to their owners and only tell which agent works.

## Checks

    npm install
    orca plugin types .
    npm run types
    orca plugin test .
    for route in queue question return accept approval history session settings crew board start failure missing flow conflict killed; do node dev/tour.mts $route & done; wait

`dev/tour.mts` walks the real worker and panel through the demo queue in a headless Chromium and saves pictures to `dev/shots/`. `node dev/cover.mts` puts three of them together as `assets/cover.png`. The route `readme` makes the picture for the README of Autopilot. `CHROME` sets the browser, `LOCALE=ru` checks the Russian text and `WIDTH=280` a narrow panel.

The demo shop has stand-in agents. It calls no models and keeps its own state.

    demo/reset

Load this folder in Orca with `orca plugin dev load .`, set the plugin's Autopilot command to the full path of `demo/ap` and add `~/.local/share/orca-autopilot-demo/shop` as a project. In other projects `demo/ap` is the installed `ap`.
