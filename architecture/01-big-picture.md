# 01 · The big picture

## What the product does

You work on a project that has a command line tool, **bilbo**. Day to day you run things like:

```sh
bilbo build -c build        # clean, then build
bilbo build --release sync test -- -m smoke
bilbo set-device sensor-board
```

Typing those, remembering the order, and switching device gets tedious. **Bilbo for VS Code** puts
a UI on top: tick the commands you want, pick a device, press Run. The extension does not
re-implement bilbo. It builds the exact command line you would have typed and types it into a real
terminal for you.

```
 you ──click──▶ side bar (tree view)        status bar        context menus / CodeLens
                    │                            │                      │
                    └──────────── commands (bilbo.runPipeline ...) ◀────┘
                                          │
                       reads state ──▶ Store (globalState: ticks, params, order, marks, history...)
                                          │
                              buildChain()  →  ["build","--release","sync","test","--","-m","smoke"]
                                          │
                              terminal.ts  →  picks an idle terminal and types:
                                              source .venv/bin/activate && \
                                              cd /path/to/bb && \
                                              bilbo build --release sync test -- -m smoke
                                          │
                                  bilbo (Python) runs, writes  .bilbo/device.yaml
                                          │
                       file watcher sees the change ──▶ refreshDevice()
                                          │
              Status card (webview) + status bar + hover card + Devices tree update
```

## The three actors

1. **bilbo**, the CLI ([chapter 02](02-the-bilbo-cli.md)). It owns the truth about the device. When
   you run `bilbo set-device X` it writes `.bilbo/device.yaml` (`device:` and `firmware:`). The
   extension never edits that file; it only *reads* it.
2. **The extension** (everything else). It stores UI choices, builds command lines, runs them in a
   terminal, and shows what bilbo says.
3. **The device**. A real device will be reached over telnet. Today it is a docker container
   (`bilbo-target`) that bilbo opens with `docker exec`. The extension talks to it **only** through
   `bilbo telnet`, `bilbo get` and `bilbo put` ([chapter 17](17-device-files-telnet.md)).

## Design rules (and why)

These rules explain most "why is it like this?" questions. Each is enforced by tests or by habit.

### 1. The target environment is offline

No runtime npm dependencies, no network calls from the extension. Everything works from a local
Python venv and the files in the repo. The only "network" thing is opening a link in your browser
when you click it. **Why:** the user works on machines without internet. It also keeps the bundle
tiny (one `dist/extension.js`) and removes supply-chain worries.

### 2. Run commands in a real terminal, not a hidden process

We could spawn `bilbo` ourselves and show output in an *Output channel*. We don't, because pytest
only prints colour when it sees a tty, you can Ctrl+C a run, you can type into the terminal, and the
history of what ran stays visible. The cost: we cannot easily know when a command ends. VS Code's
*shell integration* feature fixes that ([chapter 11](11-terminals.md)). (We **do** spawn bilbo
quietly in two places where we need its output as data: reading device info with
`get-info --json`, and the `telnet` browser. See `runner.ts`.)

### 3. One chained invocation

bilbo is a [click](https://click.palletsprojects.com/) *chain* group, so
`bilbo build sync test` runs three commands in one process, left to right, stopping at the first
failure. The extension builds exactly one such line from everything ticked
([chapter 07](07-commands-and-chains.md)).

### 4. Everything editable is data in `constants.ts`

If you want to rename the tool, change a flag, add a command, add an optional argument, change a URL
or a default, you edit **one file**. Other files hold logic only. A test fails if a URL or a tool
name sneaks into another file ([chapter 06](06-constants-design.md)). The few things VS Code
insists on reading from `package.json` (command ids, menus, settings schema) are listed in
[chapter 03](03-vscode-concepts.md).

### 5. Pure logic is separated from `vscode`

A "pure" module imports nothing from `vscode`. It takes plain values in and returns plain values
out. That makes it unit-testable with `bun test` in milliseconds, without launching VS Code. The
rule: *put the thinking in pure modules; keep the `vscode`-importing files thin*. The pure modules
are `core`, `params`, `argv`, `presets`, `history`, `custom`, `testHistory`, `variables`, `remote`,
`transferFlow`, `statusTooltip`, `deviceCard`, `deviceLinks`, `branchLinks`, `toolAdapter`
and `constants`. The `vscode` ones are `extension`, `views`, `devicesView`, `deviceView`,
`store`, `terminal`, `transfer`, `testLens` ([chapter 19](19-testing.md)).

### 6. Derive, don't repeat

The list of command ids is a TypeScript *type* computed from the command definitions
(`StepId`). The checkbox, run button and chain membership of a command are computed from its
`section`. Add one line, and the rest follows. Repetition is where bugs live.

### 7. Persist small, validated state

User choices live in VS Code's `globalState` (a key-value store). Every value read back is
*sanitised* (unknown commands, params and marks are dropped), so renaming something in
`constants.ts` never crashes a user with old saved data. Old formats are migrated on read
([chapter 10](10-state-settings-watchers.md)).

### 8. Linux shells only

bash, zsh, fish (and `.` instead of `source` for plain `sh`). No PowerShell/cmd code. Fewer branches,
fewer bugs.

## Layers (who may import whom)

```
constants.ts                      data only (imports nothing but types)
   ▲
argv.ts  params.ts  core.ts  variables.ts  history.ts  custom.ts  presets.ts  testHistory.ts
remote.ts  transferFlow.ts  statusTooltip.ts  deviceCard.ts  deviceLinks.ts  branchLinks.ts
toolAdapter.ts  runner.ts          PURE logic (no `vscode`)
   ▲
store.ts  terminal.ts  views.ts  devicesView.ts  deviceView.ts  transfer.ts  testLens.ts
                                   thin adapters that DO import `vscode`
   ▲
extension.ts                       activate(): creates everything and registers every command
```

An arrow means "is imported by". Nothing in a lower layer imports from a higher one. (Two small
cycles-in-spirit exist and are handled: `core` ↔ `params` is broken by `argv.ts`, which holds
`splitArgs`; `store` imports types from `presets` which import `core`/`params` but never `store`.)

## What "state" exists, and where

| State | Lives in | Written by | Read by |
| --- | --- | --- | --- |
| Which device/firmware bilbo has | `<folder>/.bilbo/device.yaml` | the bilbo CLI | `toolAdapter.readDeviceInfo`, file watcher |
| Git branch / Jira ticket | git (`HEAD` file) | git | `runner.currentBranch`, watcher |
| Chosen bilbo folder, ticks, order, marks, params, saved values, custom commands, history, presets, test runs, custom devices/marks | VS Code `globalState` | `Store` | `Store`, views |
| History size, CodeLens on/off, terminal mode, picker mode, panel visibility | VS Code **settings** (`settings.json`) | the user / Settings UI | `workspace.getConfiguration()` |
| Which test files exist (for menus) | VS Code **context keys** | `refreshTestFiles()` | `when` clauses in `package.json` |

## Files covered

`src/extension.ts` (activate), `src/constants.ts`, `package.json`, and the layer list above.
