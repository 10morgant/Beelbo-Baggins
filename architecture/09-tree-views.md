# 09 · Tree views: the side bar

> Files: `package.json` (`viewsContainers`, `views`, `commands`, `menus`), `src/views.ts`
> (`PanelProvider`, `StepDragController`, `Node`), `src/devicesView.ts`, `src/extension.ts`
> (`createTreeView`, checkbox handler, command registration). Sample:
> [tree-view-sample](https://github.com/microsoft/vscode-extension-samples/tree/main/tree-view-sample)
> (it also shows drag and drop). Guide: https://code.visualstudio.com/api/extension-guides/tree-view

## What a tree view is

A **tree view** is a panel of rows you provide. VS Code draws it (icons, indentation, expand
arrows, inline buttons, drag handles); you supply the *data*.

> **Concept: the provider pattern.** VS Code never asks "give me the whole tree". It calls your
> *provider* lazily: `getChildren(parent?)` ("what are the children of this node? no parent means the
> roots") and `getTreeItem(node)` ("how should this node look?"). A **node** is any object you
> choose (a TypeScript union is ideal). When your data changes you fire an event and VS Code re-asks.

### Declaring the views (manifest)

```json
"viewsContainers": { "activitybar": [ { "id": "bilbo", "title": "Bilbo", "icon": "media/bilbo.svg" } ] },
"views": { "bilbo": [
  { "type": "webview", "id": "bilbo.device",  "name": "Status",  "when": "config.bilbo.panels.status"  },
  { "id": "bilbo.devices", "name": "Devices", "when": "config.bilbo.panels.devices" },
  { "id": "bilbo.panel",   "name": "Bilbo",   "when": "config.bilbo.panels.commands" }
] }
```

`viewsContainers.activitybar` adds the icon on the left edge. `views.<containerId>` lists the panels
inside. A view without `"type"` is a tree view; `"type": "webview"` is the status card
([chapter 12](12-webview-status-card.md)). The `when` on a view hides it unless a setting is on
(`config.<setting.key>` is a built-in context key for settings): that is the "choose which panels"
feature.

### Registering the data (code)

Two APIs:

```ts
vscode.window.registerTreeDataProvider("bilbo.devices", devicesProvider);   // simple
vscode.window.createTreeView("bilbo.panel", {                               // when you need options
  treeDataProvider: panel,
  manageCheckboxStateManually: true,
  dragAndDropController: new StepDragController(store, () => panel.refresh()),
});
```

`createTreeView` returns a `TreeView` object (we need `onDidChangeCheckboxState`, and options like
drag and drop and manual checkboxes).

## The provider

```ts
export class PanelProvider implements vscode.TreeDataProvider<Node> {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;     // VS Code subscribes to this
  refresh() { this.changed.fire(); }                      // "something changed, re-ask"
  getChildren(node?: Node): Node[] { ... }
  getTreeItem(node: Node): vscode.TreeItem { ... }
}
```

> **Concept: EventEmitter.** `new vscode.EventEmitter<T>()` has `.event` (a function others call to
> subscribe) and `.fire(value)`. Expose only `.event`; keep the emitter private. This is the
> standard way to make something observable in the VS Code API.

### The node type: a discriminated union

```ts
export type Node =
  | { kind: "group"; id: Section }
  | { kind: "spacer"; n: number }
  | { kind: "step"; step: Step }
  | { kind: "param"; step: StepId; id: string; pinned: boolean; index?: number; entry?: ArgEntry }
  | { kind: "mark"; name: string }
  | { kind: "preset"; preset: Preset } | { kind: "testrun"; run: TestRun }
  | { kind: "history"; entry: HistoryEntry } | { kind: "custom"; command: CustomCommand }
  | { kind: "run" };
```

`kind` is the *discriminant*: `switch (node.kind)` narrows the type in each branch, and with
`strict` TypeScript tells you if you forgot a case (a missing `case` makes the function's return
type incomplete). Every command handler starts with `if (node?.kind !== "preset") return;` to
narrow.

### Shape of the tree

```
Modifiers          (group)       skip-jenkins, skip-jeff            (steps, checkbox)
spacer
Commands           (group)
   set-device     (step)         device: required, click to set     (param rows)
   clean, build   (step)           release ☐   product -p a          (param rows; ☐ = pinned flag)
   ...
   test           (step)           debug only ☐, pytest args, keyword -k x,  smoke ☐ slow ☐ ...(marks)
   Run                           "bilbo build ... test --"          (the 'run' node: preview + click to run)
spacer
Presets / Test runs / Tools / Custom / History     (each shown only if it has content, except Presets)
```

`visibleSections(customCount, historyCount, testRunCount)` decides which groups appear (a section
with nothing in it is omitted; Presets is always shown so its **+** is reachable). Between groups
there is a `spacer` node: a row with a non-breaking space, because trees have no margin option.

### `getTreeItem`: how a node looks

```ts
const item = new vscode.TreeItem("label", vscode.TreeItemCollapsibleState.Expanded);
item.id = "group.command";                  // STABLE id: VS Code keeps expand/selection state by id
item.description = "checked commands run in this order";     // greyed text right of the label
item.tooltip = "...";                       // string or MarkdownString
item.iconPath = new vscode.ThemeIcon("checklist", new vscode.ThemeColor("charts.blue"));
item.contextValue = "group.command";        // drives which menu items apply (below)
item.command = { command: "bilbo.runPreset", title: "...", arguments: [node] };  // runs on click
item.checkboxState = vscode.TreeItemCheckboxState.Checked;   // shows a checkbox
```

Points that matter:

- **`id` must be unique and stable.** Two items with the same id throws; an id that changes every
  refresh collapses the tree. Param rows include their index and value in the id so edits produce a
  new id (and a re-render) without duplicates.
- **`collapsibleState`**: `None` (leaf), `Collapsed`, `Expanded`. A step is expandable only if it has
  children (`paramRows(step).length > 0 || step.marks`).
- **`command`** is what happens on a *click* of the row. We use it for: Run row, history/preset/test-run
  entries (click to run), param value rows (click to edit). The command receives `arguments` (the
  node).
- **`description`** is cheap rich text. We put the run order number, the typed value, "just now"...

### Menus: how buttons get onto rows (`contextValue`)

This is the trick that makes tree menus work. You can't say "this button is for preset rows" by
class name. Instead each item sets a string `contextValue`, and each menu entry's `when` clause tests
it:

```json
{ "command": "bilbo.deletePreset", "when": "view == bilbo.panel && viewItem == preset.entry", "group": "inline@2" },
{ "command": "bilbo.runStep",      "when": "view == bilbo.panel && viewItem =~ /\\.runnable(\\.tool)?$/", "group": "inline@1" }
```

- `view == bilbo.panel`: only in our tree (not in the Devices tree).
- `viewItem` is the clicked row's `contextValue`. `==` compares; `=~ /regex/` matches (note the JSON
  escaping `\\.`).
- `"group": "inline"` puts a **button on the row** (shown on hover); `inline@1`, `inline@2` order
  them. Without `inline`, the item goes into the **right-click context menu**; items sharing a group
  name (like `1_order`, `1_edit`) are grouped together there.
- When VS Code runs the command from a row button or menu, it passes the row's **node** as the first
  argument. Our handler signature is `(node?: Node)`.

#### The `contextValue` vocabulary of this project

| contextValue | Row | Buttons / menus attached |
| --- | --- | --- |
| `group.<section>` | section heading | `+` (custom, preset), clear (history, test runs), reset order (commands) |
| `step.<id>[.args][.movable][.runnable][.tool]` | a command row | `.args` → **+** (add param); `.movable` → Move Up/Down in context menu; `.runnable` → ▶; `.tool` → "run in new terminal" |
| `param.pinned.flag` / `param.pinned.value` / `param.pinned.raw` | a pinned param | (checkbox, or click) |
| `param.entry` | a switched-on param | trash |
| `mark.custom` / `mark.builtin` | a pytest mark | trash for custom |
| `custom.user` / `custom.builtin` | a custom command | ▶, edit, delete (user only) |
| `history.entry` | a history row | save as custom command (`promoteHistory`) |
| `preset.entry` | a preset | replace, delete; rename in context menu |
| `testrun.entry` / `testrun.pinned` | a remembered test run | pin / unpin, delete |
| `device.linked` / `device.unlinked` | Devices tree | open page button only when linked |

A command's `contextValue` is built by appending pieces conditionally:

```ts
const chained = node.step.chain && node.step.section === "command";
item.contextValue =
  `step.${node.step.id}${chained ? ".args" : ""}${chained && !node.step.last ? ".movable" : ""}` +
  `${node.step.standalone ? ".runnable" : ""}${node.step.section === "tool" && !node.step.transfer ? ".tool" : ""}`;
```

Regexes in `package.json` pick pieces out (`/\.runnable(\.tool)?$/`, `/\.movable/`,
`/^step\.[\w-]+\.args/`). **If you change a `contextValue`, change the regex.**
`test/constants.test.ts` extracts the regexes from `package.json` and tests them against sample
values so a mismatch is caught.

#### Hiding commands from the palette

Commands that need a node (`bilbo.deletePreset`) make no sense in the Command Palette. Hide them:

```json
"commandPalette": [ { "command": "bilbo.deletePreset", "when": "false" }, ... ]
```

### Title-bar buttons

`"view/title"` menu entries with `"when": "view == bilbo.panel"` and `"group": "navigation@1"` put icon
buttons in the view's header (Run, Clear, Set Folder). A `group` not starting with `navigation`
goes in the "…" overflow menu (our *Choose Panels…* is in group `1_panels`).

## Checkboxes

`item.checkboxState` shows a checkbox. By default VS Code *cascades* check state from parents to
children, which is wrong here (ticking `build` must not tick `release`). So:

```ts
createTreeView("bilbo.panel", { treeDataProvider: panel, manageCheckboxStateManually: true, ... })
treeView.onDidChangeCheckboxState(async (e) => {
  for (const [node, state] of e.items) {
    const checked = state === vscode.TreeItemCheckboxState.Checked;
    if (node.kind === "mark") await store.setMarkChecked(node.name, checked);
    if (node.kind === "step") await store.setStepEnabled(node.step.id, checked);
    if (node.kind === "param" && node.pinned) {
      if (checked && node.index === undefined) await store.addParam(node.step, { id: node.id });
      if (!checked && node.index !== undefined) await store.removeParam(node.step, node.index);
    }
  }
  panel.refresh();     // with manual management, YOU re-render to show the new state
}),
```

With `manageCheckboxStateManually`, VS Code does **not** flip the checkbox visually by itself; you
update your store and refresh, and `getTreeItem` reports the new state. State is the single source of
truth (the store), never the UI.

## Drag and drop (reordering commands)

Docs/sample: https://code.visualstudio.com/api/extension-guides/tree-view#drag-and-drop and the
`tree-view-sample` "test view" drag/drop.

```ts
const STEP_MIME = "application/vnd.code.tree.bilbo.step";    // must be lower-case "application/vnd.code.tree.<viewid>"

export class StepDragController implements vscode.TreeDragAndDropController<Node> {
  readonly dragMimeTypes = [STEP_MIME];     // what can be dragged OUT of this tree
  readonly dropMimeTypes = [STEP_MIME];     // what can be dropped IN

  handleDrag(source: readonly Node[], data: vscode.DataTransfer) {
    const [node] = source;
    if (source.length === 1 && node.kind === "step" && node.step.section === "command" && node.step.chain && !node.step.last)
      data.set(STEP_MIME, new vscode.DataTransferItem(node.step.id));      // put the id on the "clipboard"
  }

  async handleDrop(target: Node | undefined, data: vscode.DataTransfer) {
    const id = (await data.get(STEP_MIME)?.asString()) as StepId | undefined;
    if (!id) return;
    const before = target?.kind === "step" && target.step.section === "command" ? target.step.id : undefined;
    if (!before && !(target?.kind === "group" && target.id === "command") && target?.kind !== "run") return;
    await this.store.setOrder(moveStep(this.store.order, id, before));
    this.changed();
  }
}
```

How it works:

1. VS Code calls `handleDrag` when the user starts dragging rows. You decide what's draggable by
   whether you put data in the `DataTransfer` (not putting any cancels the drag).
2. On drop, VS Code calls `handleDrop(target, data)` with the row under the cursor (or `undefined`
   for empty space). You read the data back and update **your state**, then refresh.
3. `moveStep` (pure, chapter 07) computes the new order, so the controller has almost no logic. Rules:
   drop on a command = before it; on the Commands heading or the Run row = to the end (ahead of the
   `last` ones); anywhere else = ignore.

The order is also changeable without a mouse (Move Up / Move Down in the context menu): good for
accessibility and trivially testable.

## The Devices tree (a smaller example)

`DevicesProvider` in `src/devicesView.ts` is the whole pattern in 40 lines: a flat list of device
names, `getTreeItem` sets the icon (green check if current), tooltip, and `contextValue =
"device.linked"` only when the device has a mapped web page, so only linked devices get the "open
page" button. Registered with `registerTreeDataProvider`.

## Rebuild checklist

1. Manifest: a view container with one tree view; confirm an empty panel appears after reload.
2. A provider with `getChildren` returning two hard-coded nodes; add `getTreeItem`.
3. Replace hard-coded data with `STEPS` and a store; add checkboxes with manual management.
4. Add a command, a `contextValue`, and an inline button; confirm it passes the node.
5. Add `item.command` for click-to-act.
6. Add sections, spacers, the hidden-when-empty logic.
7. Add the drag controller last, with `moveStep` already tested.
