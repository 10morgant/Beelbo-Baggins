# 07 · Commands and chains

> Files: `src/constants.ts` (`STEP_DEFS`, `SECTIONS`, `CHAIN_RULES`), `src/core.ts`
> (`buildChain`, `singleCommand`, `commandOrder`, `moveStep`, `shiftStep`, `chainWarnings`,
> quoting, `rawTerminalCommand`), `src/argv.ts` (`splitArgs`). Tests: `test/core.test.ts`.

This is the heart of the extension: turning "what is ticked" into one command line.

## The command model: `STEP_DEFS`

Every row you see in the Commands, Modifiers and Tools sections is one entry in `STEP_DEFS`
(`constants.ts`). A *step* is a row. Its fields:

```ts
interface StepDef {
  id: string;                    // the name shown, and the tool command it runs (unless `command` is set)
  description: string;
  icon: string; color: string;   // codicon name + theme colour id
  section: Section;              // "modifier" | "command" | "tool" (others are not steps)
  command?: readonly string[];   // the words typed, e.g. ["build", "-c"]; default [id]
  flag?: string;                 // modifiers: a flag added to commands that take modifier flags
  verbatim?: string;             // tools: a shell line run exactly as written (no tool name)
  transfer?: "get" | "put";      // tools: asks for two paths, then runs `bilbo get|put src dest`
  params?: readonly ParamRef[];  // commands: the optional arguments it takes   (chapter 08)
  last?: boolean;                // always runs last and can't be moved
  passthrough?: boolean;         // its arguments go after `--`
  marks?: boolean;               // takes the ticked pytest marks as -m "a or b"; shows the mark list
  files?: boolean;               // takes the test files from "Run with ..." and the CodeLens `-k`
  modifierFlags?: boolean;       // gets the `flag` of every ticked modifier
}
```

The three **sections** behave differently:

| Section | Checkbox | In the chain | Run button | Example |
| --- | --- | --- | --- | --- |
| `modifier` | yes | contributes its `command` *first*, and its `flag` to commands with `modifierFlags` | only if it has a `command` | `skip-jenkins` |
| `command` | yes | yes, in the (reorderable) order | yes | `build`, `sync`, `test` |
| `tool` | no | never | yes | `telnet`, `get`, `put`, `git status -sb` |

`chain` (has a checkbox and joins the chain) and `standalone` (has a run button) are *derived* in
`STEPS` ([chapter 06](06-constants-design.md)), not written.

### `test` and its five behaviour flags

```ts
{ id: "test", ..., section: "command", command: [TOOL.commands.test],
  params: [{ id: "debugOnly", pinned: true }, { id: "pytestArgs", pinned: true }, "keyword", "exitFirst"],
  last: true, passthrough: true, marks: true, files: true, modifierFlags: true }
```

Read it as: "`test` goes after everything, its arguments follow a `--`, it takes marks and files,
and it receives modifier flags." **No code anywhere says `if (id === "test")`.** A different command
with the same needs would just set the same flags. This is what "modular" means here; it replaced
hard-coded `build`/`test` special cases.

## From ticks to a command line: `buildChain`

```ts
export function buildChain(enabled: readonly StepId[], ctx: ChainContext = {}, files: readonly string[] = []): string[] {
  const active = [...STEPS.filter((s) => s.chain && s.section !== "command"),   // modifiers first
                  ...commandOrder(ctx.order)]                                    // then commands, in order
                 .filter((s) => enabled.includes(s.id));
  const flags = active.flatMap((s) => (s.flag ? [s.flag] : []));                // all ticked modifier flags
  return active.flatMap((s): string[] => {
    if (s.section === "modifier") return [...(s.command ?? [])];                  // a modifier is just its command
    const { leading, rest } = stepArgs(s, ctx.params?.[s.id]);                    // chapter 08
    const expr = s.marks ? markExpression(ctx.marks ?? []) : undefined;
    return [
      ...(s.command ?? [s.id]),                                                   // the command's words
      ...(s.passthrough ? [TOOL.flags.passthrough] : []),                         // "--"
      ...leading,                                                                 // params marked `leading`
      ...(s.modifierFlags ? flags : []),                                          // modifier flags
      ...rest,                                                                    // other params
      ...(s.files ? (ctx.extraArgs ?? []) : []),                                  // e.g. -k name
      ...(expr ? [TOOL.flags.marks, expr] : []),                                  // -m "smoke or slow"
      ...(s.files ? files : []),                                                  // test files
    ];
  });
}
```

