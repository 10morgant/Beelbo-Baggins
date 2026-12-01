# 17 · Browsing the device: `bilbo telnet`, `get` and `put`

> Files: `src/remote.ts` (session driver + parsing), `src/runner.ts` (`spawnTool`),
> `src/transferFlow.ts` + `src/transfer.ts` (the dialogue), `src/constants.ts` (`REMOTE`),
> `bb/src/bilbo/remote.py` ([chapter 02](02-the-bilbo-cli.md)). Tests: `test/remote.test.ts`,
> `test/transfer.test.ts`.

## The requirement

Three tools in the Tools section:

- **telnet**: open `bilbo telnet` in a terminal (a plain tool).
- **get**: pick a file on the device, then a local destination, then run `bilbo get <source> <dest>`.
- **put**: the reverse.

**The constraint that shapes everything:** the extension may look at the device's file system **only**
through `bilbo telnet`. No ssh, no other route, and **you cannot pass a command on the command line**
(`bilbo telnet ls` is not allowed). You must start a session, **wait for the message of the day and a
prompt, then type commands and parse the output**, like a person. The `bilbo.remote.picker` setting
chooses between browsing (connects) and simply typing both paths (never connects; the default).

## Layers

```
transferFlow.ts   WHAT to ask, in what order        (pure; talks to a TransferUi + a Browser)
remote.ts         RemoteSession: drive a shell      (pure; talks to a Transport)
runner.ts         spawnTool: a Transport over bilbo (child_process)
bilbo telnet      a shell on the device (pty)       (Python)
```

Each layer has an interface (`TransferUi`, `Browser`, `Transport`), so each is tested with a fake.

## `Transport`: the smallest thing a session needs

```ts
export interface Transport {
  write(data: string): void;
  onData(callback: (chunk: string) => void): void;
  onClose(callback: (error?: Error) => void): void;     // once; with an Error if it failed to start
  close(): void;                                         // force end
}
```

`spawnTool(folder, args)` in `runner.ts` implements it with
`spawn(toolExecutable(folder), args, { cwd: folder, env: venvEnv(folder), stdio: ["pipe","pipe","pipe"] })`:
stdout and stderr both feed `onData` (a terminal merges them anyway), `child.on("close")` →
`onClose()`, `child.on("error", e)` → `onClose(e)`, `write` → `child.stdin.write`. It listens for
`stdin` errors so writing after exit doesn't crash. Note it's pipes, not a terminal: Python's `pty`
(chapter 02) is what makes the *far end* behave like a terminal.

## `RemoteSession`

### 1. Wait for the prompt (skipping the MOTD)

After spawning we don't know when the shell is ready. A MOTD may print many lines first, and a prompt
looks different on every device. Rule: **output has been quiet for `REMOTE.timing.quiet` ms, and the
last line looks like a prompt** (`REMOTE.prompt`, `/[$#>%]\s?$/`).

```ts
const check = () => { const last = cleanOutput(raw).split("\n").pop() ?? ""; if (last.trim() && REMOTE.prompt.test(last)) finish(); };
const rearm = () => { if (closed) return finish(gone()); clearTimeout(quiet); quiet = setTimeout(check, timing.quiet); };
// every chunk of data re-arms the quiet timer; an overall `timing.prompt` (20 s) timeout fails
```

