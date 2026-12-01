# 19 · Testing

> Folder: `test/`. Runner: [`bun test`](https://bun.sh/docs/cli/test) (Jest-compatible API from
> `bun:test`). Typecheck separately: `bun run typecheck`.
> VS Code's own testing guide (for tests that run *inside* VS Code, which this project does not use):
> https://code.visualstudio.com/api/working-with-extensions/testing-extension

## The strategy in one paragraph

Almost all behaviour lives in **pure modules** that never import `vscode`, so it is tested as ordinary
TypeScript in milliseconds: no VS Code, no extension host. The few modules that import `vscode` are kept
thin. Where something *must* touch `vscode` (terminals), the test provides a fake `vscode` module. Real
interactions with the actual `bilbo` CLI are tested in a few **live** tests that skip themselves if the
Python venv isn't built. UI that can't be unit-tested (layout, clicks) is checked by hand or by driving a
real VS Code (below). This is why [chapter 01](01-big-picture.md)'s rule 5 matters so much.

## The API in 30 seconds

```ts
import { describe, expect, test, beforeEach, afterEach, mock } from "bun:test";

describe("buildChain", () => {
  test("a modifier's command comes first", () => {
    expect(buildChain(["build", "skip-jenkins"])).toEqual(["skip-jenkins", "build"]);
  });
  test("async works", async () => { expect(await somePromise()).toBe(1); });
});
```

`toEqual` (deep equality), `toBe` (identity), `toContain`, `toBeUndefined`, `toThrow`, `rejects.toThrow`,
`toHaveLength`, `toMatchObject`, `expect.arrayContaining`. Run one file: `bun test test/core.test.ts`.
Filter: `bun test -t "terminal"`.

## What each test file covers

| File | Covers | Style |
| --- | --- | --- |
| `core.test.ts` | chain building, order, quoting, `splitArgs`, terminal line, test-file helpers, `findTests` | pure |
| `params.test.ts` | params model, shared/required/positional, migration, Store params | pure + fake memento |
| `constants.test.ts` | the rules in [chapter 06](06-constants-design.md) (no stray literals, settings agree, menu regexes) | reads source and `package.json` |
| `store.test.ts`, `history.test.ts`, `presets.test.ts`, `testHistory.test.ts`, `custom.test.ts` | the remembered lists and Store wrappers | pure + fake memento |
| `variables.test.ts`, `branchLinks.test.ts`, `deviceLinks.test.ts`, `deviceCard.test.ts`, `statusTooltip.test.ts` | text/URL/HTML builders | pure |
| `remote.test.ts` | `cleanOutput`, `parseListing`, `pickerRows`, `RemoteSession` (scripted fake transport + live) | pure + live |
| `transfer.test.ts` | the get/put dialogue with a fake `TransferUi` | pure |
| `terminal.test.ts` | the terminal pool, busy detection | fake `vscode` |
| `toolAdapter.test.ts`, `runner.test.ts` | talking to the real CLI | live |
| `legacyChain.ts` | helper (not a test) | adapter |

## Pattern 1: a fake Memento for the Store

See [chapter 10](10-state-settings-watchers.md): six lines make `Store` fully testable.

## Pattern 2: tests as a specification of exact output

For `buildChain`, tests assert the **exact array** for each feature combination. Because the output *is*
the product (a command line), pinning it exactly is the best regression net. When behaviour was
refactored (build/test special-casing replaced by params), the old tests were kept by writing a small
**adapter** (`test/legacyChain.ts`) that maps the old call shape (`release`, `pytestArgs`, `extras`)
onto the new API. Every old assertion kept passing: proof the refactor changed nothing observable.

> **Tip:** when you refactor, first make an adapter so the *old tests* run against the *new code*.

## Pattern 3: tests that don't hard-code what the config contains

Early tests literally listed the default command order. Adding a command to `constants.ts` broke
several tests that had nothing to do with it. Now such tests *compute* the default (`commandOrder()`)
and assert **relations** (this command is placed before that one; `test` stays last; swapping moves
neighbours) instead of fixed lists. Test behaviour, not the contents of your data.

## Pattern 4: fake `vscode` (only where unavoidable)

`terminal.test.ts` replaces the module:

