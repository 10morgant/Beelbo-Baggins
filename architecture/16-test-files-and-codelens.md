# 16 · Test files, context-menu items and CodeLens

> Files: `src/core.ts` (`toTestingRelative`, `isTestFile`, `listTestFiles`, `listTestFolders`,
> `testArgsForPaths`, `findTests`), `src/testLens.ts`, `src/extension.ts` (`runTests`,
> `runTestByName`, `refreshTestFiles`, `watchTestFiles`, `analyseSelection`), `package.json`
> (`explorer/context`, `editor/title`, `editor/context`, `terminal/context`).
> Tests: `test/core.test.ts`. Sample:
> [codelens-sample](https://github.com/microsoft/vscode-extension-samples/tree/main/codelens-sample).
> Docs: https://code.visualstudio.com/api/references/vscode-api#CodeLensProvider

Three ways to run tests without opening the tree: right-click a file or folder, press a button in the
editor title bar of a test file, or click a **CodeLens** above a single test function. All end up in
`runChain(folder, files, extraArgs, testName)` ([chapter 07](07-commands-and-chains.md)).

## What counts as a test file

bilbo runs pytest from `<folder>/testing`, and test files live in `<folder>/testing/tests/**.py`. Pure
helpers in `core.ts` encode that:

- `toTestingRelative(folder, fsPath)`: the path **relative to `testing/`**, using `/` (e.g.
  `tests/prod/test_a.py`), or `undefined` if it is outside `testing/tests`. It rejects `..` escapes and
  absolute results (`path.relative` can return those).
- `isTestFile`: a `.py` file *strictly inside* `testing/tests` (not the root, not a folder).
- `isTestFolder`: a directory strictly inside `testing/tests`.
- `listTestFiles(folder)`: recursive walk of `testing/tests` returning absolute paths, ignoring
  unreadable directories. `listTestFolders` derives the directories that contain at least one `.py` below.
- `testArgsForPaths(folder, fsPaths)` → `{ args: ["test", ...relativePaths], rejected }`:
  folders and files are separated; a file already inside a selected folder is dropped as redundant,
  and a folder nested in another selected folder too; anything not a test file/folder is `rejected` (the
  UI says "Skipped N path(s) that are not ..."). Paths are relative to `testing/` because bilbo runs
  pytest *from* `testing/`.

## Making menus appear only for test files: context keys

The menu entries must show only for real test files of the **chosen** folder, but a `when` clause
can't compare against a value that changes (the user's folder). The trick ([chapter 10](10-state-settings-watchers.md)):
publish the set of paths as a context key *object*, and use the `in` operator.

```ts
async function refreshTestFiles() {
  const files: Record<string, true> = {};
  if (folder) for (const f of listTestFiles(folder)) files[f] = true;
  await vscode.commands.executeCommand("setContext", "bilbo.testFiles", files);
  // ...same for bilbo.testFolders
}
```
```json
{ "command": "bilbo.runTests", "when": "resourcePath in bilbo.testFiles || resourcePath in bilbo.testFolders", "group": "bilbo@2" }
```

`resourcePath` is the path of the file/folder you right-clicked (or the open editor). The key is
refreshed when the folder changes and by a **file watcher** on `testing/tests/**`
(`onDidCreate`/`onDidDelete`, debounced 200 ms) so new test files get the menu.

Where the same command is offered:

| Menu | When |
| --- | --- |
| `explorer/context` | the file/folder is a test file or folder |
| `editor/title` (a button, `group: "navigation@1"`, with `run-light/dark.svg`) | the open file is a test file |
| `editor/context` | same |

## Handling multi-selection (`runTests`)

A command run from the Explorer receives **(clicked, selected)**: the Uri you right-clicked and the
array of all selected Uris. From the editor title it receives the file Uri, from the palette nothing.

