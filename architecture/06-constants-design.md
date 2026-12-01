# 06 · `constants.ts`: configuration as data

> File: `src/constants.ts`. Tests: `test/constants.test.ts`.

**The rule:** if you would ever want to *change* a value (a name, a flag, a URL, a device, a default,
a command, an optional argument), it is declared in `constants.ts`. Every other source file contains
logic that *reads* those values. The goal is that the only file the owner edits day to day is this
one.

This chapter explains how the file is organised and the TypeScript techniques that make "one
declaration, everything derived" safe.

## Anatomy

The file is split into numbered sections (the header comment lists them):

| § | What | Example |
| --- | --- | --- |
| 0 Tool | the tool's name, sub-commands, flags | `TOOL.name = "bilbo"`, `TOOL.commands.setDevice = "set-device"` |
| 1 Layout | folder/file names the tool relies on | `VENV_DIR_NAME = ".venv"`, `STATE_DIR_NAME = ".bilbo"` |
| 2 Terminal | terminal name, timing, status bar button text, **settings defaults** (`SETTINGS`) | `TERMINAL_NAME`, `SETTINGS.terminalMode` |
| 3 Marks | built-in pytest marks | `BUILTIN_MARKS` |
| 4 Devices | the device picker list | `BUILTIN_DEVICES` |
| 5 Params | optional arguments (`PARAMS`) | see [chapter 08](08-params.md) |
| 5a Commands | `STEP_DEFS`, `SECTIONS`, `DEFAULT_STEPS`, `CHAIN_RULES`, `LEGACY_PARAMS` | see [chapter 07](07-commands-and-chains.md) |
| 5b Device files | how `get`/`put` browse the device (`REMOTE`) | [chapter 17](17-device-files-telnet.md) |
| 5c Terminals | tools that get a terminal of their own (`TERMINAL_PROFILES`) | `telnet`, `ssh` |
| 6 Custom | the built-in "clear folder" command, `VARIABLES` | [chapter 18](18-variables-and-links.md) |
| 7 Device links | URL templates, device → site id map | |
| 8 Branch links | Jira ticket regexes, Jira/Bitbucket URL templates | |

`example.com` URLs and the device ids are **placeholders**: replace them with real ones.

### The `TOOL` object: one place that names the tool

```ts
export const TOOL = {
  name: "bilbo",                 // the executable in <folder>/.venv/bin and the word typed in the terminal
  label: "Bilbo",                // capitalised, for messages
  commands: { setDevice: "set-device", getInfo: "get-info", build: "build", test: "test",
              analyse: "analyse", repl: "repl", telnet: "telnet", get: "get", put: "put" },
  flags: { clean: "-c", release: "--release", passthrough: "--", marks: "-m",
           debugOnly: "--debug-only", file: "-f", json: "--json" },
} as const;
```

If the tool is renamed to `frodo` and `set-device` becomes `set-target`, you change these lines. No
other file contains the string `"bilbo"` (as a tool name) or `"set-device"`. A test enforces it
(below). Everything the extension types or runs is assembled from these values.

> **What cannot live here:** `package.json` is read by VS Code before any code runs, so command
> *ids* (`bilbo.setDevice`), titles ("Set Device…"), menu `when` clauses and the settings schema are
> there. Fully renaming the product means editing that file too. The `bilbo.` ids are an internal
> namespace; they do not have to match the tool's name.

## TypeScript techniques you need to understand

### `as const`

```ts
const A = { x: "hi", list: ["a", "b"] } as const;
```

Without `as const`, TypeScript infers `{ x: string; list: string[] }`. With it, the values become
*literal types* and are `readonly`: `{ readonly x: "hi"; readonly list: readonly ["a", "b"] }`. That
is what lets us derive types **from values** below. Docs:
https://www.typescriptlang.org/docs/handbook/2/everyday-types.html#literal-inference

### `satisfies`

```ts
const STEP_DEFS = [ { id: "build", ... }, ... ] as const satisfies readonly StepDef[];
```

`satisfies StepDef[]` checks the data against the shape `StepDef` (typos in field names are
errors, missing required fields are errors) **without widening** the type. You still get the exact
literals (`id: "build"`, not `id: string`). Without `satisfies` you would pick between "checked but
vague" and "precise but unchecked". Docs:
https://www.typescriptlang.org/docs/handbook/release-notes/typescript-4-9.html#the-satisfies-operator

### Deriving a type from data

