# 11 · Terminals: typing commands, shell integration, and the terminal pool

> File: `src/terminal.ts`. Constants: `TERMINAL_NAME`, `TERMINAL_TIMING`,
> `SETTINGS.terminalMode`. Command construction: `rawTerminalCommand` in `core.ts`
> ([chapter 07](07-commands-and-chains.md)). Tests: `test/terminal.test.ts` (fake terminals).
> Sample: [terminal-sample](https://github.com/microsoft/vscode-extension-samples/tree/main/terminal-sample).
> Docs: https://code.visualstudio.com/api/references/vscode-api#window (see `createTerminal`,
> `Terminal`, `TerminalShellIntegration`) and https://code.visualstudio.com/docs/terminal/shell-integration

## Basics of the terminal API

```ts
const t = vscode.window.createTerminal({ name: "bilbo-ext", cwd: "/path/to/bb" });
t.show(true);              // reveal it; `true` = preserve focus (don't steal the keyboard from the editor)
t.sendText("ls -la");      // type this and press Enter (second arg `false` = don't press Enter)
t.dispose();               // close it
vscode.window.terminals;   // all open terminals
t.exitStatus;              // undefined while alive; set after the shell exits
t.creationOptions;         // what you passed to createTerminal (we read .cwd from it)
vscode.env.shell;          // the user's default shell path, e.g. /usr/bin/zsh
```

`sendText` is **just typing**. It does not wait for anything and knows nothing about whether the
shell is ready or already running something. Two problems follow, and `terminal.ts` exists to solve
them:

1. A *new* terminal isn't ready for ~a second: the shell is loading rc files and other extensions
   (the Python extension) type their own `source .../activate`. Our text can be swallowed or
   interleaved. → **wait until it settles**.
2. If the terminal is **already running** something (pytest, `telnet`, a REPL), typed text goes into
   *that program's* input. → **detect busy and use another terminal.**

## Why a real terminal at all

A terminal gives colour (programs see a tty), Ctrl+C, scrollback, and you can type in it. The cost is
that `sendText` is fire-and-forget. **Shell integration** is how VS Code gives that knowledge back.

> **Concept: shell integration.** VS Code starts supported shells (bash, zsh, fish, PowerShell) with a
> small script injected. The script emits invisible escape sequences marking "a command line started /
> ended / exit code". VS Code decodes them and exposes `terminal.shellIntegration` (an object, present
> once active) and the events `onDidChangeTerminalShellIntegration`,
> `onDidStartTerminalShellExecution`, `onDidEndTerminalShellExecution`. These fire for **any**
> command in that terminal, including ones typed by the user. Stable since VS Code 1.93. Docs:
> https://code.visualstudio.com/docs/terminal/shell-integration. It is also available in remote (SSH)
> windows because the script ships with the server. It can be off (a user setting), absent for
> unsupported shells (plain sh, csh), and does not see *inside* nested sessions (ssh/telnet/repl show
> as one long command).

## Part 1: waiting for a new terminal to settle (`waitUntilSettled`)

```ts
function waitUntilSettled(terminal): Promise<void> {
  // resolve when: shell integration is active AND nothing has run for `quiet` ms, or `maxWait` passes.
  // without shell integration: resolve after a fixed `integrationWait`.
}
```

Mechanics (all times in `TERMINAL_TIMING`):

