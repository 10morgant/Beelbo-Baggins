# Developing the Bilbo extension

Developer notes. The user-facing description is in [README.md](README.md), which is what ships inside the extension; this file is not packaged.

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

0. **Tool**: the tool's name and label (`TOOL.name`, `TOOL.label`), its sub-commands (`set-device`, `get-info`, `build`, `test`, `analyse`, `repl`) and flags, and `INFO_SOURCE`. Everything the extension types or runs comes from here, so a differently named tool only needs this section. These are changed in code only, not in VS Code settings.
1. **Layout**: `.venv`, the state folder (`.bilbo`), `device.yaml`, `testing/tests` names
2. **Terminal**: the terminal's name and wait times, and the status bar run button text (`RUN_BUTTON_TEXT`)
3. **Marks**: built-in pytest marks
4. **Devices**: the device picker list
5. **Commands**: `STEP_DEFS`, the one place a command is declared (see below), plus `SECTIONS` and the default ticks
6. **Custom**: the folder the built-in *clear folder* command empties, and its name
7. **Device links**: all-devices URL, per-device URL template, device → site id map
8. **Branch links**: Jira ticket formats, Jira and Bitbucket URL templates

The URLs are `example.com` placeholders until real ones are put in. `{id}`, `{key}` and `{branch}` in the templates are replaced; `{branch}` is URL-encoded as one value. `TICKET_FORMATS` is a list of regexes (first match wins, group 1 = ticket key); the shipped ones match `ABC-123-x`, `feature/ABC-123-x` and `tim/ABC-123/x`.

The static labels and command ids in `package.json` ("Bilbo", `bilbo.setDevice`, ...) can't come from code: VS Code reads them before any code runs, so rename those in that file.

After editing, `bun run build` (or `package`) and reload the window. The other source files only contain logic. A test fails if a URL, the scratch path, or the tool's name/sub-commands are written outside `constants.ts`. The Python side's device → firmware map is separate: `FIRMWARE` in `bb/src/bilbo/cli.py`.

### Adding a command

Add one line to `STEP_DEFS`; nothing else needs touching:

```ts
{ id: "lint", description: "run the linter", icon: "checklist", color: "charts.orange", section: "command" },
```

`id` is the name in the view and the tool command it runs (`command: ["x", "y"]` overrides that). `section` decides the rest: `command` rows get a checkbox and join the chain in list order, `tool` rows are run-only, `modifier` rows add a `flag` to `test` and/or a leading `command`. The `StepId` type, label, checkbox, run button (`standalone`) and chain membership (`chain`) are all derived. `build` and `test` are the only commands with special argument handling (`--release`, marks, pytest args), in `buildChain` in `src/core.ts`. A section with nothing in it is not shown.

## How it fits together

| File | Purpose |
| --- | --- |
| `src/constants.ts` | **Edit me**: every value you'd want to change |
| `src/toolAdapter.ts` | **Edit me**: how the device is set (`setDevice`) and where device/firmware are read from (`readDeviceInfo`: the status file or `get-info --json`) |
| `src/core.ts` | Pure logic: paths, argument and chain building, quoting, shell detection. No `vscode` import, so `bun test` covers it |
| `src/terminal.ts` | The shared terminal: create/reuse, wait for it to settle, send commands |
| `src/runner.ts` | Quiet `execFile` of the tool, and git helpers (branch, HEAD path) |
| `src/store.ts` | Persistent state in VS Code's global state (folder, custom marks/devices/commands, ticks, args) |
| `src/views.ts` | The commands tree view |
| `src/custom.ts` | Custom command logic, including the folder-clearing guard |
| `src/branchLinks.ts` / `src/deviceLinks.ts` | Ticket extraction and link building (pure) |
| `src/deviceCard.ts` / `src/deviceView.ts` | Status card HTML (pure, tested) and its webview provider |
| `src/extension.ts` | Activation, commands, status bar, watchers |

