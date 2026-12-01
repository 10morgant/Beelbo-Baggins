# 15 · History, custom commands, presets and test runs

> Files: `src/history.ts`, `src/custom.ts`, `src/presets.ts`, `src/testHistory.ts` (all pure);
> `src/store.ts` (the persistence wrappers); `src/views.ts` (rows); `src/extension.ts` (handlers);
> `package.json` (buttons). Tests: `test/history.test.ts`, `test/custom.test.ts`,
> `test/presets.test.ts`, `test/testHistory.test.ts`.

Four features remember a list of things and let you act on them: **History** (what ran), **Custom
commands** (shell lines you saved), **Presets** (saved chain setups) and **Test runs** (test files /
folders / tests you ran, pinnable). They share one pattern, so learn it once.

## The shared pattern

```
 pure module (list functions) ──▶ Store (thin: read memento → call fn → update memento)
                                   │
                          views.ts: a group in the tree + one row type + contextValue
                                   │
                          package.json: buttons per contextValue (+ palette hiding)
                                   │
                          extension.ts: one handler per button, `panel.refresh()` afterwards
```

1. **Pure functions take the whole list and return a new list.** `addHistory(list, entry, max)`,
   `recordRun(list, target, max)`, `setPinned(list, id, pinned)`. No mutation, no globals: trivial to
   test with plain arrays.
2. **The Store wraps them**: `recordTestRun(target, max) { return state.update(KEY, recordRun(this.testRuns, target, max)) }`.
3. **A section (group)** in `SECTIONS` + a `Node` kind + a branch in `getChildren`/`getTreeItem`
   ([chapter 09](09-tree-views.md)).
4. **Buttons** via `contextValue` menu entries; each button is a command that receives the node.
5. **Limits** come from a setting, validated (`clampHistorySize`), and re-applied when the setting changes.

## 1. History (`history.ts`)

Every run through `run()` / `runShell()` in `extension.ts` records an entry first:

```ts
interface HistoryEntry { label: string; args?: string[]; line?: string; at: number }  // exactly one of args | line
```

- `args` is a bilbo invocation (re-run through `runInTerminal`); `line` is a raw shell line (custom
  commands, verbatim tools) re-run through `runShellInTerminal`. Storing *what to run* rather than a
  display string means re-running never depends on how the label looked.
- `addHistory(list, entry, max)`: newest first; an identical command (same `args` or same `line`,
  compared by `keyOf`) moves to the top instead of duplicating; `max <= 0` means "history off";
  truncates to `max`.
- `trimHistory(list, max)` applies a lowered limit to what's stored; `clampHistorySize(value, fallback, limit)`
  sanitises the setting; `ago(at, now)` makes "2 min ago".
- Row: label, description `ago(...)`, tooltip = the command line (`formatCommand(args)` or `line`),
  click = `bilbo.runHistory`. Heading button clears.
- **Promote to custom command:** `entryCommandLine(entry)` turns an entry into a shell line
  (`formatCommand(args)` or the stored `line`); `promoteHistory` opens the custom-command prompts
  pre-filled with the label and that line. Because history stores what actually ran, variables are
  already filled in; edit the line to put `{device}` back.

## 2. Custom commands (`custom.ts`)

```ts
interface CustomCommand { id: string; name: string; command: string; builtin?: boolean; confirm?: string }
```

- User commands are stored (`store.addCustom/updateCustom/removeCustom`); the **built-in** ones come
  from code (`builtinCustoms()`), listed first, and can't be edited or deleted (the store ignores
  edits to ids it doesn't own).
- Running: `expand(command)` (variables, [chapter 18](18-variables-and-links.md)), optional modal
  confirm (`confirm` text), then `runShell(folder, line, name)`, so it goes to history too.
- `customError(field, value)` validates the name/line prompts (non-empty, one line).
- **Dangerous-default guard.** The built-in "clear folder" runs `find <dir> -mindepth 1 -delete` on
  `CLEAR_FOLDER_PATH` (`~/.ssh/sockets`). `clearFolderCommand(dir, home)` first expands `~`, normalises,
  and **refuses** relative paths, `/`, the home folder, and any single top-level folder
  (`depth < 2`). A bad constant becomes a harmless `echo "refusing..."; false` command instead of a
  delete. Tests really delete inside a temp dir. Keep guards like this around anything destructive
  that is driven by data.

