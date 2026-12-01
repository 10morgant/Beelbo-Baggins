# 10 · State, settings, context keys and file watchers

> Files: `src/store.ts`, `src/history.ts` (`clampHistorySize`), `src/extension.ts`
> (`refreshDevice`, `watch*`, settings readers, `refreshTestFiles`), `src/toolAdapter.ts`
> (`readDeviceInfo`). Tests: `test/store.test.ts`, `test/history.test.ts`, `test/params.test.ts`
> (Store sections).

An extension needs to remember things and react to things changing. VS Code gives you four
mechanisms; this chapter covers each and how this project uses them.

| Mechanism | For | This project |
| --- | --- | --- |
| **Memento** (`globalState`) | your own persistent data | the `Store` (ticks, params, history...) |
| **Settings** (`getConfiguration`) | user-editable options | history size, terminal mode, picker, panels, CodeLens |
| **Context keys** (`setContext`) | letting menu `when` clauses see your state | `bilbo.folderSet`, `bilbo.testFiles` |
| **File watchers** | reacting to files changing on disk | `.bilbo/device.yaml`, git `HEAD`, test files |

## Mementos: `globalState`

```ts
export function activate(context: vscode.ExtensionContext) {
  const store = new Store(context.globalState);
```

`context.globalState` is a `vscode.Memento`: `get<T>(key, default?)` (synchronous) and
`update(key, value)` (returns a Thenable; await it). Values must be JSON-serialisable. Docs:
https://code.visualstudio.com/api/extension-capabilities/common-capabilities#data-storage

- `globalState` is per user, shared by all windows. `workspaceState` is per opened folder. We chose
  global because "which bilbo folder" is set once and used everywhere.
- Nothing is saved until you call `update`. Reading returns whatever was last stored, even after a
  restart. It is the extension's database.

### The `Store` class pattern

`store.ts` wraps the memento. The rules:

1. **All keys in one object** so you can see every piece of persisted data:

```ts
const KEYS = { folder: "bilbo.folder", customMarks: "bilbo.customMarks", selectedMarks: "bilbo.selectedMarks",
  customDevices: "bilbo.customDevices", steps: "bilbo.enabledSteps", params: "bilbo.params",
  paramValues: "bilbo.paramValues", customCommands: "bilbo.customCommands", history: "bilbo.history",
  presets: "bilbo.presets", testRuns: "bilbo.testRuns", stepOrder: "bilbo.stepOrder",
  legacy: { release: "bilbo.release", ... } };
```

2. **Typed getters, with defaults, and sanitising.** E.g.
   `get steps(): StepId[] { return this.state.get(KEYS.steps, DEFAULT_STEPS) }`;
   `get order()` runs `commandOrder(...)` so it's always complete;
   `get selectedMarks()` filters to marks that still exist; `get params()` sanitises.
3. **Setters are `update` calls that return the promise**, so callers `await store.setX(...)`.
4. **No state in memory.** The Store holds no copies: it re-reads from the memento each time. One
   source of truth means no "forgot to update the cache" bugs. (Reads are cheap.)
5. **Pure logic stays outside.** The Store calls pure functions (`addHistory`, `addEntry`,
   `recordRun`, `sanitizeState`), keeping the class a thin shell. `Store` only imports
   `vscode` for the `Memento` *type*, so tests construct it with a 6-line fake:

```ts
const memento = () => {
  const m = new Map<string, unknown>();
  return { get: (k: string, d?: unknown) => (m.has(k) ? m.get(k) : d),
           update: async (k: string, v: unknown) => void m.set(k, v), keys: () => [...m.keys()] };
};
const store = new Store(memento() as never);
```

### Migrations

Stored data outlives code. When the format changes you must not break old users:

- *Read-time migration (preferred):* `store.params` returns the new key if present, otherwise
  *computes* params from the old keys, writing nothing. The first change writes the new key;
  thereafter old keys are ignored. Reversible and safe.
- *Sanitise on read:* every getter that returns structured data drops what no longer makes sense
  (unknown command ids, params that were deleted from `constants.ts`, marks that no longer exist).
- *Never trust stored data's shape*: `sanitizeParams(input: unknown)` checks types field by field.

## Settings

Declared in `package.json` (`contributes.configuration.properties`); defaults mirrored in
`SETTINGS` (`constants.ts`). Read when needed:

```ts
const lensEnabled = () => vscode.workspace.getConfiguration().get<boolean>(SETTINGS.testCodeLens.key, SETTINGS.testCodeLens.default);
const historyMax = () => clampHistorySize(vscode.workspace.getConfiguration().get(SETTINGS.historySize.key),
                                          SETTINGS.historySize.default, SETTINGS.historySize.max);
```

- **Never cache a setting**; read it at the moment of use so changes apply immediately.
- **Validate**: users can type anything into `settings.json`. `clampHistorySize(value, fallback, limit)`
  accepts only a finite number, floors it, clamps to `[0, limit]`, else returns the fallback.
  `terminalMode(value)` accepts only the listed options. (The JSON schema in `package.json` shows
  warnings but does not stop a bad value.)
- **React to changes** when something must be redone:

```ts
vscode.workspace.onDidChangeConfiguration(async (ev) => {
  if (ev.affectsConfiguration(SETTINGS.historySize.key)) { await store.trimHistory(historyMax()); panel.refresh(); }
  if (ev.affectsConfiguration(SETTINGS.testHistorySize.key)) { await store.trimTestRuns(testHistoryMax()); panel.refresh(); }
  if (ev.affectsConfiguration(SETTINGS.testCodeLens.key)) testLens.refresh();
}),
```