```ts
mock.module("vscode", () => ({
  env: { shell: "/bin/zsh" },
  window: { terminals, createTerminal(options) { /* returns a fake recording sendText */ },
            onDidStartTerminalShellExecution: subscribe(listeners.start), ... },
}));
const { runInTerminal } = await import("../src/terminal");     // import AFTER mocking
```

and then *plays the shell*: `emit(listeners.start, terminal)` / `emit(listeners.end, terminal)`.

> **Gotcha: `mock.module` is process-wide in Bun.** All test files run in one process; registering a
> `vscode` fake in two files makes the later one overwrite the earlier. That's why only
> `terminal.test.ts` mocks `vscode`, and why the get/put dialogue was split into a pure `transferFlow`
> (tested with an injected `TransferUi`) and a thin `transfer.ts`. When you want to test logic that
> calls `vscode`, first try to move the logic out.

## Pattern 5: live tests against the real tool

```ts
const realTool = path.resolve(import.meta.dir, `../../bb/.venv/bin/${TOOL.name}`);
const live = existsSync(realTool) ? describe : describe.skip;     // skip cleanly if `uv sync` hasn't been run
live("against the real tool", () => { ... });
```

`beforeAll` builds a temp folder with a fake `.venv/bin` containing a symlink to the real executable
(and an empty `activate`) plus a tiny `testing/tests` tree, so `toolExecutable(folder)` finds it. They
check things unit tests can't: that the exact chain the extension builds is **accepted by the real CLI**
(including the `set-device --firmware X NAME build` example), that the typed three-line command works
from a bare shell in another directory (`spawnSync("bash", ["-c", ...])` with a minimal `PATH`), and a
full `RemoteSession` against `BILBO_TARGET=local`. Always restore `process.env` in `afterAll`.

## Pattern 6: throwaway tests for UI classes

`views.ts` imports `vscode` and can't join the shared test run. To check what the tree renders, write a
**temporary** test that mocks `vscode` with just `TreeItem`, `ThemeIcon`, `ThemeColor`, `EventEmitter`,
enums; builds a `PanelProvider` over a fake-memento `Store`; and prints each node's
`label / description / contextValue`. Run it alone (`bun test test/zz_tmp.test.ts`), read the output,
delete the file. It found real display bugs (e.g. `-p a b` shown while `-p a -p b` was run).

## Verifying the real UI (manual or scripted)

Unit tests don't prove the UI. Options:

1. **Manual:** F5 → Extension Development Host; click through the feature.
2. **Scripted:** launch an isolated VS Code with a throwaway profile and drive it over the Chrome DevTools
   protocol:

```sh
code --user-data-dir /tmp/x/ud --extensions-dir /tmp/x/ext \
     --extensionDevelopmentPath=<repo>/vscode --remote-debugging-port=9333 \
     --disable-workspace-trust --skip-welcome --new-window <folder>
```

   then connect to the websocket to read the DOM, click and screenshot. Tips: build first (the dev host
   loads `dist/`), set `"window.dialogStyle": "custom"` so modals are DOM, close via CDP `Browser.close`,
   delete the profile afterwards. It is heavy: use it for layout/click problems, not for logic.
3. **Official integration tests** (`@vscode/test-electron`) run your extension inside a real VS Code
   (https://code.visualstudio.com/api/working-with-extensions/testing-extension). Not used here because
   it needs a download and a display; the pure-module split makes it unnecessary for logic.

## Rules we follow

- *Tests accompany behaviour:* add/adjust tests for what you change.
- Tests read flags/names from `constants.ts` (`STEPS`, `TOOL`) instead of writing `--skip-...` literally.
- Don't test constants themselves, trivial getters or the framework.
- Use temp dirs for anything that writes or deletes (the "clear folder" test really deletes, in a temp dir).
- Before calling work done: `bun run typecheck && bun test`, and `uv run pytest -q` in `bb/`.

## Known failing test (not yours)

`bb/tests/test_cli.py::test_skip_flags_of_the_real_suite[--skip-system-tests-tests/knockoff_system-...]`
fails because `conftest.py` was half-renamed (`knockoff_router` → `knockoff_system`,
`--skip-router-tests` → `--skip-jenkins-tests`). It pre-dates this work; leave it or fix it
deliberately, don't "fix" it silently.