```ts
async function runTests(clicked?: vscode.Uri, selected?: vscode.Uri[]) {
  const uris = selected?.length ? selected : clicked ? [clicked] : [];
  const active = vscode.window.activeTextEditor?.document.uri;
  if (!uris.length && active) uris.push(active);          // from the palette: use the open file
  const { args, rejected } = testArgsForPaths(folder, uris.map((u) => u.fsPath));
  if (rejected.length) showWarningMessage(`Skipped ${rejected.length} path(s) ...`);
  if (args.length === 1) return;                           // only "test": nothing valid selected
  await runChain(folder, args.slice(1));                   // drop "test": the chain adds its own
}
```

`runChain` runs the **ticked** commands with those files; it makes sure the command that takes files
(`test`, the step with `files: true`) is included even if not ticked.

## CodeLens: "Run Bilbo test -k name" above each test

> **Concept: CodeLens.** Clickable, greyed text rendered *above a line* in an editor. A
> `CodeLensProvider` returns `CodeLens` objects (a `Range` and a `Command`) for a document, on demand.

```ts
export class TestLens implements vscode.CodeLensProvider {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeCodeLenses = this.changed.event;          // fire to make VS Code re-ask
  constructor(private readonly folder: () => string | undefined, private readonly enabled: () => boolean) {}
  refresh() { this.changed.fire(); }

  provideCodeLenses(doc: vscode.TextDocument): vscode.CodeLens[] {
    const folder = this.folder();
    if (!this.enabled() || !folder || !isTestFile(folder, doc.uri.fsPath)) return [];
    return findTests(doc.getText()).map((t) =>
      new vscode.CodeLens(new vscode.Range(t.line, 0, t.line, 0), {
        title: `$(play) Run ${TOOL.label} test -k ${t.name}`,
        tooltip: "Runs the ticked commands with only this test",
        command: "bilbo.runTestByName",
        arguments: [doc.uri, t.name],        // passed to the command handler
      }));
  }
}
```

Registered with `vscode.languages.registerCodeLensProvider({ language: "python" }, testLens)` (the
*selector* limits it to Python files; the provider then checks it is one of *our* test files).

- The provider takes **functions** (`folder: () => ...`, `enabled: () => ...`) rather than values, so
  it always sees the current folder and setting without being re-created. The setting change
  handler calls `testLens.refresh()`.
- `findTests(text)` is a one-regex scanner: `^\s*(?:async\s+)?def\s+(test\w*)\s*\(` per line, any
  indent (so it finds methods in classes). Pure and tested. (A real parser would be more exact;
  a line regex is enough for pytest's naming convention and costs nothing.)
- `runTestByName(uri, name)` converts the file to a testing-relative path and calls
  `runChain(folder, [file], ["-k", name], name)`. **The file is passed too**: `-k test_x` alone would
  also match same-named tests in other files.

## Analyse selected terminal text

Right-click in a terminal with text selected → **Analyse Selection with Bilbo**.

- Menu: `"terminal/context"` with `"when": "terminalTextSelected && bilbo.folderSet"`.
- Problem: **there is no API to read a terminal's selection.** The workaround in `analyseSelection`:
  save the clipboard, write a unique sentinel to it, run the built-in command
  `workbench.action.terminal.copySelection`, read the clipboard, restore the old clipboard. If the
  result is still the sentinel (or empty), nothing was selected.
- The text is written to `<folder>/.bilbo/analyse-input.txt` and `bilbo analyse -f that-file` is typed
  into the terminal (a file avoids shell-quoting arbitrary output and size limits).

## Rebuild checklist

1. Implement `toTestingRelative`/`isTestFile`/`testArgsForPaths` with tests first (edge cases: `..`,
   root, nested folder + file, non-py).
2. Publish `bilbo.testFiles` with `setContext`; add an `explorer/context` entry using `in`.
3. Handle `(clicked, selected)` in `runTests`.
4. Add the file watcher + debounce.
5. Add `findTests` + the CodeLens provider; confirm the lens appears and `arguments` arrive.
6. Add the terminal-selection command last (it's the hackiest).
