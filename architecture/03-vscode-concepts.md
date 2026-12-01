# 03 · VS Code extension concepts (from zero)

If you have never written an extension, read this chapter slowly. Every later chapter uses these
ideas. Official overview: https://code.visualstudio.com/api. The hands-on tutorial
https://code.visualstudio.com/api/get-started/your-first-extension is worth doing once (15 minutes)
before you continue; the sample repo
[vscode-extension-samples](https://github.com/microsoft/vscode-extension-samples) (see
`helloworld-sample`) is the same thing as code.

## What an extension is

An extension is a folder with a **manifest** (`package.json`) and, usually, one JavaScript file that
VS Code loads. Two halves:

- **Static declarations** in `package.json` (`contributes`): "I add a view called X, a command with
  id Y, a menu item Z, a setting W." VS Code reads these *before running any of your code*, so
  menus and views appear instantly and the extension can stay unloaded until needed.
- **Code** (`main`): a function `activate()` that registers the *behaviour* behind those
  declarations: "when command Y runs, do this."

> **Concept: contribution points.** Anything you "add" to the VS Code UI declaratively is a
> *contribution point*: `commands`, `menus`, `views`, `viewsContainers`, `configuration`,
> `keybindings`, `languages`, ... Reference:
> https://code.visualstudio.com/api/references/contribution-points

This split causes the most common beginner confusion: **a command needs two things**, an entry in
`contributes.commands` (title, icon, category: how it looks in menus and the palette) and a
`registerCommand` call in code (what it does). Same string id in both.

## The extension host

Your code does not run in the window you look at. VS Code starts a separate **extension host**
process (Node.js) and talks to the UI over messages. Consequences:

- You write ordinary Node code (`fs`, `child_process`, `path`...). You have **no DOM**. To show
  HTML you must use a *webview* ([chapter 12](12-webview-status-card.md)).
- The `vscode` module is not on npm for you to install. The host injects it when your bundle does
  `require("vscode")`. That is why the build marks it `--external vscode` and why `@types/vscode`
  (only types) is a dev dependency.
- **Remote development** (SSH, WSL, containers): VS Code runs a server on the remote machine. An
  extension with a `main` file and no `extensionKind` runs in the **remote** host, next to your
  files. So `fs`, `child_process` and terminals all act on the remote machine, which is what this
  project wants. Docs: https://code.visualstudio.com/api/advanced-topics/remote-extensions

## The manifest, field by field

`package.json` of this project (trimmed; the `//` comments are for you, real JSON has none):

```jsonc
{
  "name": "bilbo-vscode",            // id part 1
  "publisher": "local",              // id part 2 → extension id "local.bilbo-vscode"
  "version": "0.6.7",
  "engines": { "vscode": "^1.93.0" },   // minimum VS Code version (see below)
  "main": "./dist/extension.js",        // the file VS Code loads
  "activationEvents": ["onStartupFinished"],
  "icon": "media/icon.png",             // must be PNG for the marketplace-style listing
  "contributes": { "viewsContainers": {...}, "views": {...}, "commands": [...],
                   "menus": {...}, "configuration": {...} },
  "scripts": { "build": "...", "typecheck": "tsc --noEmit", "test": "bun test", "package": "..." },
  "devDependencies": { "@types/vscode": "1.93.0", "@types/bun": "...", "@types/node": "...",
                       "@vscode/vsce": "...", "typescript": "..." }
}
```

- **`engines.vscode`** is the oldest VS Code that may load the extension. It must be `>=` the version
  of `@types/vscode` you use (here both are 1.93, because the shell-integration API we need became
  stable in 1.93). Anything newer than `engines` in the types will not compile; that is the safety
  net that stops you using an API too new for your users.