- **Panel visibility** needs no code: the views' `"when": "config.bilbo.panels.status"` is evaluated by
  VS Code. The "Choose Panels…" command (`bilbo.selectPanels`) is a multi-select quick pick that
  writes the three settings with `cfg.update(key, value, vscode.ConfigurationTarget.Global)`.

Docs: https://code.visualstudio.com/api/references/contribution-points#contributes.configuration

## Context keys

`when` clauses can only see **context keys**: VS Code's built-ins (`view`, `viewItem`,
`resourcePath`, `config.*`, `editorLangId`...) and the ones you set:

```ts
await vscode.commands.executeCommand("setContext", "bilbo.folderSet", !!folder);
await vscode.commands.executeCommand("setContext", "bilbo.testFiles", { "/abs/path/test_a.py": true, ... });
```

and in `package.json`: `"when": "bilbo.folderSet"` or `"when": "resourcePath in bilbo.testFiles"`.

The `in` operator tests whether the left side is a *key of the object* value of the right side. That
is how we say "show Run with Bilbo only for files that are real test files of the chosen folder":
a `when` clause cannot compare against the (dynamic) chosen folder, so we publish the exact set of
paths as an object and let `in` do the lookup ([chapter 16](16-test-files-and-codelens.md)).

Docs: https://code.visualstudio.com/api/references/when-clause-contexts

## File watchers: following what bilbo and git do

bilbo can be run by hand in any terminal, and `git checkout` changes the branch behind our back. The
extension should notice, so it **watches files** instead of only trusting its own actions.

```ts
const watcher = vscode.workspace.createFileSystemWatcher(
  new vscode.RelativePattern(folder, `${STATE_DIR_NAME}/${STATUS_FILE_NAME}`));   // <folder>/.bilbo/device.yaml
watcher.onDidCreate(() => void refreshDevice());
watcher.onDidChange(() => void refreshDevice());
watcher.onDidDelete(() => void refreshDevice());
```

- `RelativePattern(base, glob)` scopes a glob to a folder. The base may be outside the workspace; we
  also watch git's `HEAD` file (path found with `git rev-parse --path-format=absolute --git-path HEAD`)
  with `new RelativePattern(Uri.file(dirname(head)), basename(head))`.
- **Watchers can miss changes outside the opened workspace**, so there are also a manual refresh
  button and a refresh whenever the window regains focus (`onDidChangeWindowState`).
- **Debounce bursts:** the test-file watcher (`testing/tests/**`) calls `schedule()`, which resets a
  200 ms timer, so creating 50 files triggers one refresh, not 50.
- **Dispose and re-create** the watcher when the chosen folder changes (`watchStatus()` disposes the
  old one first). Watchers are Disposables too.

Docs: https://code.visualstudio.com/api/references/vscode-api#FileSystemWatcher

### `refreshDevice()`: the hub

Everything that shows device/branch/folder state is updated in one function:

```ts
async function refreshDevice() {
  const folder = store.folder;
  await executeCommand("setContext", "bilbo.folderSet", !!folder);
  watchTestFiles(); await refreshTestFiles();
  if (!folder) { device = firmware = branch = undefined; status.text = "$(chip) Bilbo: set folder"; ... }
  else {
    const info = await readDeviceInfo(folder);      // read .bilbo/device.yaml (or run get-info --json)
    device = info.device; firmware = info.firmware;
    branch = await currentBranch(folder);           // git symbolic-ref --short -q HEAD
    status.text = `$(chip) ${device ?? "no device"}${firmware ? ` · fw ${firmware}` : ""}`;
  }
  const card = { folderSet, folder, device, firmware, branch, ticket, links: {...} };
  deviceView.update(card);                          // the webview
  status.tooltip = markdown(statusTooltip(card));   // the hover card
  devicesProvider.current = device; devicesProvider.refresh();
  testLens.refresh(); panel.refresh();
}
```

**One function that recomputes all dependents from state** is far easier to get right than many
small updates. Call it from: activation, the watchers, window focus, the refresh button, after
`setFolder`.

### Reading the device (`toolAdapter.ts`)

`INFO_SOURCE` (a constant) chooses how:

- `"file"` (default): `readFile(.bilbo/device.yaml)` then `parseStatus(text)`, a tiny parser for the flat
  `key: value` lines (plain or double-quoted values, `#` comments). No process, instant, and the
  watcher makes it live.
- `"command"`: run `bilbo get-info --json` quietly and `JSON.parse` the output.

If the file doesn't exist the reader returns `{}` ("not set").

## Quiet process runs (`runner.ts`)

`execTool(folder, args)` uses Node's `execFile` with `cwd: folder` and `env: venvEnv(folder)` and
returns `{ code, stdout, stderr }`; never throws. `currentBranch` and `gitHeadPath` run `git`. Use
`execFile` (not `exec`): it takes an argument **array**, so no shell, no quoting bugs, no injection.

## Rebuild checklist

1. `Store` with `folder` get/set backed by a fake memento in a test; `await` the update.
2. A setting + `getConfiguration().get` + a clamp function + test.
3. `setContext` for one key and a menu item using it.
4. A watcher on `.bilbo/device.yaml` calling a `refreshDevice` that just logs; run bilbo by hand and watch it fire.
5. Grow `refreshDevice` into the hub as new displays are added.
