# 08 · Params: optional, required, positional and shared arguments

> Files: `src/constants.ts` (`PARAMS`, `ParamDef`, `LEGACY_PARAMS`), `src/params.ts`,
> `src/store.ts` (params section), `src/views.ts` (`paramRows`, the `param` node),
> `src/extension.ts` (`addParam`, `editParam`, `removeParam`, `prepareContext`, `askValue`,
> `askInput`). Tests: `test/params.test.ts`.

Most commands have options you rarely use. Showing them all would clutter the tree, so the design is:

> **Declare each optional argument once. Hide it by default. Let the user add it from a list. Show it
> as a row under the command, and include it in the chain. Remember its value.**

A **param** is one such argument. A **flag** is a switch (`--release`). A **value** is a flag plus a
value (`-j 8`) or a bare **positional** value (`bilbo cmd <value>`). **raw** is free text.

## Declaring params (the authoring side)

```ts
// constants.ts
export const PARAMS = {
  release:  { label: "release", description: "...", kind: "flag", flag: TOOL.flags.release, icon: "rocket", color: "charts.orange" },
  product:  { label: "product", kind: "value", flag: "-p", each: true, shared: true,
              prompt: "Products, separated by spaces", pattern: /^[\w.-]+(\s+[\w.-]+)*$/, patternHint: "...", icon: "package", color: "..." , description: "..." },
  keyword:  { label: "keyword", kind: "value", flag: "-k", prompt: "Test name expression", ... },
  firmware: { label: "firmware", kind: "value", flag: "--firmware", pattern: /^\S+$/, ... },
  deviceName: { label: "device", kind: "value", required: true, askEachRun: true,        // no `flag`: positional
                pattern: /^[A-Za-z0-9][\w.-]*$/, prompt: "Device name", ... },
  pytestArgs: { label: "pytest args", kind: "raw", prompt: "Extra pytest arguments", ... },
} as const satisfies Record<string, ParamDef>;
```

and in the commands:

```ts
{ id: "build", ..., params: [{ id: "release", pinned: true }, "product", "buildArgs"] },
{ id: "set-device", ..., params: ["firmware", "deviceName"] },   // options before the positional!
```

### `ParamDef` fields

| Field | Applies to | Meaning |
| --- | --- | --- |
| `label`, `description`, `icon`, `color` | all | name in the list/row, tooltip text, row icon |
| `kind` | all | `flag`, `value`, or `raw` |
| `flag` | flag, value | `--release`, `-p`... **Leave it out on a `value` to make a positional argument** |
| `equals` | value (with flag) | write `-j=8` as one word instead of `-j 8` |
| `each` | value | a space-separated value passes the flag once per word: `-p a b` → `-p a -p b` (or, positional, one word each) |
| `prompt`, `placeholder`, `default` | value, raw | the input box question, grey hint text, suggested first value |
| `pattern`, `patternHint` | value | regex the value must match, and the message if not |
| `required` | value, raw | always shown, asked for before running if empty |
| `askEachRun` | value, raw | asked again on every run (the saved value is suggested) |
| `shared` | value | **one** value for every command that has this param |
| `leading` | any | placed before the modifier flags (e.g. `--debug-only` first) |

A *pinned* param (`{ id, pinned: true }` in the command, **or** any `required` one) is always shown as
a row. Others appear only after the user adds them.

## The saved side: entries

What the user has switched on is stored as:

```ts
interface ArgEntry { id: string; value?: string }          // id is a PARAMS key, or "custom"
type ParamState = Partial<Record<string, ArgEntry[]>>;     // command id -> its switched-on params

// e.g. { build: [{ id: "release" }, { id: "product", value: "a b" }],
//        test:  [{ id: "keyword", value: "dhcp" }, { id: "custom", value: "-v" }] }
```

- A **flag** entry has no value; its presence *is* "on".
- A **custom** argument (`id: "custom"`) is free text typed by hand ("Custom argument…" in the + list).
  It is the escape hatch for "anything else", so the system never blocks a one-off flag.
- There is at most one entry per declared param per command; custom ones can repeat.

## From entries to words: `entryArgs`

```ts
export function entryArgs(entry: ArgEntry, def = paramDef(entry.id)): string[] {
  if (!def) return [];                                          // param no longer declared: ignore
  const value = entry.value?.trim() ?? "";
  if (def.kind === "flag") return def.flag ? [def.flag] : [];
  if (!value) return [];
  if (def.kind === "raw") return words(value);                  // shell-style split
  const flag = def.flag;
  const one = (v: string) => (!flag ? [v] : def.equals ? [`${flag}=${v}`] : [flag, v]);   // positional if no flag
  return def.each ? value.split(/\s+/).flatMap(one) : one(value);
}
```

The `def` argument has a default but can be overridden, which is how the tests exercise a
"positional" and a "required" param without changing the shipped `PARAMS`.

### Order on the command line

