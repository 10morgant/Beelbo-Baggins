# 21 · Gotchas, glossary and link index

## Gotchas learned the hard way

### bilbo / click

- **A greedy positional swallows the next command.** Use options (`-p`), not `nargs=-1` positionals, in
  chain groups.
- **Options must come before positionals** (`set-device --firmware X NAME`). That is why param order
  in `constants.ts` matters.
- **`test` must be last**; click gives it everything after (including `--`, of which click strips the
  first). In the extension: `last: true`, `passthrough: true`.
- **`uv sync` installs a copy.** After editing `bb/src`, `uv sync --reinstall-package bilbo`.
- **`CliRunner` can't supply a real stdin.** Test `bilbo telnet` as a subprocess.

### VS Code

- **Views/commands/menus are read when the extension host starts.** Always *Reload Window* after
  rebuilding or installing.
- **A command needs two declarations** (manifest `contributes.commands` + `registerCommand`), with the
  same id. Commands that take a node also need `commandPalette` `"when": "false"`.
- **`contextValue` drives inline buttons.** Change it → update the `package.json` regexes (a test checks).
- **Status bar items can't show custom SVGs**, only codicons/text: hence the 🐝 emoji. Menu icons
  can't use `currentColor`: hence `run-light.svg`/`run-dark.svg`.
- **The extension icon must be PNG** (`media/icon.png`).
- **vsce rejects relative links in `README.md`** when no repository is configured: write paths as plain
  code text.
- **`mock.module("vscode")` is global in Bun**: one fake per process (chapter 19).
- **`showInputBox`'s `prompt` can't show line breaks.** Put lists in a button tooltip
  (`createInputBox`) or a Markdown tooltip.
- **Terminal text can't be read via API**: copy-to-clipboard workaround (chapter 16).
- **`sendText` is typing, not running**: it neither waits nor checks busy (chapter 11).
- **Shell integration can be absent** (unsupported shell, setting off, inside nested sessions).
- **Parallel tool calls race** (when building tooling): don't `mkdir` and create files in the same batch;
  don't typecheck while editing.
- **Don't write dangerous defaults** (the clear-folder guard): refuse relative paths, `/`, home.
- **In a remote window, the `.vsix` must be installed on the remote.**

### TypeScript / bundling

- `bun run build` succeeding does **not** mean types are right (`noEmit` typecheck is separate).
- `--external vscode` is required in the bundle command.
- `as const` is what makes derived types possible; forgetting it widens everything to `string`.

### Design reminders

- Keep **all state in one place** (the Store) and re-render from it; never trust the UI as state.
- **Sanitise everything read from storage.** Data outlives code.
- **Prefer refusing with a clear message** over guessing (unset variable, unsafe value, missing path,
  chain warnings).
- **Pure first.** If you reach for `vscode` in a function that only transforms data, move it.

## Glossary

| Term | Meaning |
| --- | --- |
| **Activation event** | When VS Code loads the extension (`onStartupFinished` here) |
| **ArgEntry** | One switched-on param of a command: `{ id, value? }` |
| **bilbo** | The Python CLI the extension drives |
| **Chain** | One bilbo invocation with several sub-commands: `bilbo build sync test` |
| **Claim** | Reserving a terminal the moment it's chosen so concurrent runs don't share it |
| **CodeLens** | Clickable text above a code line |
| **Codicon** | VS Code's built-in icon set, written `$(name)` |
| **Command (VS Code)** | A named action with an id; run from menus, palette, code |
| **Command (bilbo)** | A sub-command of the CLI (`build`, `test`...). In the extension a "step" |
| **Context key** | A named value `when` clauses can test (`bilbo.folderSet`) |
| **contextValue** | A string on a tree item that menu `when` clauses test (`viewItem == ...`) |
| **Contribution point** | A declarative `package.json` hook: `commands`, `menus`, `views`, `configuration`... |
| **CSP / nonce** | Content Security Policy / one-time token allowing a specific `<script>` |
| **Disposable** | An object with `.dispose()`; push to `context.subscriptions` |
| **Extension host** | The Node process your extension runs in |
| **Flag / value / raw** | The three param kinds |
| **globalState** | Persistent per-user key-value store (`Memento`) |
| **Leading (param)** | Placed before the modifier flags |
| **Marks** | pytest markers (`smoke`, `slow`...) combined into `-m "a or b"` |
| **Memento** | The key-value storage interface (`get`/`update`) |
| **Modifier** | A row that runs its own command first and adds a flag to commands taking modifier flags |
| **Node** | An item in the tree provider's data (a TypeScript union here) |
| **Passthrough** | Everything after `--` goes to pytest |
| **Pinned** | A param always shown under its command |
| **Pool (terminals)** | The set of `bilbo-ext`, `bilbo-ext (2)`... terminals |
| **Positional** | An argument with no flag in front |
| **Preset** | A saved chain setup |
| **Provider** | An object VS Code calls for data (`TreeDataProvider`, `CodeLensProvider`, `WebviewViewProvider`) |
| **Pty** | Pseudo-terminal: lets a program drive another as if it had a terminal |
| **Pure module** | A module that doesn't import `vscode` |
| **Quick pick / input box** | The list / text box at the top of the window |
| **Sanitise** | Drop or repair stored data that no longer fits the current definitions |
| **Section** | A heading in the tree (Modifiers, Commands, Presets...) |
| **Shared (param)** | One value used by every command that has the param |
| **Shell integration** | VS Code feature reporting when terminal commands start/end |
| **Step** | A row defined in `STEP_DEFS` (modifier, command or tool) |
| **Store** | The class that wraps `globalState` |
| **Tool (row)** | A run-only entry, never in the chain |
| **Transport** | The tiny interface `RemoteSession` talks through (`write`/`onData`/`onClose`/`close`) |
| **Uri** | VS Code's resource identifier; `.fsPath` gives a file path |
| **vsix** | The packaged extension file |
| **Webview** | A sandboxed HTML page inside VS Code |
| **when clause** | A boolean expression over context keys controlling menus/views |