- **`activationEvents`**: *when* VS Code loads your code. We use `onStartupFinished` because the
  extension has background duties (status bar item, file watchers) that must exist even if you never
  click anything. Without it, VS Code would only load the code the first time one of your commands
  runs (commands declared in `contributes.commands` activate the extension automatically in recent
  VS Code versions). Reference: https://code.visualstudio.com/api/references/activation-events
- **Reference for every field:** https://code.visualstudio.com/api/references/extension-manifest

## `activate`, `deactivate`, and Disposables

```ts
// src/extension.ts
export function activate(context: vscode.ExtensionContext) { ... }
export function deactivate() {}
```

VS Code calls `activate` once. `context` gives you:

- `context.subscriptions`: a list to which you push things to clean up on shutdown,
- `context.globalState` / `workspaceState`: persistent key-value storage ([chapter 10](10-state-settings-watchers.md)),
- paths like `context.extensionPath`.

> **Concept: Disposable.** Almost everything you register returns a `Disposable` (an object with a
> `.dispose()` method): commands, event listeners, tree views, file watchers, status bar items.
> Push them into `context.subscriptions` and VS Code disposes all of them when the extension is
> deactivated. Forgetting this leaks listeners. In `extension.ts` there is one big
> `context.subscriptions.push(...)` near the end.

## Commands

```ts
// register behaviour (code):
vscode.commands.registerCommand("bilbo.runPipeline", () => { /* ... */ });
```
```json
// declare how it looks (manifest):
{ "command": "bilbo.runPipeline", "title": "Run Enabled Commands", "category": "Bilbo", "icon": "$(play)" }
```

- Ids are global strings. We prefix everything with `bilbo.` to avoid collisions.
- A declared command appears in the **Command Palette** (Ctrl+Shift+P) as "Bilbo: Run Enabled
  Commands". To hide one from the palette (because it needs an argument the palette can't give, such
  as a tree node) add a `commandPalette` menu entry with `"when": "false"`.
- Other code can run any command: `vscode.commands.executeCommand("bilbo.refresh")`. The webview and
  the hover card both do this to trigger things.
- A command can receive **arguments**. When a command is attached to a tree item's button, VS Code
  passes that item (our "node") as the first argument. The menu code and `registerCommand`
  handlers in this project all take an optional `node?: Node` and check `node?.kind`.

Guide: https://code.visualstudio.com/api/extension-guides/command

## Menus, groups and `when` clauses

`contributes.menus` places commands in built-in menus. The ones this project uses:

| Menu id | Where it shows |
| --- | --- |
| `commandPalette` | the Command Palette (used only to hide commands) |
| `view/title` | the toolbar at the top of a view |
| `view/item/context` | on tree rows: right-click menu and **inline buttons** |
| `explorer/context` | right-click in the file Explorer |
| `editor/title`, `editor/context` | the editor's title bar / right-click menu |
| `terminal/context` | right-click in a terminal |

Each entry may have:

- `"when": "<expression>"`: the item only shows if the expression is true. Expressions use
  **context keys** (`view == bilbo.panel`, `viewItem == preset.entry`, `resourcePath in bilbo.testFiles`,
  `config.bilbo.panels.status`). Reference of built-in keys:
  https://code.visualstudio.com/api/references/when-clause-contexts
- `"group"`: ordering and placement. In `view/item/context`, a group named `inline` (or
  `inline@2`, with a number to order) puts a **button on the row itself**. `navigation` puts a
  button in a toolbar. Other group names are just sections of a context menu, sorted by name.

You can create your own context keys from code: `vscode.commands.executeCommand("setContext",
"bilbo.folderSet", true)`. We use it so menus can depend on "which test files exist"
([chapter 16](16-test-files-and-codelens.md)).

## Settings

`contributes.configuration` declares settings (they appear in the Settings UI under the extension's
name, and get JSON-schema validation and completion in `settings.json`):

```json
"bilbo.terminal.mode": { "type": "string", "enum": ["reuse", "new"], "default": "reuse",
                         "enumDescriptions": ["...", "..."], "markdownDescription": "..." }
```

