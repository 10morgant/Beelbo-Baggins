# 20 · Recipes: how to make common changes

Each recipe lists **every place to touch**, in order, and how to check it. They are the shortcuts you
earn after reading the earlier chapters.

---

## Add a command to the chain

**Files:** `src/constants.ts` only.

```ts
// STEP_DEFS, in the position it should run by default:
{ id: "lint", description: "run the linter", icon: "checklist", color: "charts.yellow",
  section: "command", command: ["lint"], params: ["product"] },
```

Check: `bun run typecheck`, reload the dev host: a `lint` row with a checkbox and ▶ appears. `StepId`
now includes `"lint"`.

If it needs special placement or arguments, use the behaviour flags (`last`, `passthrough`, `marks`,
`files`, `modifierFlags`). If the *tool* needs a new sub-command name, add it to `TOOL.commands` and
reference it. If it must warn about ordering, add a rule to `CHAIN_RULES`.
*(Tests that hard-code the command list will tell you; fix them to compute from `commandOrder()`,
chapter 19.)*

## Add an optional argument (param)

**Files:** `src/constants.ts` only.

```ts
// PARAMS:
jobs: { label: "cores", description: "parallel jobs", kind: "value", flag: "-j",
        prompt: "Number of cores", default: "4", pattern: /^\d+$/, patternHint: "A whole number",
        icon: "server-process", color: "charts.green" },
// the command(s):
{ id: "build", ..., params: [{ id: "release", pinned: true }, "product", "jobs"] }
```

Check: press **+** on build → `cores -j <value>` is in the list → prompts with `4` → row `-j 8` appears →
the Run row shows `bilbo build -j 8`.

Variations: `required: true` (+ `askEachRun: true`), `shared: true`, `flag` omitted (positional),
`each: true`, `equals: true`, `kind: "raw"`, `pinned` on the command. Positional params: order in
`params` is order on the command line.

## Add a setting

1. `package.json` → `contributes.configuration.properties`:
   ```json
   "bilbo.foo.enabled": { "type": "boolean", "default": true, "markdownDescription": "What it does." }
   ```
2. `constants.ts` → `SETTINGS`: `foo: { key: "bilbo.foo.enabled", default: true }`.
3. `test/constants.test.ts` → add a line to the "settings agree" test.
4. Read it where used: `vscode.workspace.getConfiguration().get<boolean>(SETTINGS.foo.key, SETTINGS.foo.default)`.
   Validate if it can be anything but a boolean (write a `clampX` pure function + test).
5. If something must re-run on change: a branch in `onDidChangeConfiguration`.

## Add a button to a tree row

1. Command: `package.json` → `contributes.commands` entry (`title`, `category`, `icon: "$(trash)"`).
2. Hide from the palette: `menus.commandPalette` entry with `"when": "false"`.
3. Menu: `menus."view/item/context"` entry:
   `{ "command": "bilbo.doThing", "when": "view == bilbo.panel && viewItem == preset.entry", "group": "inline@3" }`.
4. Code: `vscode.commands.registerCommand("bilbo.doThing", async (node?: Node) => { if (node?.kind !== "preset") return; ...; panel.refresh(); })`
   inside `context.subscriptions.push(...)`.
5. If the row type has no distinguishing `contextValue` yet, add one in `getTreeItem` **and** keep the
   regexes in `package.json` in sync. Reload the window.

## Add a new kind of row / a new section

1. `Section` type and `SECTIONS` entry in `constants.ts` (id, title, hint, icon, colour; array order = screen order).
2. `Node` union member in `views.ts`; `getChildren`/`sectionChildren` (where its children come from); a
   `case` in `getTreeItem` (label, `id`, description, tooltip, icon, `contextValue`, optional click `command`).
3. `visibleSections(...)` in `core.ts` if it should hide when empty (add a count parameter).
4. Store getters/setters + a pure module for the list logic + tests.
5. Buttons as above.
6. `test/core.test.ts` has a test listing the section ids; update it.

## Add a variable

1. `constants.ts` → `VARIABLES`: `ticket2: "something"`.
2. `extension.ts` → `expand()`: add the value to the object passed to `expandVariables`.
3. It appears automatically in prompts/tooltips. Add a test case in `variables.test.ts`.

## Add a link to the status card

1. A URL template in `constants.ts`; a builder in `branchLinks.ts`/`deviceLinks.ts` (+ test).
2. Put it in `CardState.links` (in `refreshDevice`).
3. A command (`bilbo.openX`) + handler calling `openLink(...)`.
4. Webview: an anchor in `renderCard`, add `[id, "openX"]` to the page script and `openX: "bilbo.openX"`
   to the whitelist in `deviceView.ts`.
5. Hover card: a `link(...)` in `statusTooltip.ts` and the command id in `STATUS_COMMANDS`.
6. Update the tests that list links (`statusTooltip.test.ts`, `deviceLinks.test.ts`).

## Add a tool (run-only entry)

- A plain tool that runs `bilbo <something>`: `{ id: "x", section: "tool", command: ["x"], ... }` in
  `STEP_DEFS` (gets ▶ and "run in new terminal").
- A shell line: `verbatim: "git status -sb"` (no tool name, venv active, variables expanded).
- Needs prompts first: `transfer`-style: add the flow in a pure module + `TransferUi`-like interface,
  and a branch in `runStep` (`extension.ts`).

## Add a command that needs a quick pick / input

Use the patterns in [chapter 14](14-inputs-and-pickers.md): validate with a pure function you also unit-test;
treat `undefined` as cancel; `await store.update(...)`; `panel.refresh()`.

## Change what is remembered (preset / history)

- Chain-affecting state → add to `PresetState`, `Store.snapshot`, `Store.applyState`.
- Persisted state format change → keep reading the old format (migrate on read) and sanitise.

## Debugging checklist

| Symptom | Look at |
| --- | --- |
| New view/command/menu doesn't show | **Reload the window** (VS Code reads the manifest at host start); check ids match exactly between `package.json` and `registerCommand` |
| Button missing on a row | `contextValue` vs the `when` regex; `view == ...` id; reload |
| Click does nothing | the command isn't registered (check `context.subscriptions.push`); an exception in the handler (Developer Tools console / "Log (Extension Host)") |
| Tree row duplicated / collapses on refresh | `item.id` not unique or not stable |
| Menu shows for the wrong files | the context key object (`bilbo.testFiles`) and the `in` clause |
| Old code runs after a Python change | `uv sync --reinstall-package bilbo` |
| Command typed into a running program | terminal busy detection ([chapter 11](11-terminals.md)): is shell integration active? |
| Types fine, build fails (or vice versa) | they are separate: `bun run typecheck` and `bun run build` |
| Stale behaviour after install | reload the window; remote? install the vsix **in the remote** |
