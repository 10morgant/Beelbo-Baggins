# Developing the Bilbo extension

Developer notes. The user-facing description is in [README.md](README.md), which is what ships inside the extension; this file is not packaged.

**Want the full picture, or to rebuild it by hand?** Read the guide in [architecture/](architecture/00-README.md): it explains every design decision and every VS Code concept used, in the order you would build it. This file is the short version.

## Setup

```sh
bun install
bun run typecheck
bun test            # core logic, adapter, runner (runner/adapter tests use ../bb/.venv: run `uv sync` in bb first)
bun run build       # bundles src/ into dist/extension.js
bun run package     # build + .vsix
```

Open **this folder** in VS Code and press F5 (“Run Extension”) to try it in an Extension Development Host. Install a package with `code --install-extension bilbo-vscode-<version>.vsix --force`, then reload the window: VS Code only reads an extension's views and commands when the extension host starts, so a new `.vsix` doesn't show new views in an already-running window.

No runtime npm dependencies: `devDependencies` only (TypeScript, types, vsce). The bundle is a single `dist/extension.js`, so it works offline.

Two things to remember:

- The extension runs the `bilbo` installed in `../bb/.venv`. After changing `bb` source, run `uv sync --reinstall-package bilbo` there.
- vsce refuses relative links in README.md unless a repository is configured, so keep paths in the README as plain code text.

## Changing things: `src/constants.ts`

Everything you are likely to want to change is in one file, in numbered sections:

0. **Tool**: the tool's name and label (`TOOL.name`, `TOOL.label`), its sub-commands (`set-device`, `get-info`, `build`, `test`, `analyse`, `repl`, `telnet`, `get`, `put`) and flags, and `INFO_SOURCE`. Everything the extension types or runs comes from here, so a differently named tool only needs this section. These are changed in code only, not in VS Code settings.
1. **Layout**: `.venv`, the state folder (`.bilbo`), `device.yaml`, `testing/tests` names
2. **Terminal**: the terminal's name and wait times, and the status bar run button text (`RUN_BUTTON_TEXT`)
3. **Marks**: built-in pytest marks
4. **Devices**: the device picker list
5. **Params**: `PARAMS`, the optional arguments commands can take (flag / value / raw, prompts, validation, shared, pinned)
5a. **Commands**: `STEP_DEFS`, the one place a command is declared (see below), plus `SECTIONS` and the default ticks
5b. **Device files**: `REMOTE`, how get/put browse the device over `bilbo telnet`
5c. **Terminals**: `TERMINAL_PROFILES`, tools that get a terminal of their own (dropdown entry + command)
2b. **Settings defaults**: `SETTINGS` (history sizes, test CodeLens, which panels are shown, the get/put picker), mirrored by `contributes.configuration` in `package.json` (a test checks they agree)
6. **Custom**: the folder the built-in *clear folder* command empties (`~` = home), its name, whether it asks first (`CLEAR_FOLDER_CONFIRM`), and `VARIABLES` (the `{name}` placeholders usable in commands)
7. **Device links**: all-devices URL, per-device URL template, device → site id map
8. **Branch links**: Jira ticket formats, Jira and Bitbucket URL templates

The URLs are `example.com` placeholders until real ones are put in. `{id}`, `{key}` and `{branch}` in the templates are replaced; `{branch}` is URL-encoded as one value. `TICKET_FORMATS` is a list of regexes (first match wins, group 1 = ticket key); the shipped ones match `ABC-123-x`, `feature/ABC-123-x` and `user/ABC-123/x`.

The static labels and command ids in `package.json` ("Bilbo", `bilbo.setDevice`, ...) can't come from code: VS Code reads them before any code runs, so rename those in that file.

After editing, `bun run build` (or `package`) and reload the window. The other source files only contain logic. A test fails if a URL, the scratch path, or the tool's name/sub-commands are written outside `constants.ts`. The Python side's device → firmware map is separate: `FIRMWARE` in `bb/src/bilbo/cli.py`.

### Adding a command

Add one line to `STEP_DEFS`; nothing else needs touching:

```ts
{ id: "lint", description: "run the linter", icon: "checklist", color: "charts.orange", section: "command" },
```