Read at run time with `vscode.workspace.getConfiguration().get("bilbo.terminal.mode")` and react to
changes with `vscode.workspace.onDidChangeConfiguration`. (Chapter 10.)

## Icons

- **Codicons** are VS Code's built-in icon font. In text, write `$(name)`, e.g. `$(play)` in a
  command `icon`, a status bar `text`, or a quick pick label. Browse them:
  https://microsoft.github.io/vscode-codicons/dist/codicon.html and
  https://code.visualstudio.com/api/references/icons-in-labels
- In code, tree icons are `new vscode.ThemeIcon("beaker", new vscode.ThemeColor("charts.green"))`.
  Colour ids come from the theme palette: https://code.visualstudio.com/api/references/theme-color
- Your own SVGs (activity bar icon `media/bilbo.svg`, editor title button `run-dark.svg` /
  `run-light.svg`) are files referenced from the manifest.

## Uri vs file path, Thenable vs Promise

- `vscode.Uri` represents a resource (`file:///home/me/x.py`, or something remote). For local files
  use `uri.fsPath` to get a path, and `vscode.Uri.file(path)` to go back.
- Many API calls return `Thenable<T>`: promise-like (you can `await` it) but without `.catch`. Wrap
  in `Promise.resolve(...)` when you need a real Promise (we do in `transfer.ts`).

## Running and debugging your extension

1. `bun run build` produces `dist/extension.js` (VS Code loads the *bundle*, not your `.ts`).
2. Press **F5** (or Run → "Run Extension"). `.vscode/launch.json`:

```json
{ "version": "0.2.0", "configurations": [{
    "name": "Run Extension", "type": "extensionHost", "request": "launch",
    "args": ["--extensionDevelopmentPath=${workspaceFolder}"],
    "outFiles": ["${workspaceFolder}/dist/**/*.js"],
    "preLaunchTask": "build" }] }
```

   and `.vscode/tasks.json` has a `build` task running `bun run build`. A second window, the
   **Extension Development Host**, opens with your extension loaded.
3. After changing code: rebuild, then in the dev host run **Developer: Reload Window**. VS Code
   reads views/commands only when the extension host starts, so *new views and commands do not
   appear without a reload*.
4. **Developer: Toggle Developer Tools** shows console output; "Output → Log (Extension Host)"
   shows errors thrown in `activate`.
5. To use the extension for real: `bun run package` makes `bilbo-vscode-<version>.vsix`; install
   with Extensions view → `…` → *Install from VSIX…* (in a remote window this installs it **on the
   remote**), then reload.

Docs: https://code.visualstudio.com/api/working-with-extensions/testing-extension (covers the
dev-host and test setup), and for debugging https://code.visualstudio.com/api/get-started/your-first-extension.

## A vocabulary you will see everywhere

| Word | Meaning |
| --- | --- |
| **View container** | an icon in the Activity Bar (left edge) that opens a side bar; ours is "Bilbo" |
| **View** | one collapsible panel inside it: Status, Devices, Bilbo |
| **Tree view** | a view whose content is a tree of rows ([chapter 09](09-tree-views.md)) |
| **Webview** | a view (or panel) whose content is your own HTML ([chapter 12](12-webview-status-card.md)) |
| **Status bar item** | a small clickable text at the bottom ([chapter 13](13-status-bar-and-hover.md)) |
| **Quick pick / input box** | the dropdown list / text box at the top centre ([chapter 14](14-inputs-and-pickers.md)) |
| **CodeLens** | clickable text above a line of code ([chapter 16](16-test-files-and-codelens.md)) |
| **Memento** | a persistent key-value store (`globalState`) ([chapter 10](10-state-settings-watchers.md)) |
| **Context key** | a named value that `when` clauses can test |

## Files covered

`package.json` (the manifest), `.vscode/launch.json`, `.vscode/tasks.json`, `src/extension.ts`
(`activate`).