`orderedEntries(step, entries)` returns the *valid* entries sorted by **declaration order in the
command's `params`**, then custom arguments in the order added, and silently drops entries whose param
is no longer declared for that command (so editing `constants.ts` can't leave a ghost). Each result
carries its `index` in the stored list so edits know what to change.

`stepArgs(step, entries)` splits that into `{ leading, rest }` (params with `leading: true` first).
`buildChain` places them (chapter 07). Declaration order is how you control things like
"`--firmware X` must come before the positional device name": list `firmware` before `deviceName`.

## Changing params (pure functions, all return a new state)

```ts
addEntry(state, step, entry)      // replaces an existing entry of the same param; custom ones accumulate
setValue(state, step, index, v)   // changes a value
removeEntry(state, step, index)
```

**Shared** params: after any of those, `shareValue` copies the new value onto every other command's
entry for the same param. So `-p` set on `build` becomes the value on `sync` and `bundle` too *if
they have it switched on*. (Presence is per command: you choose which commands get `-p`; the *value*
is common.)

`mapValues(state, fn)` rewrites every value (used to fill in variables) and returns `undefined` if
`fn` fails on any.

## Persisting, and remembering values

```ts
// store.ts
get params(): ParamState { saved → sanitizeParams(saved) ; else migrateLegacy(old keys) }
async setParams(params) {
  const clean = sanitizeParams(params);
  const remembered = { ...this.savedValues };
  for (const [step, list] of Object.entries(clean))
    for (const e of list ?? []) if (e.value) remembered[savedKey(step, e.id)] = e.value;
  await this.state.update(KEYS.paramValues, remembered);
  await this.state.update(KEYS.params, clean);
}
addParam / setParamValue / removeParam → setParams(addEntry / setValue / removeEntry (this.params, ...))
savedValue(step, id)      // what to suggest next time
```

`savedKey(step, id)` is `"${step}.${id}"` for per-command params and just `id` for shared ones.
Removing a param does **not** forget its value: the next add suggests it (that's "saved for future
use"). Input suggestions come from `askValue`: `current ?? savedValue ?? def.default`.

### Sanitising

`sanitizeParams` is the gatekeeper for anything read from storage or a preset: it drops unknown
commands and params, gives flags no value, and drops value params without one. Because *every read*
goes through it, an old preset that mentions a param you deleted still loads.

### Migrating the old settings

Earlier versions had separate settings (`release`, `debugOnly`, `buildArgs`, `pytestArgs` and a list
of "extra args"). `LEGACY_PARAMS` (in `constants.ts`) maps each to `{ step, param }`, and
`migrateLegacy(old)` turns them into entries (extra args become `custom` entries). `store.params`
reads the new key if it exists, otherwise computes the migration from the old keys **without writing**;
the first user change writes the new key, after which the old keys are ignored. Presets saved in the
old shape are converted the same way in `sanitizeState` ([chapter 15](15-history-presets-test-runs.md)).

## The UI flows (all in `extension.ts`)

### The **+** (add)

`addable(step, entries)` lists the command's declared params that are not pinned and not already on.
`addParam(node)`:

1. Build a quick pick: each choice `$(icon) label`, description = the flag (or `-j <value>`), detail =
   the param's description; a separator; then **Custom argument…**. If nothing is addable, skip
   straight to the custom prompt.
2. A flag → `store.addParam(step, { id })`. A value/raw → `askValue(...)` → `store.addParam(step,
   { id, value })`. Custom → raw prompt with no suggestion.
3. `panel.refresh()`.

### Click a row (edit)

`editParam(node)`: ask with the current value; a non-empty answer updates (or, for a pinned param
that was off, switches it on); an **empty** answer on a pinned, non-required param switches it off.
Required params can't be emptied.

### Tick a pinned flag

The tree's checkbox handler adds/removes the entry (`onDidChangeCheckboxState`, chapter 09).

### Required and ask-every-time: `prepareContext`

Before building the chain, for every ticked command and every declared value/raw param:

```ts
const must = (def.required && !found?.entry.value?.trim()) || (def.askEachRun && found);
if (!must) continue;
const value = await askValue(id, p.id, def, found?.entry.value);   // pre-filled with the saved value
if (value === undefined) return undefined;                          // cancelled: don't run
found ? store.setParamValue(...) : store.addParam(...)
```

So a required param with no value is asked for before the run; `askEachRun` asks every time. Cancel
(Esc) aborts the whole run. Afterwards `{variables}` in all values are expanded (chapter 18) and raw
values re-checked for quoting problems.

## Worked example: `set-device` (a real, shipped example)

```ts
firmware:   { kind: "value", flag: "--firmware", ... }                       // optional, only in the + list
deviceName: { kind: "value", required: true, askEachRun: true, pattern: ... } // positional, required, every run
{ id: "set-device", command: [TOOL.commands.setDevice], params: ["firmware", "deviceName"] }
```

Tick `set-device`: a row **device — required, click to set** appears. Press Run: you're asked "Device
name" (suggesting the last one). Type `sensor-board`: the chain is `bilbo set-device sensor-board build ...`.
Add `firmware` with the +, enter `9.9`: `bilbo set-device --firmware 9.9 sensor-board ...`, whichever
order you added them in, because the flag is declared first. The real CLI accepts this exact line
(`test/runner.test.ts` runs it).

## Rebuild checklist

1. `ParamDef`/`PARAMS`/`ParamRef` types and two params; add `params` to `StepDef`.
2. `params.ts`: `paramDef`, `entryArgs`, `orderedEntries`, `stepArgs`; test each, including
   positional (pass a `def` argument) and ordering.
3. Hook `stepArgs` into `buildChain`.
4. `addEntry/setValue/removeEntry/shareValue/sanitizeParams`.
5. `store.params` + `setParams` + saved values.
6. Tree rows for params (chapter 09), then the +, click and checkbox handlers.
7. `prepareContext` for required / ask-every-time.
8. Migration last, with a test that seeds the old keys in a fake memento.