- A local counter `running` counts start/end events for *this terminal*. While > 0 (e.g. the Python
  extension's activate command is running) we are not quiet.
- When integration is present and `running === 0`, arm a `quiet` timer (default 1500 ms); any new
  event restarts it. When it fires, resolve.
- A hard `maxWait` (10 s) resolves anyway so a command that never ends can't block us forever, and
  it resets the terminal's busy count (see below), because we are going to type regardless.
- Without integration there is nothing to observe, so wait `integrationWait` (4 s).
- All listeners are disposables, disposed in `finish()`.

The result is cached per terminal (`WeakMap<Terminal, Promise<void>>`) so only the first command into
a terminal waits.

## Part 2: the terminal pool and busy detection

The design goal: *never type into a busy terminal; reuse a free one; open another only if all are busy;
optionally always open a new one.*

### Names and the pool

```ts
const NAME = new RegExp(`^${escape(TERMINAL_NAME)}(?: \\((\\d+)\\))?$`);
const pool = () => vscode.window.terminals.filter((t) => NAME.test(t.name) && t.exitStatus === undefined);
```

Terminals are named `bilbo-ext`, `bilbo-ext (2)`, `bilbo-ext (3)`... `nextName()` picks the lowest
number not used by an open terminal (so closing `(2)` frees the name). `vscode.window.terminals` is
in creation order, so "oldest first" is free.

### Tracking busy

```ts
interface Busy { running: number; claimed: boolean; grace?: Timeout }
const busyState = new WeakMap<vscode.Terminal, Busy>();
```

A terminal is **busy** when `running > 0` (the shell says a command is running) **or** `claimed`.

```ts
export function trackTerminals(): vscode.Disposable {      // called once from activate(), pushed to subscriptions
  start event → state.running++, claimed = false, clearTimeout(grace)
  end event   → state.running = Math.max(0, running - 1)
}
```

Why also `claimed`? A race: run #1 picks terminal A and types; run #2 starts 50 ms later, before the
shell has reported "command started". A looks idle → run #2 would type into the running command.

- `claim(terminal)` is called **synchronously the moment a terminal is chosen**, before any `await`.
  Two runs started together therefore get different terminals.
- It stays claimed through the settle-wait (which can take seconds) and the typing.
- After typing, `startGrace` keeps the claim until the shell reports "started" (which clears it) or
  `TERMINAL_TIMING.claim` ms (3 s) pass. That timeout is also the **fallback when there is no shell
  integration**: the terminal is assumed free again after 3 s. This is the weak spot: without
  integration a long command in a terminal looks idle after 3 s.
- The grace timer is `unref()`'d so it never keeps a Node process alive (matters in tests).

### Choosing: `acquire(folder, mode)`

```ts
function acquire(folder, mode) {
  for (const t of pool()) if (!sameFolder(t.creationOptions, folder) && !isBusy(t)) t.dispose();  // stale folder
  if (mode === "reuse") {
    const idle = pool().find((t) => sameFolder(t.creationOptions, folder) && !isBusy(t));          // oldest idle
    if (idle) return idle;
  }
  return vscode.window.createTerminal({ name: nextName(), cwd: folder });
}
```

- Terminals aimed at another bilbo folder are closed *if idle*; a busy one is left alone.
- `mode` comes from the `bilbo.terminal.mode` setting (`reuse` | `new`), read by `extension.ts` and
  passed down (so `terminal.ts` can be tested without a `workspace` mock).

### Sending

```ts
async function sendLine(folder, mode, line) {
  const terminal = acquire(folder, mode);
  claim(terminal);                                   // BEFORE any await
  try {
    terminal.show(true);
    if (!ready.has(terminal)) ready.set(terminal, waitUntilSettled(terminal));
    await ready.get(terminal);
    terminal.sendText(line(vscode.env.shell));       // the three-line command (chapter 07)
  } finally {
    startGrace(terminal);
  }
}
```

`runInTerminal(folder, args, mode)` and `runShellInTerminal(folder, line, mode)` are the public
entry points; `getTerminal(folder)` returns the oldest open terminal for "show terminal".

### A separate terminal for one tool

`runToolInNewTerminal` / `runShellInNewTerminal` create a **dedicated** terminal named after the tool
(`telnet`, `git-status`), wait for it to settle, and type there. Used by the tool rows' "run in new
terminal" button, outside the pool.

## Terminal profiles: a terminal that *is* the tool

Typing into a shell isn't the only way to start a program in a terminal. A **terminal profile** is an
entry in the terminal dropdown (the ▾ beside **+**) that VS Code launches from options you give it:
`shellPath`, `shellArgs`, `cwd`, `env`, an icon and a name. Docs:
https://code.visualstudio.com/api/references/contribution-points#contributes.terminal and
`registerTerminalProfileProvider` / `TerminalProfile` in https://code.visualstudio.com/api/references/vscode-api.

Like commands, it has two halves: the **declaration** (static, in `package.json`) and the **provider** (code):

```json
"terminal": { "profiles": [ { "id": "bilbo.profile.telnet", "title": "Bilbo: telnet", "icon": "terminal-linux" } ] }
```
```ts
vscode.window.registerTerminalProfileProvider("bilbo.profile.telnet", {
  async provideTerminalProfile() { /* return new vscode.TerminalProfile({ name, shellPath, shellArgs, cwd, env }) */ },
});
```

The provider runs when the user picks the entry. We read the folder and the ticked modifiers *at that
moment* (returning `undefined` when no folder is set, which opens nothing).

**Two launch modes** (`TerminalProfileDef.mode`, built by the pure `profileLaunch`):

- `direct`: no shell. `shellPath` is the venv's `bilbo`, `shellArgs` are `[...modifiers, "telnet"]`,
  `cwd` replaces `cd`, and `env: { VIRTUAL_ENV, PATH }` replaces `source activate` (that script only sets
  those). The terminal closes when the tool exits. Right for sessions you type into.
- `shell`: `shellPath` is the user's shell and `shellArgs` is `["-c", "<the three lines>; exec <shell>"]`,
  so the output of a command that finishes quickly is still there afterwards.

Also available: a command per profile (`createTerminal(options).show()`), so the same thing is in the
Command Palette. The list lives in `TERMINAL_PROFILES` (`constants.ts`); the static `package.json` entries
are checked against it by a test. Profile terminals aren't part of the pool above: no `sendText`, no
busy tracking, and in `direct` mode no shell integration (there is no shell).

## Remote (SSH) windows

The extension runs on the remote machine, so the terminals are remote terminals and
`vscode.env.shell` is the remote shell. Shell integration works there for bash/zsh/fish/pwsh. If a
laggy connection delays events, raise `quiet` and `claim` in `TERMINAL_TIMING`.

## Testing without VS Code (`test/terminal.test.ts`)

The test replaces the `vscode` module with a fake (`mock.module("vscode", ...)`) providing
`window.terminals`, `createTerminal` (returning an object recording `sendText`), and the event
subscription functions (a list of listeners the test can call). The tests then *act as the shell*:

```ts
await runInTerminal("/work/bb", ["build"]);
startRun(created[0]);            // the shell reports the command started...
endRun(created[0]);              // ...and finished
await runInTerminal("/work/bb", ["test"]);     // reuses terminal #1
```

Cases covered: first run creates `bilbo-ext` with the right cwd and the exact three lines; a finished
terminal is reused without waiting; a running one makes `bilbo-ext (2)`; the oldest idle wins; runs
started together don't share; the claim expires without shell integration; `new` mode; closed
terminals free their names; changing folders; a stuck startup command stops counting as busy; the
fixed-delay fallback; never waits forever. Timings are shrunk by `Object.assign(timing, {...})`.

## Rebuild checklist

1. `createTerminal` + `sendText("echo hi")` from a command. Notice the race on a brand-new terminal.
2. Add `waitUntilSettled` (start with a fixed delay, then shell integration events).
3. Add `rawTerminalCommand` and send the three lines.
4. Add the pool: names, `isBusy` from events, `acquire`, `claim`/`startGrace`.
5. Add the `mode` parameter and the setting.
6. Write the fake-vscode tests in the same order you wrote the features.