It returns an array of **words** (not a string). Quoting happens later.

`markExpression(["smoke","slow"])` → `"smoke or slow"`: pytest's `-m` expression syntax.

### Worked example

Ticked: `skip-jenkins`, `build`, `sync`, `test`. Marks: `smoke`. Params: `build` has `release`, `test` has
`keyword = dhcp`. Files: `tests/a.py`.

1. `active` = modifiers first → `skip-jenkins`; then commands in order, filtered to ticked →
   `build`, `sync`, `test`.
2. `skip-jenkins` → `["skip-jenkins"]` (a modifier contributes its command).
3. `build` → `["build", "--release"]`.
4. `sync` → `["sync"]`.
5. `test` → `["test", "--", "--skip-jenkins-tests", "-k", "dhcp", "-m", "smoke", "tests/a.py"]`.

Joined: `bilbo skip-jenkins build --release sync test -- --skip-jenkins-tests -k dhcp -m smoke tests/a.py`.

The modifier flag landed after `--` because `test` has `passthrough` and `modifierFlags`, and the
command `skip-jenkins` ran first because modifiers always lead. If `test` is not ticked, the
modifier's *command* still runs and its *flag* is simply never used.

### `singleCommand`: the ▶ on one row

Runs one command alone. A command with `modifierFlags` still picks up the ticked modifiers' flags,
but not their leading commands: it builds a chain with the modifiers and then drops that many
leading words (`chain.slice(modifierCommands(mods).length)`). It returns `undefined` for tools that
are `verbatim` or `transfer` (those have their own path in `extension.ts`).

### Modifiers also run before `set-device`

`modifierCommands(ticked)` returns just the modifiers' commands. `setDevice()` in `extension.ts`
types `[...modifierCommands, "set-device", name]`: ticked `skip-jenkins` runs *before* the device
is set, in the same call, because they are chained.

## Run order and drag and drop (logic)

The order of the `command` rows is user-changeable. The saved order is a list of ids
(`store.order`); `commandOrder(saved)` turns it into steps:

```ts
export function commandOrder(saved: readonly string[] = []): Step[] {
  const all = STEPS.filter((s) => s.chain && s.section === "command");
  const first = [...new Set(saved)].flatMap((id) => all.filter((s) => s.id === id));   // saved ones, unknown dropped
  const ordered = [...first, ...all.filter((s) => !first.includes(s))];                // the rest, STEP_DEFS order
  return [...ordered.filter((s) => !s.last), ...ordered.filter((s) => s.last)];        // `last` ones at the end
}
```

It is **total**: whatever was saved, every command appears exactly once; a command added to
`STEP_DEFS` later shows up automatically; one removed disappears; `last` ones are forced to the end.
`moveStep(saved, id, before?)` puts `id` before another (or at the end, ahead of the `last`
ones). `shiftStep(saved, id, ±1)` moves one place. Both start from `commandOrder`, so they cannot
produce an invalid order. The UI side (the drag controller and the Move Up/Down menu items) is in
[chapter 09](09-tree-views.md).

## Order warnings: `CHAIN_RULES`

```ts
export const CHAIN_RULES = [
  { all: ["clean", "bundle"], missing: "build", message: "bundle runs after clean but nothing is built in between: enable build" },
  { first: "build", second: "bundle", message: "bundle runs before build, so it zips the previous build" },
  { first: "clean", second: "build", message: "clean runs after build and removes what was just built" },
];
```