## Design notes

**Chain building.** Everything ticked is sent as one chained invocation, in `STEP_DEFS` order: `[modifier commands] [clean] [build] [bundle] [sync] test -- {modifier flags} {extra args} {marks} {files}`. `test` is last because the tool hands everything after it to pytest. Modifier flags do nothing when `test` is off; their leading commands still run. `chainWarnings` refuses chains that are certain to fail (`clean` + `bundle` without `build`).

**Tree.** Sections are real parent rows; an empty spacer row between them stands in for spacing. Checkbox state is managed manually (`manageCheckboxStateManually`), because VS Code's default cascades parent/child checkboxes and you couldn't tick one mark or `build` without `release`.

**Terminal.** One terminal, named by `TERMINAL_NAME`, so pytest sees a tty and prints colour (a piped Output channel doesn't). Each run is typed as three lines:

```sh
source <folder>/.venv/bin/activate && \
cd <folder> && \
bilbo test -- -m smoke
```

The tool has no `--root`; it works on its cwd, hence the `cd`. Linux shells only: bash/zsh/fish use `source` (`activate.fish` for fish), plain `sh`/`dash` get `.`. The shell comes from `vscode.env.shell`.

The Python extension types its own `source .../activate` into new terminals once shell integration is up. To avoid colliding with it, a new terminal is only used once shell integration is available and nothing has run for a short while (`TERMINAL_TIMING`; fixed delay without shell integration; never longer than 10s). This needs VS Code 1.93+. The terminal is re-created if the folder changes or it is closed; it is shared, so anything run while the repl is open is typed into the repl.

**Device and firmware.** `bilbo set-device` writes `<folder>/.bilbo/device.yaml` (`device:` / `firmware:`). The extension reads it on start and watches it, so changes made by hand in a terminal show up. File watching can miss changes outside the workspace, so the card also refreshes on window focus and has a refresh button. The branch comes from `git symbolic-ref --short -q HEAD` (works before the first commit) and a watcher on the repo's HEAD file.

**Status card.** A webview: theme colours, inline SVG icons, strict CSP with a nonce. The page can only send whitelisted command names; it never supplies a URL, and only http(s) links are opened.

**Analyse selection.** Terminals expose no selection API, so the extension copies the selection through the clipboard (a sentinel detects "nothing selected"), restores the clipboard, writes the text to `<folder>/.bilbo/analyse-input.txt` and runs `bilbo analyse -f` on it.

**Custom "clear folder".** `find <dir> -mindepth 1 -delete`: contents go (symlinks are removed, not followed), the folder stays. It refuses relative paths, `/`, the home folder and any single top-level folder; a bad constant becomes a harmless failing command, not a delete.

**Right-click on files and folders.** `bilbo.testFiles` / `bilbo.testFolders` context maps (path → true) are published for menu `when` clauses, refreshed by a file watcher. The `testing/tests` root and empty folders don't get the entry. Files inside a selected folder are dropped as redundant.

## Icons

- `media/icon.svg` is the colourful source; `media/icon.png` (256x256) is what `package.json` uses, since the marketplace and Extensions view only accept PNG. Regenerate after editing the SVG: `rsvg-convert -w 256 -h 256 media/icon.svg -o media/icon.png`.
- `media/bilbo.svg` is the single-colour activity-bar icon; `media/run-light.svg` / `run-dark.svg` are the same bee with a fixed colour for the editor title button (command icons can't use `currentColor`, so regenerate them if the bee changes).
- The status bar button is an emoji (`RUN_BUTTON_TEXT`): status bar items can't show custom SVGs.

## Testing

`bun test` runs unit tests for the pure modules, and tests that drive the real tool from `../bb/.venv` (they skip themselves if it isn't there). `vscode` is mocked where a module imports it (terminal, constants guard). The UI has also been exercised by launching VS Code with `--extensionDevelopmentPath` against a throwaway profile and driving it over the remote debugging port.
