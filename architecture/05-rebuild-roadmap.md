# 05 · The rebuild roadmap

How to build the whole thing from an empty folder, **in an order where something works after every
step**. Do the milestones in order. Each lists: what you build, which chapter explains it, and a
**check**: a concrete thing you can see or run that proves the step is done. If a check fails, don't move
on: later steps assume it works.

Working rhythm for every milestone:

1. Write the **pure** part first, with a failing test (`bun test`).
2. Make it pass. Run `bun run typecheck`.
3. Only then wire it to VS Code, rebuild (`bun run build`), **reload the window**, and click it.

You can always peek at the real file named in each milestone, but try writing it yourself first.

---

## Part A · The tool

### M0. The bilbo CLI skeleton
Build: `uv init --package`, click group with `chain=True`, `set-device`, `get-info`, the status file.
Chapter [02](02-the-bilbo-cli.md).
**Check:** `uv run bilbo set-device a get-info` prints `device = a` then the info; `.bilbo/device.yaml` exists.

### M1. The rest of the commands
Build: `test` (UNPROCESSED), `build`, `sync`, `bundle`, `skip-*`, and the fake `testing/tests/*` suite with
a `conftest.py` that registers `--skip-jenkins-tests`.
**Check:** `uv run bilbo build -c build --release sync test -m smoke` runs end to end; `bilbo test -- -k x -v` passes args through.

### M2. `telnet`, `get`, `put`, and the stand-in (optional now, needed by M20)
Build: `remote.py` (`LocalTarget` first, then `DockerTarget`).
**Check:** `printf 'pwd\nexit\n' | bilbo telnet` shows a prompt and a path (BILBO_TARGET=local).

## Part B · A minimal extension

### M3. Hello, extension
Build: `package.json` (manifest, one command), `src/extension.ts` with `activate`, the build script,
`.vscode/launch.json`/`tasks.json`. Chapters [03](03-vscode-concepts.md), [04](04-project-setup.md).
**Check:** F5 → in the dev host, Ctrl+Shift+P → "Bilbo: Hello" shows a message.

### M4. Constants and the first pure logic
Build: `constants.ts` with `TOOL`, `STEP_DEFS` (just clean/build/sync/test and a modifier), `STEPS`
(derived), `StepId`. `core.ts` with `buildChain` (words only), `shellQuote`, `formatCommand`; tests.
Chapters [06](06-constants-design.md), [07](07-commands-and-chains.md).
**Check:** `bun test` shows `buildChain(["build","test"])` → `["build","test"]` and a quoting test passes.

### M5. State: the Store
Build: `Store` over a fake memento: `folder`, `steps`, marks; tests; `setFolder` command with an open-folder
dialog. Chapter [10](10-state-settings-watchers.md).
**Check:** choose a folder, reload the window, run a command that shows the remembered folder.

### M6. The tree view with checkboxes
Build: view container + view in the manifest; `PanelProvider` (groups, steps, a Run row);
checkboxes with `manageCheckboxStateManually`. Chapter [09](09-tree-views.md).
**Check:** the Bilbo icon appears; ticking build/test survives a reload; the Run row shows `bilbo build test --`.

### M7. Run in a terminal
Build: `rawTerminalCommand`, `terminal.ts` with a single terminal + settle wait, `runPipeline`. Chapter
[11](11-terminals.md) (the simple version).
**Check:** pressing Run in the dev host types the three lines into a terminal and bilbo runs.

## Part C · The device, branch and status displays

### M8. Read the device and show it
Build: `toolAdapter` (`parseStatus`, `readDeviceInfo`), a file watcher, `refreshDevice`, the **status bar
item**. Chapters [10](10-state-settings-watchers.md), [13](13-status-bar-and-hover.md), [18](18-variables-and-links.md).
**Check:** run `bilbo set-device x` by hand in any terminal and watch the status bar change by itself.

### M9. Device picker and Devices tree
Build: `pickDevice` (QuickPick with item buttons), `setDevice` typing `set-device`, `DevicesProvider`.
Chapters [14](14-inputs-and-pickers.md), [09](09-tree-views.md).
**Check:** pick a device from the list; the status bar, Devices tree "current" marker and `.bilbo/device.yaml` agree.