Two rule shapes: "all of these are ticked but this one isn't" and "`first` should run before
`second`". `chainWarnings(enabled, order)` applies them. The Run row shows the first warning, and
`runChain` refuses to run with a warning (shows "Not running: ...").

## Quoting: turning words into a shell line

```ts
export function shellQuote(arg: string): string {
  return /^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`;
}
export function formatCommand(args) { return [TOOL.name, ...args].map(shellQuote).join(" "); }
```

Safe words pass through. Anything else is wrapped in single quotes; an embedded `'` becomes `'\''`
(close quote, escaped quote, reopen). This is the standard POSIX trick. `smoke or slow` becomes
`'smoke or slow'` so the shell passes it as one argument.

### `splitArgs` (the opposite direction, `argv.ts`)

When a *user* types `-k "two words" -x` into an input box, we need words back. `splitArgs` is a small
state machine (not a regex) that understands `'...'`, `"..."`, and backslash escapes; it throws on an
unterminated quote. `pytestArgsError(text)` wraps it to return a message for input validation.

## The three typed lines: `rawTerminalCommand`

```ts
[`${sourceWord(shell)} ${shellQuote(script)}`, `cd ${shellQuote(folder)}`, commandLine].join(" && \\\n")
```

typed as:

```sh
source '/path/to/bb/.venv/bin/activate' && \
cd /path/to/bb && \
bilbo build --release sync test -- -m smoke
```

Why each piece:

- **`source .../activate`** puts the venv's `bin` first on `PATH`, so `bilbo` (and anything it
  shells out to, like `python -m pytest`) comes from the venv. For fish the script is
  `activate.fish`; for plain `sh`/dash, `source` doesn't exist, use `.`.
- **`cd <folder>`** because bilbo works on its current directory (no `--root`).
- **`&&`** stops at the first failure.
- **The trailing `\` and newlines** make three readable lines that the shell treats as **one
  command**. One logical command means shell integration reports exactly one execution for it
  ([chapter 11](11-terminals.md)), and the terminal history shows what really ran.

`terminalCommand(folder, args, shell)` = `rawTerminalCommand` with `bilbo` + quoted args as the last
line. Custom commands and verbatim tools use `rawTerminalCommand` with their own line.

## Process environment for quiet runs: `venvEnv`

When the extension runs bilbo *without* a terminal (`execTool`, the telnet session) it can't `source`
anything, so `venvEnv(folder)` sets `VIRTUAL_ENV` and prepends `<venv>/bin` to `PATH`, which is what
`activate` does.

## Run flow in `extension.ts`

`runPipeline` → `runChain(folder, files?, extraArgs?, testName?)`:

1. `enabled` = ticked steps (plus the `files` command if files were given even if not ticked).
2. `prepareContext(enabled)` asks required / ask-every-time params and fills in `{variables}`
   ([chapter 08](08-params.md), [18](18-variables-and-links.md)).
3. `buildChain(enabled, ctx, files)`. Empty → "Check at least one command".
4. `chainWarnings(...)`; first warning → refuse.
5. `run(folder, chain)`: record in history, refresh the tree, `runInTerminal(...)`
   ([chapter 11](11-terminals.md)).
6. If files were given, record a test run ([chapter 15](15-history-presets-test-runs.md)).

## Rebuild checklist

- Write `StepDef`/`STEP_DEFS`/`STEPS` and a failing test for `buildChain(["build","test"])`.
- Implement `buildChain` for just `command` + words, then add marks, `--`, modifiers, files one at
  a time, each with a test. (The tests in `test/core.test.ts` are a good spec: they pin the exact
  lines for each combination.)
- Add `commandOrder`, then `moveStep`/`shiftStep`.
- Add quoting, `splitArgs`, then `rawTerminalCommand`; check the typed line by running it in a bash
  subprocess from a different directory with a bare `PATH` (see `test/runner.test.ts`).