A greeting that ends in `login:` never matches, so the open **rejects** ("timed out waiting for the
shell prompt") and the UI falls back to typing the path.

### 2. Run a command and get exactly its output

Over a terminal-like channel, what you read back is: the **echo** of what you typed, the command's
**output**, and the next **prompt**. You can't tell them apart reliably, so each command is wrapped
between two **marker lines** printed by the shell itself:

```
printf '__BILBO_%s_%s__\n' BEGIN 3; <command>; printf '__BILBO_%s_%s_%s__\n' END 3 $?
```

The shell outputs `__BILBO_BEGIN_3__`, then the command's output, then `__BILBO_END_3_<exitcode>__`.

The clever part: the **echo of the line we typed contains the text `__BILBO_%s_%s__`, never the
assembled `__BILBO_BEGIN_3__`**, because the markers are only built when `printf` runs. So a regex for
`__BILBO_BEGIN_3__` / `__BILBO_END_3_(\d+)__` cannot match the echo.

```ts
const output = clean.slice(start + begin.length, endMatch.index).replace(/^\n/, "").replace(/\n$/, "");
return { output, code: Number(endMatch[1]) };
```

- The id (`3`) increments per command so a late END from a previous command can't be mistaken.
- `$?` is evaluated by the shell *after* `<command>`, so you get the real exit status.
- `waitFor(test, ms, what)` resolves when `test()` returns a value, rejects on timeout
  (`timing.command`, 15 s) or if the connection closes first.
- After each command the buffer is cleared (`raw = ""`); what's left is the new prompt.
- The marker prefix `REMOTE.marker` and every device-specific command are in `constants.ts`.

### 3. Cleaning terminal output (`cleanOutput`)

Even with `TERM=dumb` output may contain escape sequences and control characters (we saw a stray
NUL). `cleanOutput` strips OSC sequences (`ESC ] ... BEL`), CSI sequences (`ESC [ ... letter`), other
`ESC x`, converts `\r\n` → `\n`, removes lone `\r` and other control characters. Always clean before
matching.

### 4. Commands used and parsing

```ts
REMOTE = {
  pwd: "pwd",
  list: "ls -1Ap -L -- {dir} 2>/dev/null || [ $? -eq 1 ]",
  exit: "exit", prompt: /[$#>%]\s?$/, marker: "__BILBO",
  timing: { quiet: 400, prompt: 20000, command: 15000, close: 2000 },
}
```

- `pwd` finds the starting folder (`session.pwd()`).
- `list`: `ls -1Ap -L`: one name per line (`-1`), include dotfiles except `.`/`..` (`-A`), append `/` to
  directories (`-p`), follow symlinks so a link to a directory shows as a directory (`-L`). `2>/dev/null`
  hides errors about dead links, and `|| [ $? -eq 1 ]` turns `ls`'s "minor problem" exit code 1 into
  success while still failing on 2 (a missing directory). The directory is substituted as `{dir}`
  after `shellQuote`, so spaces and quotes in paths are safe.
- `parseListing(output)`: lines ending in `/` are folders (slash removed), others files; sorted folders
  first then by name case-insensitively. (A dead link shows as a plain file; a filename with a newline
  would break the format. Accepted.)
- `close()` types `exit`, waits briefly for the process to end, then `transport.close()` (kills it)
  so nothing leaks.

If the real device has a different shell (busybox), change `REMOTE` and nothing else.

## `pickerRows`: what the browser lists

```ts
pickerRows(dir, entries, folders: boolean): PickerRow[]
// [ here("Select/Use this folder"), up("..") unless dir is "/", type("Type a path…"), ...folders and (unless folders-only) files ]
```

Pure and tested. `folders = true` (put's destination) drops files and makes the current folder the
choice; `false` (get's source) lets you pick a file or the current folder.

## The dialogue (`transferFlow.ts`)

`planTransfer(kind, folder, usePicker, ui, deps)` returns the tool arguments or `undefined` (cancel).

- **get:** source (browse the device **or** type an absolute path) → destination (a **save dialog**
  suggesting `<folder>/<basename>` **or** a typed local path, with `~` expanded) → `["get", source, dest]`.
- **put:** local source (an **open-file dialog**, default folder = the open file's folder, **or**
  typed) → destination (browse for a **folder**; the file keeps its name **or** a typed device path)
  → `["put", source, dest]`.
- `browse(...)` loops: list the folder → quick pick → `up`/`dir` change folder; `here`/`file`
  return; `type` asks for a typed path. If listing fails it shows the error and steps up (or asks for
  a typed path at `/`).
- `chooseRemote(...)` wraps it: **connect failure** → warn "Could not browse the device (...). Type the
  path instead." and ask for a typed path; **lost connection mid-browse** → same; the session is
  **always closed in `finally`**, *before* the copy runs.

Then `extension.ts` calls `run(folder, args)`, so the actual copy is `bilbo get src dest` typed into a
terminal: visible, in History, and (for the real tool) using whatever transfer mechanism bilbo has.

## Rebuild checklist

1. Make `bilbo telnet` work from a terminal, then with piped stdin (chapter 02).
2. Write `cleanOutput` and `parseListing` with tests.
3. Write `RemoteSession` against a **scripted fake Transport** first (tests: waits out a MOTD; never
   a prompt → rejects; command times out; connection drop rejects; spawn failure reported).
4. Write `spawnTool`; run the same session against the real bilbo with `BILBO_TARGET=local`
   (`test/remote.test.ts` does).
5. Write `pickerRows`, then `transferFlow` with a fake `TransferUi`, then the thin `transfer.ts`.
6. Add the setting and the tool rows (`transfer: "get" | "put"` in `STEP_DEFS`, no `.tool` contextValue
   so no new-terminal button).