### M10. The webview card
Build: `deviceCard.ts` (pure HTML), `DeviceView` provider with CSP, nonce and whitelist messages.
Chapter [12](12-webview-status-card.md).
**Check:** the card shows device/firmware/branch; buttons trigger commands; DevTools shows no CSP errors.

### M11. Git branch, ticket and links
Build: `currentBranch`, HEAD watcher, `ticketFromBranch`, `branchLinks`, `deviceLinks`, `openLink`,
the hover card (`statusTooltip`). Chapters [18](18-variables-and-links.md), [13](13-status-bar-and-hover.md).
**Check:** checkout a branch named `feature/ABC-123-x`; the card shows `ABC-123` and the links open the right URLs.

## Part D · Everyday features

### M12. History
Build: `history.ts`, Store methods, History group, run-again click, clear button, setting + clamp.
Chapter [15](15-history-presets-test-runs.md).
**Check:** run twice, see one entry moved to the top; lower the setting and see it trim.

### M13. Custom commands, variables, promote history
Build: `custom.ts` (with the clear-folder guard), `variables.ts`, `expand`, add/edit/delete, `promoteHistory`.
Chapters [15](15-history-presets-test-runs.md), [18](18-variables-and-links.md).
**Check:** a custom `echo {device} {firmware}` prints the current values; an unset variable refuses with a message.

### M14. Test files, menus and CodeLens
Build: test-file helpers, `bilbo.testFiles` context key + watcher, Explorer/editor menus, `TestLens`,
`analyseSelection`. Chapter [16](16-test-files-and-codelens.md).
**Check:** right-click a test file → Run; a lens above each `def test_x` runs `-k test_x`.

### M15. Marks, modifiers and the full chain
Build: add marks (checkboxes under `test`), modifier steps, `passthrough`/`marks`/`files`/`modifierFlags`
flags in `StepDef` and `buildChain`, the exact-output tests. Chapter [07](07-commands-and-chains.md).
**Check:** the chain `skip-jenkins build sync test -- --skip-jenkins-tests -m smoke tests/a.py` is produced and accepted by bilbo.

### M16. Reordering
Build: `commandOrder`, `moveStep`, `shiftStep`, order in the Store, `StepDragController`, Move Up/Down, `CHAIN_RULES`.
Chapters [07](07-commands-and-chains.md), [09](09-tree-views.md).
**Check:** drag `sync` above `build`; the Run row and the typed command follow; `test` can't move.

## Part E · The modular layer

### M17. Params
Build: `ParamDef`/`PARAMS`, `params.ts`, the + list, rows, click-to-edit, pinned flags, saved values, shared, required,
positional, migration of old settings. Chapter [08](08-params.md).
**Check:** add `product` via + on build; set it on `sync` and see both change; the `set-device` example asks for a device each run.

### M18. Presets and test runs
Build: `presets.ts`, `testHistory.ts`, their Store methods, groups, buttons. Chapter [15](15-history-presets-test-runs.md).
**Check:** save a preset, change things, load it (everything returns); run a test file, pin it, restart, still there.

### M19. Terminal pool
Build: busy tracking, claim/grace, `acquire`, the `bilbo.terminal.mode` setting. Chapter [11](11-terminals.md).
**Check:** start a long command, press Run again: a second terminal opens; when the first ends it is reused.

### M20. Device files (telnet, get, put)
Build: `remote.ts`, `spawnTool`, `transferFlow`/`transfer`, tool rows, the picker setting. Chapter
[17](17-device-files-telnet.md).
**Check:** with the picker on, **get** lists the container's files, you choose one, and `bilbo get ...` runs.

### M21. Polish
Build: panel visibility settings + Choose Panels, the docs (README, DEVELOP), the constants guard tests,
packaging (`bun run package`), `.vscodeignore`. Chapters [06](06-constants-design.md), [04](04-project-setup.md), [19](19-testing.md).
**Check:** `bun run typecheck && bun test` green; install the `.vsix` in a normal window; reload; everything works.

---

## How to practise

- **Do M0–M7 completely by hand** before looking at the real files. That is the core: a chain builder
  and a terminal. Everything later is the same patterns again.
- When you get stuck, read the matching chapter's **Rebuild checklist**, then the real module, then
  its test file: the tests are the most compact specification.
- After each Part, delete your last milestone and re-do it from the chapter. If you can, you own it.
- Keep a "reload window" muscle memory. Half of all "it doesn't work" is a missing reload.