`id` is the name in the view and the tool command it runs (`command: ["x", "y"]` overrides that). `section` decides the rest: `command` rows get a checkbox and join the chain in list order, `tool` rows are run-only, `modifier` rows add a `flag` to `test` and/or a leading `command`. A `tool` row with `verbatim: "some shell line"` runs that line exactly as written (no tool name), like a custom command. The `StepId` type, label, checkbox, run button (`standalone`) and chain membership (`chain`) are all derived. Nothing in the code is specific to one command: what a command does beyond its words is declared on its row. `params` lists the optional arguments it takes (see *Params* below), and the flags `last` (always last, can't be moved), `passthrough` (its arguments go after `--`), `marks` (takes the ticked pytest marks and shows the mark list), `files` (takes the test files from "Run with ..." and the CodeLens `-k`) and `modifierFlags` (gets the flag of every ticked modifier) switch behaviour on. `test` has all of them; `build` has only params. `CHAIN_RULES` (after `DEFAULT_STEPS`) holds the order warnings. A section with nothing in it is not shown.

### Params
`PARAMS` (the section before the commands) declares every optional argument once; a command lists the ids it accepts in `params`, or `{ id, pinned: true }` to always show it. A param is `kind`: `flag` (`--release`), `value` (`-j 8`, or positional without a `flag`; with `prompt`, `placeholder`, `default`, `pattern`/`patternHint`, `equals` for `-j=8`, `each` to repeat the flag per word, `askEachRun`, `shared`) or `raw` (free text split like a shell, no flag). `leading` puts it before the modifier flags. `required` (value / raw only) makes it always shown like a pinned one and asked for before the command runs if it has no value (`missingRequired`, asked in `prepareContext`); with `askEachRun` it is asked every run. A `value` with no `flag` is a positional argument (`entryArgs` emits just the value; `each` gives one positional per word); position on the command line is the order of the command's `params` (custom arguments always come last). The shipped `set-device` command is a worked example: its `firmware` (optional `--firmware` value, only in the + list) and `deviceName` (required, ask-every-time positional with a pattern) params, listed in that order because options must come before positionals. There is a commented `jobs` example at the end of `PARAMS`: uncomment it and add `"jobs"` to a command's `params` and the + list, the prompt, validation, saving and the chain all follow, with no other file to touch. `LEGACY_PARAMS` maps the settings of earlier versions to params so saved state keeps working.

## How it fits together

| File | Purpose |
| --- | --- |
| `src/constants.ts` | **Edit me**: every value you'd want to change |
| `src/toolAdapter.ts` | **Edit me**: how the device is set (`setDevice`) and where device/firmware are read from (`readDeviceInfo`: the status file or `get-info --json`) |
| `src/core.ts` | Pure logic: paths, argument and chain building, quoting, shell detection. No `vscode` import, so `bun test` covers it |
| `src/terminalProfiles.ts` | How a terminal profile is launched: direct or via a shell (pure) |
| `src/terminal.ts` | The terminal pool: pick an idle terminal or open one, track busy, wait for it to settle, send commands |
| `src/runner.ts` | Quiet `execFile` of the tool, and git helpers (branch, HEAD path) |
| `src/store.ts` | Persistent state in VS Code's global state (folder, custom marks/devices/commands, ticks, args) |
| `src/views.ts` | The commands tree view |
| `src/history.ts` | Pure history list logic (dedupe, cap, relative times) |
| `src/testLens.ts` | CodeLens above test functions (`findTests` in `core.ts` finds them) |
| `src/devicesView.ts` | The Devices tree |
| `src/custom.ts` | Custom command logic, including the folder-clearing guard |
| `src/variables.ts` | `{device}`-style variable expansion (pure) |
| `src/remote.ts` | Telnet session driver, listing parser, picker rows (pure) |
| `src/transferFlow.ts` / `src/transfer.ts` | get/put dialogue (pure) / its `vscode` adapter |
| `src/params.ts` / `src/argv.ts` | Params model: entries, arguments, validation, shared values, migration / shell-style word splitting (pure) |
| `src/statusTooltip.ts` | Markdown for the status bar hover card (pure); `extension.ts` wraps it in a MarkdownString trusted for `STATUS_COMMANDS` only |
| `src/testHistory.ts` | Remembered test files / folders / tests: record, pin, trim, labels (pure) |
| `src/presets.ts` | Saved chain setups: state shape, sanitising, summary (pure) |
| `src/branchLinks.ts` / `src/deviceLinks.ts` | Ticket extraction and link building (pure) |
| `src/deviceCard.ts` / `src/deviceView.ts` | Status card HTML (pure, tested) and its webview provider |
| `src/extension.ts` | Activation, commands, status bar, watchers |

## Design notes

**Chain building.** Everything ticked is sent as one chained invocation, in `STEP_DEFS` order: `[modifier commands] [clean] [build] [bundle] [sync] test -- {leading params} {modifier flags} {params} {extra args} {marks} {files}` (by default; the order can be changed and each part exists only for commands that declare it). A command that is `last` (`test`) stays at the end because the tool hands everything after it to pytest. Modifier flags do nothing when no command takes them; their leading commands still run. `chainWarnings` applies `CHAIN_RULES` and refuses chains that are certain to fail.

**Tree.** Sections are real parent rows; an empty spacer row between them stands in for spacing. Checkbox state is managed manually (`manageCheckboxStateManually`), because VS Code's default cascades parent/child checkboxes and you couldn't tick one mark or `build` without `release`.

**Terminal profiles.** `TERMINAL_PROFILES` (`constants.ts`, section 5c) lists interactive tools that get a terminal of their own: `id`, `title`, `icon`, `command`, `modifiers` (chain the ticked modifiers' commands in front) and `mode`. `direct` makes the tool itself the terminal's process (`shellPath` = the venv's tool, `shellArgs` = modifiers + command, `cwd` = the folder, `env` = `VIRTUAL_ENV` and `PATH`, which is all `cd` and `source activate` amount to); `shell` runs the usual three lines in a shell with `-c` and ends with `exec <shell>` so the terminal outlives a command that finishes. `profileLaunch` (`terminalProfiles.ts`, pure) builds that; `extension.ts` registers, per entry, a `registerTerminalProfileProvider` (the dropdown entry; it returns undefined if no folder is set) and a command (`createTerminal`). The dropdown entries and commands are static in `package.json` (`contributes.terminal.profiles`, ids `bilbo.profile.<id>` / `bilbo.terminal.<id>`); a test checks they match `TERMINAL_PROFILES`. VS Code groups all profiles in one list, so there is no section of their own. These terminals are outside the pool and have no shell integration in `direct` mode; they are not recorded in History (re-running a session by typing it into a pool terminal would be wrong). To add one: an entry in `TERMINAL_PROFILES`, the matching `package.json` entries, and the tool command in `TOOL.commands`.

**Terminal.** `terminal.ts` keeps a small pool of terminals named `TERMINAL_NAME`, `TERMINAL_NAME (2)`, ... (the lowest free number). `acquire` picks the oldest one for the current folder that is not busy (`bilbo.terminal.mode` `reuse`; `new` always opens one) and opens another when all are busy; idle ones aimed at another folder are closed. Busy = shell integration reports a running command (`trackTerminals` follows `onDidStart/EndTerminalShellExecution` for the whole life of each terminal, so commands the user typed count too) or we have just claimed it: the claim is taken synchronously when a terminal is chosen, so runs started together don't share one, and it lasts until the shell reports the command (or `TERMINAL_TIMING.claim` ms, which is the fallback when there is no shell integration). A startup command that never ends is dropped from the count when the settle wait gives up. A terminal is a real shell so pytest sees a tty and prints colour (a piped Output channel doesn't). Each run is typed as three lines:

```sh
source <folder>/.venv/bin/activate && \
cd <folder> && \
bilbo test -- -m smoke
```

The tool has no `--root`; it works on its cwd, hence the `cd`. Linux shells only: bash/zsh/fish use `source` (`activate.fish` for fish), plain `sh`/`dash` get `.`. The shell comes from `vscode.env.shell`.

The Python extension types its own `source .../activate` into new terminals once shell integration is up. To avoid colliding with it, a new terminal is only used once shell integration is available and nothing has run for a short while (`TERMINAL_TIMING`; fixed delay without shell integration; never longer than 10s). This needs VS Code 1.93+. The terminal is re-created if the folder changes or it is closed; it is shared, so anything run while the repl is open is typed into the repl.

**Changing the device.** `setDevice` types one chained call into the shared terminal (ticked modifiers' commands first, via `modifierCommands`, then `set-device`; built by `setDeviceArgs`), so its output is visible and it appears in the history. The card updates when the status file watcher sees `device.yaml` change (or on refresh); there is no loading state, since the terminal gives no completion signal.

**Device and firmware.** `bilbo set-device` writes `<folder>/.bilbo/device.yaml` (`device:` / `firmware:`). The extension reads it on start and watches it, so changes made by hand in a terminal show up. File watching can miss changes outside the workspace, so the card also refreshes on window focus and has a refresh button. The branch comes from `git symbolic-ref --short -q HEAD` (works before the first commit) and a watcher on the repo's HEAD file.

**Status card.** A webview: theme colours, inline SVG icons, strict CSP with a nonce. The page can only send whitelisted command names; it never supplies a URL, and only http(s) links are opened.

**History.** Every run through the extension (chains, single commands, custom and verbatim) goes through `run`/`runShell` in `extension.ts`, which record it in global state: newest first, the same command moves to the top, capped by `bilbo.history.maxEntries`. Lowering the setting trims what is stored. Entries hold either tool args or a raw line, so re-running doesn't depend on how the label looked.

**Test CodeLens.** Shown only for `.py` files under `testing/tests` of the chosen folder. It runs the chain with `test` forced on, the file, and `-k <name>`; the file is included because a bare `-k` would match same-named tests elsewhere.

**Analyse selection.** Terminals expose no selection API, so the extension copies the selection through the clipboard (a sentinel detects "nothing selected"), restores the clipboard, writes the text to `<folder>/.bilbo/analyse-input.txt` and runs `bilbo analyse -f` on it.

**Device shell, get and put.** `telnet` is a plain tool (`command: [TOOL.commands.telnet]`). `get` and `put` are tools with `transfer: "get" | "put"` in `STEP_DEFS`: `runStep` asks for the paths (`planTransfer`) and then runs `<tool> get|put <source> <dest>` through `run`, so it goes to the terminal and History; they never have `.tool` (no new-terminal button) and `singleCommand` returns nothing for them. With `bilbo.remote.picker` on, the paths come from browsing the device. The ONLY way to look at the device is a `bilbo telnet` session: `RemoteSession` (`remote.ts`) starts it through `spawnTool` (`runner.ts`: pipes, not a terminal), waits for the shell prompt (output quiet for `REMOTE.timing.quiet` and a last line matching `REMOTE.prompt`, so any MOTD is skipped), then types each command wrapped as `printf BEGIN; <cmd>; printf END $?` and reads what is between the markers (the markers are assembled by `printf` so the echo of the typed line never matches), then types `exit`. Commands are never passed as `bilbo telnet <cmd>`. `REMOTE` in `constants.ts` holds the listing command (`ls -1Ap -L`), the prompt pattern, the marker and the timeouts, so a different device shell is a change there. `transferFlow.ts` (pure: the order of questions, the browser, falling back to typing when the connection fails) talks to the editor through `TransferUi`; `transfer.ts` is the thin `vscode` adapter. Run the real thing against the stand-in with `BILBO_TARGET=local` (tests do) or a docker container.

**Test runs.** `testHistory.ts` (pure) keeps a list of `TestRun` (`paths` relative to `testing/`, optional `name` for `-k`, `pinned`, `at`) in global state (`bilbo.testRuns`). `runChain` records a run only after it was sent and only when it had files, so everything that runs tests (Explorer, editor, CodeLens, clicking an entry) feeds it. `recordRun` dedupes by target (path order ignored), keeps a pin and the id when the same target runs again, and `trimRuns` keeps every pinned run plus the newest `bilbo.testHistory.maxEntries` others. The `testrun` section only shows when it has entries (`visibleSections`). Clicking re-runs through `runChain` with the same files and `-k` after checking the paths still exist.

**Presets.** `presets.ts` (pure) defines `PresetState`: everything that decides the chain (`steps`, `order`, `marks`, `params`). `store.snapshot` reads it from the live state and `store.applyState` writes it back through `sanitizeState`, so a preset saved before `STEP_DEFS`, `PARAMS` or the marks changed still loads (unknown commands and params dropped, order completed, missing marks skipped and reported; presets from before params existed are converted by `migrateLegacy`). Presets are in global state (`bilbo.presets`); the Presets section (`SECTIONS`, `preset`) is always shown so its heading's save button is reachable. Add a new setting that affects the chain? Add it to `PresetState`, `snapshot` and `applyState`.

**Params and the run order.** `params.ts` (pure) holds the model: `store.params` is command id → switched-on `ArgEntry`s (`{ id, value? }`; `id` is a `PARAMS` key or `custom`). `entryArgs` turns an entry into arguments, `orderedEntries`/`stepArgs` order them (declaration order, `leading` first, custom last, entries for params no longer declared are ignored), `addEntry`/`setValue`/`removeEntry` change the state (a `shared` param's value is copied to every command that has it), `valueError` validates, `mapValues` fills in variables. `store.setParams` also remembers each value (`bilbo.paramValues`, keyed per command, or by id for shared params) to suggest it next time. Settings from earlier versions (`bilbo.release`, `bilbo.buildArgs`, ...) are read once as params and then superseded. In the tree a pinned param is always a row (`param.pinned.<kind>`, flags get a checkbox), the others are rows only when on (`param.entry`, with the trash button); the + (`bilbo.addParam`) offers `addable` params and "Custom argument…", click edits (`bilbo.editParam`). `prepareContext` in `extension.ts` asks `askEachRun` params, fills in variables and returns the `ChainContext` that `buildChain` takes. `store.order` is also in global state. `buildChain` runs the chained commands in `commandOrder(ctx.order)`: the saved order, completed from `STEP_DEFS`, with `last` commands at the end. `moveStep`/`shiftStep` (pure, in `core.ts`) compute reorders; `StepDragController` (`views.ts`) does the drag and drop (drop on a command = before it; on the heading or Run row = to the end, before the `last` ones), and Move Up/Down and Reset are context menu commands. Tree `contextValue` is `step.<id>[.args][.movable][.runnable][.tool]`; `.args` shows the + button, `.movable` the move items (a test in constants.test.ts checks the menu regexes). Modifiers keep their `STEP_DEFS` order, ahead of the commands.

**Variables.** `expandVariables` (`variables.ts`) replaces `{name}` for the names in `VARIABLES`; `expand`/`prepareContext` in `extension.ts` supply the current device, firmware, branch, ticket and folder when a custom command, verbatim tool or a chain/single command (every param value) runs. Values are inserted unquoted because they may sit inside the user's own quotes, so a value with any shell-special character is refused instead (branch names can contain `$`, `;`, backticks). History records the expanded line. To add a variable: one line in `VARIABLES` and one value in `expand`.

**Promoting history.** `promoteHistory` opens the custom-command prompts pre-filled with the entry's label and `entryCommandLine` (tool args are re-quoted as a `bilbo ...` line; raw lines are kept) and saves through `store.addCustom`.

**Custom "clear folder".** `find <dir> -mindepth 1 -delete`: contents go (symlinks are removed, not followed), the folder stays. It refuses relative paths, `/`, the home folder and any single top-level folder; a bad constant becomes a harmless failing command, not a delete.

**Right-click on files and folders.** `bilbo.testFiles` / `bilbo.testFolders` context maps (path → true) are published for menu `when` clauses, refreshed by a file watcher. The `testing/tests` root and empty folders don't get the entry. Files inside a selected folder are dropped as redundant.

## Icons

- `media/icon.svg` is the colourful source; `media/icon.png` (256x256) is what `package.json` uses, since the marketplace and Extensions view only accept PNG. Regenerate after editing the SVG: `rsvg-convert -w 256 -h 256 media/icon.svg -o media/icon.png`.
- `media/bilbo.svg` is the single-colour activity-bar icon; `media/run-light.svg` / `run-dark.svg` are the same bee with a fixed colour for the editor title button (command icons can't use `currentColor`, so regenerate them if the bee changes).
- The status bar button is an emoji (`RUN_BUTTON_TEXT`): status bar items can't show custom SVGs.

## Testing

`bun test` runs unit tests for the pure modules, and tests that drive the real tool from `../bb/.venv` (they skip themselves if it isn't there). `vscode` is mocked where a module imports it (terminal, constants guard). The UI has also been exercised by launching VS Code with `--extensionDevelopmentPath` against a throwaway profile and driving it over the remote debugging port.

## Colours and icons for `STEP_DEFS`, `SECTIONS` and tree rows

`color` is a theme colour id (a `ThemeColor`), so it follows the user's theme. `icon` is a codicon name (a `ThemeIcon`, no `$()` around it in `constants.ts`).

**Colours**
- Chart palette (the neat, distinct ones): `charts.red`, `charts.orange`, `charts.yellow`, `charts.green`, `charts.blue`, `charts.purple`
- Status: `testing.iconPassed` (green), `testing.iconFailed` (red), `testing.iconErrored` (red/orange), `testing.iconQueued` (grey), `testing.iconSkipped` (grey), `testing.iconUnset`
- Diagnostics: `editorError.foreground`, `editorWarning.foreground`, `editorInfo.foreground`, `problemsErrorIcon.foreground`, `problemsWarningIcon.foreground`, `problemsInfoIcon.foreground`
- Terminal ANSI: `terminal.ansiRed`, `ansiGreen`, `ansiYellow`, `ansiBlue`, `ansiMagenta`, `ansiCyan`, `ansiWhite`, `ansiBlack` (and `ansiBright*`), all prefixed `terminal.`
- Neutral: `icon.foreground`, `descriptionForeground`, `charts.foreground`, `charts.lines`
- Also usable: `symbolIcon.*Foreground` (e.g. `symbolIcon.classForeground`, `symbolIcon.functionForeground`), `debugIcon.*Foreground`, `gitDecoration.addedResourceForeground`, `gitDecoration.modifiedResourceForeground`, `gitDecoration.deletedResourceForeground`
- Any colour id in VS Code's Theme Color reference works: https://code.visualstudio.com/api/references/theme-color (Ctrl+K Ctrl+T in the Settings JSON also autocompletes `workbench.colorCustomizations` keys, which are the same ids). Colours can't be raw hex in `ThemeColor`, only ids.

**Icons.** Any codicon name. Browse them with their pictures: https://microsoft.github.io/vscode-codicons/dist/codicon.html. A name can have an animation suffix (`sync~spin`, `loading~spin`). The full list of names in the codicon set bundled with your installed VS Code:

<details><summary>All icon names</summary>

account activate-breakpoints add alert archive array arrow-both arrow-circle-down arrow-circle-left arrow-circle-right arrow-circle-up arrow-down arrow-left arrow-right arrow-small-down arrow-small-left arrow-small-right arrow-small-up arrow-swap arrow-up azure azure-devops beaker beaker-stop bell bell-dot bell-slash bell-slash-dot blank bold book bookmark bracket bracket-dot bracket-error briefcase broadcast browser bug calendar call-incoming call-outgoing case-sensitive check check-all checklist chevron-down chevron-left chevron-right chevron-up chip chrome-close chrome-maximize chrome-minimize chrome-restore circle circle-filled circle-large circle-large-filled circle-large-outline circle-outline circle-slash circle-small circle-small-filled circuit-board clear-all clippy clock clone close close-all close-dirty cloud cloud-download cloud-upload code code-oss coffee collapse-all color-mode combine comment comment-add comment-discussion comment-draft comment-unresolved compare-changes compass compass-active compass-dot console copilot copy coverage credit-card dash dashboard database debug debug-all debug-alt debug-alt-small debug-breakpoint debug-breakpoint-conditional debug-breakpoint-conditional-disabled debug-breakpoint-conditional-unverified debug-breakpoint-data debug-breakpoint-data-disabled debug-breakpoint-data-unverified debug-breakpoint-disabled debug-breakpoint-function debug-breakpoint-function-disabled debug-breakpoint-function-unverified debug-breakpoint-log debug-breakpoint-log-disabled debug-breakpoint-log-unverified debug-breakpoint-unsupported debug-breakpoint-unverified debug-console debug-continue debug-continue-small debug-coverage debug-disconnect debug-hint debug-line-by-line debug-pause debug-rerun debug-restart debug-restart-frame debug-reverse-continue debug-stackframe debug-stackframe-active debug-stackframe-dot debug-stackframe-focused debug-start debug-step-back debug-step-into debug-step-out debug-step-over debug-stop desktop-download device-camera device-camera-video device-desktop device-mobile diff diff-added diff-ignored diff-modified diff-multiple diff-removed diff-renamed diff-sidebyside diff-single discard edit editor-layout ellipsis empty-window error error-small exclude expand-all export extensions eye eye-closed eye-unwatch eye-watch feedback file file-add file-binary file-code file-directory file-directory-create file-media file-pdf files file-submodule file-symlink-directory file-symlink-file file-text file-zip filter filter-filled flame fold fold-down folder folder-active folder-library folder-opened fold-horizontal fold-horizontal-filled fold-up fold-vertical fold-vertical-filled game gather gear gift gist gist-fork gist-new gist-private gist-secret git-branch git-branch-create git-branch-delete git-commit git-compare git-fetch git-fork-private github github-action github-alt github-inverted github-project git-merge git-pull-request git-pull-request-abandoned git-pull-request-assignee git-pull-request-closed git-pull-request-create git-pull-request-draft git-pull-request-go-to-changes git-pull-request-label git-pull-request-milestone git-pull-request-new-changes git-pull-request-reviewer git-stash git-stash-apply git-stash-pop globe go-to-file go-to-search grabber graph graph-left graph-line graph-scatter gripper group-by-ref-type heart heart-filled history home horizontal-rule hubot inbox indent info insert inspect issue-closed issue-draft issue-opened issue-reopened issues italic jersey json kebab-horizontal kebab-vertical key keyboard law layers layers-active layers-dot layout layout-activitybar-left layout-activitybar-right layout-centered layout-menubar layout-panel layout-panel-center layout-panel-justify layout-panel-left layout-panel-off layout-panel-right layout-sidebar-left layout-sidebar-left-off layout-sidebar-right layout-sidebar-right-off layout-statusbar library light-bulb lightbulb lightbulb-autofix lightbulb-sparkle link link-external list-filter list-flat list-ordered list-selection list-tree list-unordered live-share loading location lock lock-small log-in logo-github log-out magnet mail mail-read mail-reply map map-filled map-horizontal map-horizontal-filled map-vertical map-vertical-filled markdown mark-github megaphone mention menu merge mic mic-filled microscope milestone mirror mirror-private mirror-public more mortar-board move multiple-windows music mute new-file new-folder newline no-newline note notebook notebook-template octoface open-preview organization organization-filled organization-outline output package paintcan pass pass-filled pencil percentage person person-add person-filled person-follow person-outline piano pie-chart pin pinned pinned-dirty play play-circle plug plus preserve-case preview primitive-dot primitive-square project pulse question quote radio-tower reactions record record-keys record-small redo references refresh regex remote remote-explorer remove remove-close repl replace replace-all reply repo repo-clone repo-create repo-delete repo-fetch repo-force-push repo-forked repo-pull repo-push report repo-sync request-changes robot rocket root-folder root-folder-opened rss ruby run run-above run-all run-all-coverage run-below run-coverage run-errors save save-all save-as screen-full screen-normal search search-fuzzy search-save search-stop selection send server server-environment server-process settings settings-gear share shield sign-in sign-out smiley snake sort-percentage sort-precedence source-control sparkle sparkle-filled split-horizontal split-vertical squirrel star star-add star-delete star-empty star-full star-half stop stop-circle surround-with symbol-array symbol-boolean symbol-class symbol-color symbol-constant symbol-constructor symbol-enum symbol-enum-member symbol-event symbol-field symbol-file symbol-folder symbol-function symbol-interface symbol-key symbol-keyword symbol-method symbol-misc symbol-module symbol-namespace symbol-null symbol-number symbol-numeric symbol-object symbol-operator symbol-package symbol-parameter symbol-property symbol-reference symbol-ruler symbol-snippet symbol-string symbol-struct symbol-structure symbol-text symbol-type-parameter symbol-unit symbol-value symbol-variable sync sync-ignored table tag tag-add tag-remove target tasklist telescope terminal terminal-bash terminal-cmd terminal-debian terminal-decoration-error terminal-decoration-incomplete terminal-decoration-mark terminal-decoration-success terminal-linux terminal-powershell terminal-tmux terminal-ubuntu text-size three-bars thumbsdown thumbsdown-filled thumbsup thumbsup-filled tools trash trashcan triangle-down triangle-left triangle-right triangle-up twitter type-hierarchy type-hierarchy-sub type-hierarchy-super unfold ungroup-by-ref-type unlock unmute unverified variable variable-group verified verified-filled versions vm vm-active vm-connect vm-outline vm-running vr vscode vscode-insiders wand warning watch whitespace whole-word window word-wrap workspace-trusted workspace-unknown workspace-untrusted wrench wrench-subaction x zap zoom-in zoom-out

</details>

The status-bar run button (`RUN_BUTTON_TEXT`) takes `$(icon-name)` text or an emoji. The card (`deviceCard.ts`) draws its own inline SVG icons and uses CSS variables such as `--vscode-testing-iconPassed`, which are the colour ids above with dots turned into dashes.