```ts
export type StepId = (typeof STEP_DEFS)[number]["id"];
//                    └ the type of the array
//                                   └ [number]: "any element"
//                                              └ ["id"]: that element's id property
// => "skip-jenkins" | "skip-jeff" | "set-device" | "clean" | "build" | ... | "git-status"
```

and for the params:

```ts
export type ParamId = keyof typeof PARAMS;   // "release" | "debugOnly" | "product" | ...
```

Now a typo like `store.addParam("bild", ...)` is a compile error, and adding a command adds its id to
the type automatically. `typeof X` means "the type of the value X". Docs:
https://www.typescriptlang.org/docs/handbook/2/typeof-types.html

### Authoring shape vs runtime shape

You *write* a small `StepDef` (what a human wants to type) and the file *computes* a richer `Step`:

```ts
export const STEPS: Step[] = STEP_DEFS.map((d: StepDef) => ({
  ...d,
  id: d.id as StepId,
  label: d.id,
  params: (d.params ?? []).map((p) => {                       // normalise "string | {id, pinned}"
    const id = typeof p === "string" ? p : p.id;
    return { id, pinned: (typeof p === "object" && !!p.pinned) || !!(PARAMS[id] as ParamDef).required };
  }),
  chain: d.section !== "tool",                                // has a checkbox and joins the chain
  standalone: d.section !== "modifier" || !!d.command,        // has a run button
}));
```

Derived fields (`chain`, `standalone`, `label`, normalised `params`) are **never written by hand**, so
they can't disagree with `section`. This pattern (small authoring type → computed runtime type) is
used again for params.

## Section by section: the interesting parts

### `SETTINGS` mirrors `package.json`

```ts
export const SETTINGS = {
  historySize:   { key: "bilbo.history.maxEntries", default: 10, max: 100 },
  terminalMode:  { key: "bilbo.terminal.mode", default: "reuse", options: ["reuse", "new"] },
  remotePicker:  { key: "bilbo.remote.picker", default: false },
  panels:        { status: { key: "bilbo.panels.status", label: "Status", default: true }, ... },
  ...
} as const;
```

VS Code insists on the settings *schema* (type, default, enum) being in `package.json`. We also want
the key and default available in code. Two copies would drift, so a **test** compares them (see
below). When you add a setting you edit both places and the test tells you if they disagree.

### `TERMINAL_TIMING`

All the waits (milliseconds) used by `terminal.ts` live here, and tests shrink them by mutating the
same object (`Object.assign(timing, {...})`) so tests run in milliseconds.

### `SECTIONS`

The headings of the Bilbo tree (Modifiers, Commands, Presets, Test runs, Tools, Custom, History),
each with title, hint, codicon and colour. The *order of this array* is the order on screen.

## How the tests keep the rule true (`test/constants.test.ts`)

1. **No stray literals.** It reads every other `src/*.ts`, strips comments, and fails if a line
   contains `example.com`, `http(s)://`, `"bilbo"` as a string, `".bilbo"`, `"set-device"`,
   `"get-info"`, `"analyse"`, `"repl"`, `"telnet"`, or the capitalised word `Bilbo`. (Strings like
   `"bilbo.runPipeline"` are VS Code command ids and are allowed: the regexp excludes `bilbo.`.)
2. **Settings agree.** For each entry in `SETTINGS`, the matching property in
   `package.json → contributes.configuration.properties` must have the same `default` (and `maximum`,
   `enum`).
3. **Every command's params are declared and well formed.** Flags have a `flag`, values have a
   `prompt`, a `required` param is never a flag, only value params can be `shared`, a command's
   param ids are unique and exist in `PARAMS`, at most one command is `last`.
4. **Menu patterns match tree rows.** The `package.json` menu `when` clauses that use regexes
   (`viewItem =~ /.../`) are extracted and tested against the `contextValue` strings the tree
   produces (chapter 09).

These tests are cheap and catch the exact mistakes people make when adding a command or setting.

## Adding to this file (what to touch)

- *A command:* one line in `STEP_DEFS` (chapter 07). Nothing else.
- *An optional argument:* one entry in `PARAMS` + its id in a command's `params` (chapter 08).
- *A setting:* an entry in `SETTINGS` **and** `contributes.configuration` in `package.json`, then
  read it where used.
- *A device:* add to `BUILTIN_DEVICES` and `DEVICE_IDS`.
- *A variable:* add to `VARIABLES` and supply its value in `extension.ts` `expand()`.

More in [chapter 20](20-recipes.md).
