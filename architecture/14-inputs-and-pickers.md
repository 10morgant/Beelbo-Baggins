# 14 · Input boxes, quick picks, dialogs and progress

> Files: `src/extension.ts` (`askInput`, `askValue`, `askCustom`, `pickDevice`, `addParam`,
> `addMark`, `selectPanels`, dialogs), `src/transfer.ts` + `src/transferFlow.ts` (the UI behind an
> interface). Sample: [quickinput-sample](https://github.com/microsoft/vscode-extension-samples/tree/main/quickinput-sample).
> Docs/UX: https://code.visualstudio.com/api/ux-guidelines/quick-picks

VS Code has a standard "ask the user something" UI: the box at the top centre of the window. It is
used for the Command Palette, file switcher, and for extensions that need input. Using it (instead of
a webview form) makes your extension feel native and keyboard friendly.

## 1. `showInputBox`: one text field

```ts
const value = await vscode.window.showInputBox({
  title: "Extra argument for build",              // bold heading
  prompt: "Products, separated by spaces",        // text under the box (ONE wrapped line)
  placeHolder: "offbrand_container",              // grey hint inside the empty box
  value: "suggested text",                        // initial content
  validateInput: (v) => (v.trim() ? undefined : "Enter a value"),   // undefined = OK, string = shown as an error, blocks Enter
  ignoreFocusOut: true,                           // don't close if the user clicks elsewhere
});
if (value === undefined) return;                  // undefined means the user pressed Esc: CANCEL
```

Rules we follow everywhere:

- **`undefined` = cancelled.** Always distinguish it from empty string `""` (which is a valid answer
  that may mean "clear"). A cancelled multi-step flow stops immediately and changes nothing.
- **Validate as you type** with `validateInput`, reusing the *same pure functions* that run later
  (`valueError`, `pytestArgsError`, `customError`, `presetNameError`, `isValidDeviceName`). A rule
  lives in one place and is unit-tested.
- Multi-step flows put the step in the title (`"New custom command (1/2)"`).

## 2. `createInputBox`: when `showInputBox` isn't enough

`showInputBox` is a function call with options. `createInputBox()` gives an **object** you configure and
listen to; use it when you need extras. The `askInput` helper (in `extension.ts`) exists because we
wanted a **button with a tooltip listing the variables one per line**: an input box's `prompt` is a
single wrapped line and cannot show line breaks (VS Code renders it as plain text), but a button's
tooltip can.

```ts
function askInput(o: { title; prompt; placeholder?; value?; validate? }): Promise<string | undefined> {
  return new Promise((resolve) => {
    const box = vscode.window.createInputBox();
    box.title = o.title;
    box.prompt = `${o.prompt} Variables: ${variableHelp()} (hover the ⓘ above for what they are)`;
    box.value = o.value ?? "";
    box.ignoreFocusOut = true;
    box.buttons = [{ iconPath: new vscode.ThemeIcon("info"), tooltip: variableLines() }];   // title-bar button
    let done = false;
    const finish = (value?: string) => { if (done) return; done = true; box.dispose(); resolve(value); };
    box.onDidChangeValue((v) => void (box.validationMessage = o.validate?.(v)));          // validate as you type
    box.onDidAccept(() => {                                                                // Enter pressed
      const error = o.validate?.(box.value);
      if (error) box.validationMessage = error; else finish(box.value);
    });
    box.onDidHide(() => finish());                                                         // Esc or clicked away
    box.show();
  });
}
```

The pattern for turning *event-based* UI into `await`-able code: wrap in a `Promise`, `resolve` from
the event handlers, and guard with a `done` flag because both `onDidAccept` (→ `finish(value)`) and
`onDidHide` (→ `finish()`) fire in the normal accept path (accept hides the box).

## 3. Quick picks: choose from a list

### `showQuickPick`: simple

```ts
const picked = await vscode.window.showQuickPick(
  [ { label: "$(package) product", description: "-p <value>", detail: "limit to some products", id: "product" },
    { label: "", kind: vscode.QuickPickItemKind.Separator, id: "" },
    { label: "$(add) Custom argument…", detail: "...", id: CUSTOM } ],
  { title: "Add an argument to build", matchOnDetail: true });
```

- Items are objects with a `label` (supports `$(icons)`), optional `description` (same line, dim),
  `detail` (second line), and **any extra fields you like** (`id`), returned back to you.
- `kind: Separator` draws a divider. `canPickMany: true` shows checkboxes (`selectPanels`; set
  `picked: true` on items to pre-tick them).
- `undefined` again means cancelled.

### `createQuickPick`: interactive lists (the device picker)

`pickDevice()` needs per-item trash buttons and an "Add new device…" entry. That requires the object API:

```ts
const qp = vscode.window.createQuickPick<vscode.QuickPickItem>();
qp.title = "Bilbo: choose a device";
const render = () => { qp.items = [ ...store.devices.map((name) => ({
      label: name, description: name === current ? "current" : undefined,
      buttons: store.isCustomDevice(name) ? [{ iconPath: new vscode.ThemeIcon("trash"), tooltip: "Remove from list" }] : [] })),
    { label: "", kind: vscode.QuickPickItemKind.Separator }, { label: ADD_DEVICE } ]; };
qp.onDidTriggerItemButton(async (e) => { await store.removeDevice(e.item.label); render(); });   // per-item button
qp.onDidAccept(async () => { /* read qp.selectedItems[0]; for ADD_DEVICE hide and showInputBox */ });
qp.onDidHide(() => { qp.dispose(); resolve(result); });
qp.show();
```

Built-in devices have no trash button (they live in `constants.ts`); user-added ones do. The
`onDidHide → dispose → resolve` ending is the same promise pattern as above.

## 4. Dialogs

```ts
await vscode.window.showOpenDialog({ canSelectFiles: false, canSelectFolders: true, canSelectMany: false,
                                     openLabel: "Use as Bilbo Folder", defaultUri: Uri.file(old) });   // → Uri[] | undefined
await vscode.window.showSaveDialog({ title, defaultUri: Uri.file(suggestedPath) });                       // → Uri | undefined
```

Native OS dialogs. On Linux, choosing files *and* folders in one dialog isn't reliable, so we ask for
files only when putting a file. Use `.fsPath` on the returned Uri.

## 5. Notifications and confirmations

```ts
vscode.window.showInformationMessage("Select some terminal text first.");
vscode.window.showWarningMessage("Not running: ...");
vscode.window.showErrorMessage("...");
const pick = await vscode.window.showWarningMessage("Delete preset?", { modal: true }, "Delete");   // buttons
if (pick !== "Delete") return;
```

- Pass button labels after the options; the result is the label clicked, or `undefined`.
- `{ modal: true }` blocks until answered: right for destructive confirmations (delete preset, replace
  preset, delete custom command), too heavy for hints.
- **Say why** you refused: every "Not running: ..." message names the reason and the setting or file
  that controls it.

## 6. Progress

```ts
vscode.window.withProgress(
  { location: vscode.ProgressLocation.Notification, title: "Bilbo: connecting with bilbo telnet…" },
  () => RemoteSession.open(spawnTool(folder, [TOOL.commands.telnet])));
```

Shows a notification with a spinner for as long as the returned promise runs. Used while connecting to
the device ([chapter 17](17-device-files-telnet.md)).

## 7. Keeping UI testable: put the dialogue behind an interface

`transferFlow.ts` contains the *logic* of get/put (which questions in which order, how the browser
loops, what happens when connecting fails) but never imports `vscode`. It talks to the editor through:

```ts
export interface TransferUi {
  input(o: { title; value?; placeHolder?; validate? }): Promise<string | undefined>;
  pick(title: string, rows: { label: string; description?: string }[]): Promise<number | undefined>;  // index, or undefined
  saveDialog(title: string, defaultPath: string): Promise<string | undefined>;
  openFile(title: string, folder: string): Promise<string | undefined>;
  warn(message: string): void;  error(message: string): void;
  activeFile(): string | undefined;
}
```

`transfer.ts` is the 40-line adapter implementing it with real `vscode.window` calls (e.g. `pick` maps
rows to quick pick items carrying their index and returns it). The tests pass a fake `TransferUi` that
returns scripted answers (`inputs.shift()`), so the whole dialogue (cancel at each step, typed vs
picked, folders-only mode, error handling) is tested with no editor.

> **Why not `mock.module("vscode")`?** In Bun it is process-wide; one test file's fake `vscode`
> replaces another's. The interface approach avoids that and follows the "pure logic" rule
> ([chapter 19](19-testing.md)).

## Rebuild checklist

1. A command that does `showInputBox` with `validateInput` and an early `return` on `undefined`.
2. A `showQuickPick` with `$(icons)`, a separator and extra fields.
3. `createQuickPick` with item buttons.
4. `createInputBox` wrapped in a Promise; confirm Esc resolves `undefined` exactly once.
5. A modal confirm before a destructive action.
6. Move multi-step logic into a pure function with an injected `Ui` interface; test it with a fake.
