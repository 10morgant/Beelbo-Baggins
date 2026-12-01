// Looking around on the device, for the get/put pickers. Pure (no `vscode`), so `bun test` covers it.
//
// The only way in is `<tool> telnet`: it is started, we wait for the shell prompt (after any
// message of the day), then type commands and read what they print. Commands can't be passed to
// `telnet` on its command line. Each command is wrapped between two marker lines so its output can
// be told apart from the echo of what we typed and from the prompt.
import * as os from "node:os";
import * as path from "node:path";
import { REMOTE } from "./constants";
import { shellQuote } from "./core";

/** A running `telnet` session as seen by RemoteSession (see runner.ts `spawnTool`). */
export interface Transport {
  write(data: string): void;
  onData(callback: (chunk: string) => void): void;
  /** Called once when the session ends, with why if it failed to start. */
  onClose(callback: (error?: Error) => void): void;
  /** Ends the session by force. */
  close(): void;
}

export interface RemoteTiming {
  quiet: number;
  prompt: number;
  command: number;
  close: number;
}

export interface RemoteEntry {
  name: string;
  dir: boolean;
}

/** Terminal output as plain text: escape sequences, carriage returns and other control characters removed. */
export function cleanOutput(raw: string): string {
  return raw
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b./g, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "")
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");
}

export class RemoteSession {
  private raw = "";
  private closed = false;
  private closeError?: Error;
  private counter = 0;
  private readonly listeners = new Set<() => void>();

  private constructor(
    private readonly transport: Transport,
    private readonly timing: RemoteTiming,
  ) {
    transport.onData((chunk) => {
      this.raw += chunk;
      this.notify();
    });
    transport.onClose((error) => {
      this.closed = true;
      this.closeError = error;
      this.notify();
    });
  }

  /** Starts the session's bookkeeping and waits for the shell prompt. Rejects if it never comes. */
  static async open(transport: Transport, timing: RemoteTiming = REMOTE.timing): Promise<RemoteSession> {
    const session = new RemoteSession(transport, timing);
    try {
      await session.waitForPrompt();
    } catch (e) {
      transport.close();
      throw e;
    }
    return session;
  }

  private notify() {
    for (const l of [...this.listeners]) l();
  }

  private gone(): Error {
    return this.closeError ?? new Error("the connection closed");
  }

  /** Quiet for `timing.quiet` ms with a prompt-looking last line: the MOTD is over and the shell is waiting. */
  private waitForPrompt(): Promise<void> {
    return new Promise((resolve, reject) => {
      let quiet: ReturnType<typeof setTimeout> | undefined;
      const finish = (error?: Error) => {
        clearTimeout(quiet);
        clearTimeout(overall);
        this.listeners.delete(rearm);
        error ? reject(error) : resolve();
      };
      const check = () => {
        const last = cleanOutput(this.raw).split("\n").pop() ?? "";
        if (last.trim() && REMOTE.prompt.test(last)) finish();
      };
      const rearm = () => {
        if (this.closed) return finish(this.gone());
        clearTimeout(quiet);
        quiet = setTimeout(check, this.timing.quiet);
      };
      const overall = setTimeout(() => finish(new Error("timed out waiting for the shell prompt")), this.timing.prompt);
      this.listeners.add(rearm);
      rearm();
    });
  }

  private waitFor<T>(test: () => T | undefined, ms: number, what: string): Promise<T> {
    return new Promise((resolve, reject) => {
      const settle = (fn: () => void) => {
        clearTimeout(timer);
        this.listeners.delete(attempt);
        fn();
      };
      const attempt = () => {
        const value = test();
        if (value !== undefined) settle(() => resolve(value));
        else if (this.closed) settle(() => reject(this.gone()));
      };
      const timer = setTimeout(() => settle(() => reject(new Error(`timed out waiting for ${what}`))), ms);
      this.listeners.add(attempt);
      attempt();
    });
  }