## 3. Presets (`presets.ts`)

A preset is a saved *chain setup*: everything that decides what the chain runs.

```ts
interface PresetState { steps: StepId[]; order: StepId[]; marks: string[]; params: ParamState }
interface Preset extends PresetState { id: string; name: string }
```

- `store.snapshot` reads the live state into a `PresetState`; `store.applyState(state)` writes one
  back: ticks, order, marks, params.
- **Sanitise on load.** `sanitizeState(s, knownMarks?)` drops unknown commands, completes the order
  (`commandOrder`), filters marks to ones that still exist (`applyState` returns the skipped marks so the
  UI can tell the user), and cleans params. So a preset saved before you changed `constants.ts` still loads.
- **Legacy presets.** If `params` is missing but old fields (`release`, `buildArgs`, ...) exist,
  `migrateLegacy` converts them.
- **Naming:** `presetNameError(name, existing, exceptId?)` blocks empty/multi-line/duplicate
  (case-insensitive) names; `exceptId` lets a rename keep its own name.
- **Display:** `presetSummary(p)` → `"skip-jenkins, sync → build → test · 2 marks"`;
  `presetTooltip(p)` → the full chain from `presetChain(p)` (`buildChain` with the saved params).
- UI: `+` on the heading (save), click row (load), buttons: replace with current setup (modal
  confirm), delete (modal confirm), rename in the context menu. The Presets group is always visible so
  its `+` is reachable.
- **Maintenance rule:** any new setting that changes the chain must be added to `PresetState`,
  `snapshot` and `applyState`, or presets silently ignore it. Params already are in.

## 4. Test runs (`testHistory.ts`)

Remembers *what you pointed the tests at*: single test, file, folder, or several paths. Pinned runs
stay at the top and are never trimmed.

```ts
interface TestTarget { paths: string[]; name?: string }          // paths relative to the testing/ folder; name = -k
interface TestRun extends TestTarget { id: string; pinned: boolean; at: number }
```

- `targetKey(t)` = `JSON.stringify([sorted paths, name ?? null])`: the *identity* of a target (path
  order ignored; a test and its file are different targets).
- `recordRun(list, target, max)`: same key → moves to the top **keeping its id and its pin**; then
  `trimRuns`.
- `trimRuns(list, max)` keeps **all pinned plus the `max` newest unpinned**; `sortRuns` orders pinned
  first then newest first; `setPinned`, `removeRun`, `clearUnpinned`.
- Labels: `targetKind` (`test | file | folder | many`), `runLabel` (name, basename, `folder/`, or `a.py
  +2 more`), `runWhere` (the file or its folder), `runDetail` (tooltip: paths and `-k name`).
- **Where it's recorded:** inside `runChain`, *after* the chain was sent, only when `files.length > 0`. So
  everything that runs tests (Explorer menu, editor button, CodeLens `-k`, clicking a remembered entry)
  feeds the list through one place.
- **Re-run:** `runTestRun(node)` checks the paths still exist under `<folder>/testing/` (warns "no
  longer exists" otherwise), then `runChain(folder, paths, name ? ["-k", name] : [], name)`.
- **Buttons:** `testrun.entry` rows get **pin**, `testrun.pinned` rows get **unpin**, both get delete;
  the heading has "clear unpinned". Unpinned rows show "2 min ago"; pinned rows don't.
- **Setting:** `bilbo.testHistory.maxEntries` (separate from the History setting); lowering it trims
  immediately via `onDidChangeConfiguration`.

## Rebuild checklist (for any of the four)

1. Write the pure functions and their tests: add, dedupe, trim, remove, edge cases (`max = 0`).
2. `Store` wrapper with a fake memento test.
3. Add a section to `SECTIONS`, a `Node` kind, and `getChildren`/`getTreeItem` branches (use a
   throwaway test with a fake `vscode` to print the rows, see [chapter 19](19-testing.md)).
4. `contextValue` + menu entries + commands (+ `commandPalette` `"when": "false"`).
5. Handlers; remember `panel.refresh()`.
6. A setting for the limit, clamped, re-applied on change.