## Link index

### VS Code: start here
- API home: https://code.visualstudio.com/api
- First extension tutorial: https://code.visualstudio.com/api/get-started/your-first-extension
- Extension anatomy: https://code.visualstudio.com/api/get-started/extension-anatomy
- Samples (runnable, one feature each): https://github.com/microsoft/vscode-extension-samples

### Reference
- Manifest: https://code.visualstudio.com/api/references/extension-manifest
- Activation events: https://code.visualstudio.com/api/references/activation-events
- Contribution points: https://code.visualstudio.com/api/references/contribution-points
- VS Code API (all classes): https://code.visualstudio.com/api/references/vscode-api
- `when` clause contexts: https://code.visualstudio.com/api/references/when-clause-contexts
- Icons in labels / codicons: https://code.visualstudio.com/api/references/icons-in-labels ·
  https://microsoft.github.io/vscode-codicons/dist/codicon.html
- Theme colours: https://code.visualstudio.com/api/references/theme-color

### Guides used by this project
- Commands: https://code.visualstudio.com/api/extension-guides/command
- Tree views (incl. drag and drop): https://code.visualstudio.com/api/extension-guides/tree-view
- Webviews: https://code.visualstudio.com/api/extension-guides/webview
- Status bar UX: https://code.visualstudio.com/api/ux-guidelines/status-bar
- Views UX: https://code.visualstudio.com/api/ux-guidelines/views
- Quick picks UX: https://code.visualstudio.com/api/ux-guidelines/quick-picks
- Bundling: https://code.visualstudio.com/api/working-with-extensions/bundling-extension
- Publishing / packaging (vsce): https://code.visualstudio.com/api/working-with-extensions/publishing-extension
- Testing extensions: https://code.visualstudio.com/api/working-with-extensions/testing-extension
- Remote development and extensions: https://code.visualstudio.com/api/advanced-topics/remote-extensions
- Terminal shell integration: https://code.visualstudio.com/docs/terminal/shell-integration

### Sample projects most relevant here
- Tree view + drag and drop: https://github.com/microsoft/vscode-extension-samples/tree/main/tree-view-sample
- Webview view: https://github.com/microsoft/vscode-extension-samples/tree/main/webview-view-sample
- Terminal: https://github.com/microsoft/vscode-extension-samples/tree/main/terminal-sample
- CodeLens: https://github.com/microsoft/vscode-extension-samples/tree/main/codelens-sample
- Quick input: https://github.com/microsoft/vscode-extension-samples/tree/main/quickinput-sample
- Status bar: https://github.com/microsoft/vscode-extension-samples/tree/main/statusbar-sample
- Hello world: https://github.com/microsoft/vscode-extension-samples/tree/main/helloworld-sample

### Tools
- Bun: https://bun.sh/docs · test runner https://bun.sh/docs/cli/test · bundler https://bun.sh/docs/bundler
- TypeScript handbook: https://www.typescriptlang.org/docs/handbook/intro.html
- `@vscode/vsce`: https://github.com/microsoft/vscode-vsce
- uv: https://docs.astral.sh/uv/ · click: https://click.palletsprojects.com/ ·
  pytest: https://docs.pytest.org/ · cmd2: https://cmd2.readthedocs.io/
- Web security basics used by the webview: https://developer.mozilla.org/en-US/docs/Web/HTTP/CSP