  /** Types one command and returns what it printed and its exit code. */
  async run(command: string): Promise<{ output: string; code: number }> {
    const id = ++this.counter;
    const fmt = `${REMOTE.marker}_%s_%s`;
    const begin = `${REMOTE.marker}_BEGIN_${id}__`;
    const end = new RegExp(`${REMOTE.marker}_END_${id}_(\\d+)__`);
    this.transport.write(`printf '${fmt}__\\n' BEGIN ${id}; ${command}; printf '${fmt}_%s__\\n' END ${id} $?\n`);
    const text = await this.waitFor(
      () => {
        const clean = cleanOutput(this.raw);
        const m = end.exec(clean);
        const start = clean.indexOf(begin);
        return m && start >= 0 && start < m.index ? { clean, m, start } : undefined;
      },
      this.timing.command,
      `\`${command}\``,
    );
    const output = text.clean.slice(text.start + begin.length, text.m.index).replace(/^\n/, "").replace(/\n$/, "");
    this.raw = ""; // what is left is the prompt; anything new belongs to the next command
    return { output, code: Number(text.m[1]) };
  }

  /** Where the shell starts (normally the home folder). */
  async pwd(): Promise<string> {
    const { output, code } = await this.run(REMOTE.pwd);
    if (code || !output.trim()) throw new Error("could not find out the current folder on the device");
    return output.trim().split("\n").pop()!;
  }

  async list(dir: string): Promise<RemoteEntry[]> {
    const { output, code } = await this.run(REMOTE.list.replace("{dir}", shellQuote(dir)));
    if (code) throw new Error(`could not read ${dir} on the device`);
    return parseListing(output);
  }

  /** Types the exit command and waits briefly for the session to end, then makes sure it has. */
  async close(): Promise<void> {
    if (!this.closed) {
      this.transport.write(`${REMOTE.exit}\n`);
      await this.waitFor(() => (this.closed ? true : undefined), this.timing.close, "the session to close").catch(() => undefined);
    }
    this.transport.close();
  }
}

/** `ls -1Ap` output to entries: folders (trailing `/`) first, then files, each sorted by name. */
export function parseListing(output: string): RemoteEntry[] {
  const entries = output
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l) => l && l !== "./" && l !== "../")
    .map((l): RemoteEntry => (l.endsWith("/") ? { name: l.slice(0, -1), dir: true } : { name: l, dir: false }));
  return entries.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

/** Path join for the device, which is always POSIX. */
export function joinRemote(dir: string, name: string): string {
  return path.posix.join(dir, name);
}

export function parentRemote(dir: string): string {
  return path.posix.dirname(dir);
}

// ----- the picker's rows ------------------------------------------------------

export type PickerRow =
  | { kind: "up"; path: string }
  | { kind: "here"; path: string }
  | { kind: "type" }
  | { kind: "dir"; name: string; path: string }
  | { kind: "file"; name: string; path: string };

/**
 * What the browser shows for `dir`. `folders` is true when only a folder can be chosen (put's
 * destination): files are left out and the current folder is the choice. Otherwise (get's source)
 * files can be picked, and the current folder can be picked too.
 */
export function pickerRows(dir: string, entries: readonly RemoteEntry[], folders: boolean): PickerRow[] {
  return [
    { kind: "here", path: dir },
    ...(dir !== "/" ? [{ kind: "up", path: parentRemote(dir) } as PickerRow] : []),
    { kind: "type" },
    ...entries
      .filter((e) => e.dir || !folders)
      .map((e): PickerRow => ({ kind: e.dir ? "dir" : "file", name: e.name, path: joinRemote(dir, e.name) })),
  ];
}

// ----- local paths ------------------------------------------------------------

/** A leading `~` means the home folder (a shell would, but the path is passed quoted). */
export function expandHome(p: string, home: string = os.homedir()): string {
  return p === "~" ? home : p.startsWith("~/") ? path.join(home, p.slice(2)) : p;
}

/** A device path typed by hand: must be absolute (the session has no way to know what `.` means to the user). */
export function remotePathError(value: string): string | undefined {
  if (!value.trim()) return "Enter a path";
  if (/[\r\n]/.test(value)) return "Use a single line";
  return value.trim().startsWith("/") ? undefined : "Use an absolute path (starting with /)";
}

export function localPathError(value: string): string | undefined {
  if (!value.trim()) return "Enter a path";
  return /[\r\n]/.test(value) ? "Use a single line" : undefined;
}
