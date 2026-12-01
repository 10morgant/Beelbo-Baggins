import * as vscode from "vscode";
import { SETTINGS, TERMINAL_NAME, TERMINAL_TIMING } from "./constants";
import { rawTerminalCommand, terminalCommand } from "./core";

// Name and wait times are in constants.ts; `timing` is the same object so tests can shrink it.
export { TERMINAL_NAME };
export const timing = TERMINAL_TIMING;

const ready = new WeakMap<vscode.Terminal, Promise<void>>();

/** reuse: a terminal whose last command has finished, else a new one. new: always a new one. */
export type TerminalMode = (typeof SETTINGS.terminalMode.options)[number];

/** The mode from a setting value; anything unknown means the default. */
export function terminalMode(value: unknown): TerminalMode {
  return SETTINGS.terminalMode.options.find((o) => o === value) ?? SETTINGS.terminalMode.default;
}

function sameFolder(options: vscode.TerminalOptions | vscode.ExtensionTerminalOptions, folder: string): boolean {
  const cwd = "cwd" in options ? options.cwd : undefined;
  return (typeof cwd === "string" ? cwd : cwd?.fsPath) === folder;
}

// ----- which terminals are busy ----------------------------------------------------

interface Busy {
  /** Commands the shell reports as running (shell integration), whoever typed them. */
  running: number;
  /** We have claimed it for a command that the shell hasn't reported yet (or that is still waiting for the terminal to settle). */
  claimed: boolean;
  grace?: ReturnType<typeof setTimeout>;
}

const busyState = new WeakMap<vscode.Terminal, Busy>();

function stateOf(terminal: vscode.Terminal): Busy {
  let s = busyState.get(terminal);
  if (!s) busyState.set(terminal, (s = { running: 0, claimed: false }));
  return s;
}

/** Is something running in it? Without shell integration the shell reports nothing, so only our own recent command counts. */
export function isBusy(terminal: vscode.Terminal): boolean {
  const s = busyState.get(terminal);
  return !!s && (s.running > 0 || s.claimed);
}

/** Reserves the terminal for a command that is about to be typed, so a run started right after can't pick it too. */
function claim(terminal: vscode.Terminal) {
  const s = stateOf(terminal);
  clearTimeout(s.grace);
  s.claimed = true;
}

/** After typing: keep the claim only until the shell reports the command started (or `timing.claim` passes). */
function startGrace(terminal: vscode.Terminal) {
  const s = stateOf(terminal);
  clearTimeout(s.grace);
  s.grace = setTimeout(() => (s.claimed = false), timing.claim);
  (s.grace as { unref?: () => void }).unref?.();
}

/** Starts following which terminals have a command running. Call once when the extension starts. */
export function trackTerminals(): vscode.Disposable {
  const subs = [
    vscode.window.onDidStartTerminalShellExecution((e) => {
      const s = stateOf(e.terminal);
      s.running++;
      s.claimed = false;
      clearTimeout(s.grace);
    }),
    vscode.window.onDidEndTerminalShellExecution((e) => {
      const s = stateOf(e.terminal);
      s.running = Math.max(0, s.running - 1);
    }),
  ];
  return { dispose: () => subs.forEach((d) => d.dispose()) };
}

// ----- the terminals ------------------------------------------------------------------

const NAME = new RegExp(`^${TERMINAL_NAME.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?: \\((\\d+)\\))?$`);

/** Our terminals that are still open, oldest first. */
function pool(): vscode.Terminal[] {
  return vscode.window.terminals.filter((t) => NAME.test(t.name) && t.exitStatus === undefined);
}

/** `bilbo-ext`, then `bilbo-ext (2)`, ...: the first name not taken by an open terminal. */
function nextName(): string {
  const taken = new Set(pool().map((t) => t.name));
  for (let n = 1; ; n++) {
    const name = n === 1 ? TERMINAL_NAME : `${TERMINAL_NAME} (${n})`;
    if (!taken.has(name)) return name;
  }
}

/**
 * A terminal to type into. Idle ones aimed at another folder are of no use any more and are closed.
 * `reuse` takes the oldest idle one for this folder; otherwise (or when all are busy) a new one is opened.
 */
function acquire(folder: string, mode: TerminalMode): vscode.Terminal {
  for (const t of pool()) if (!sameFolder(t.creationOptions, folder) && !isBusy(t)) t.dispose();
  if (mode === "reuse") {
    const idle = pool().find((t) => sameFolder(t.creationOptions, folder) && !isBusy(t));
    if (idle) return idle;
  }
  return vscode.window.createTerminal({ name: nextName(), cwd: folder });
}

/** A terminal for this folder to show (the oldest open one), or a new one if there is none. */
export function getTerminal(folder: string): vscode.Terminal {
  return pool().find((t) => sameFolder(t.creationOptions, folder)) ?? acquire(folder, "reuse");
}

/**
 * A new terminal is not ready to type into: the Python extension (and the user's shell rc files)
 * type their own activation into it shortly after it opens, which can swallow or interrupt our
 * command. Wait for shell integration, then for the terminal to go quiet.
 */
function waitUntilSettled(terminal: vscode.Terminal): Promise<void> {
  return new Promise((resolve) => {
    const subs: vscode.Disposable[] = [];
    const timers: ReturnType<typeof setTimeout>[] = [];
    let running = 0;
    let quiet: ReturnType<typeof setTimeout> | undefined;

    const finish = () => {
      timers.forEach(clearTimeout);
      if (quiet) clearTimeout(quiet);
      subs.forEach((d) => d.dispose());
      resolve();
    };
    const armQuiet = () => {
      if (quiet) clearTimeout(quiet);
      if (running === 0) quiet = setTimeout(finish, timing.quiet);
    };

    // Giving up on a command that never ends: we type regardless, so it must not count as busy for ever.
    timers.push(setTimeout(() => ((stateOf(terminal).running = 0), finish()), timing.maxWait));
    if (terminal.shellIntegration) {
      armQuiet();
    } else {
      // Without shell integration there is nothing to observe, so fall back to a fixed delay.
      timers.push(setTimeout(finish, timing.integrationWait));
    }
    subs.push(
      vscode.window.onDidChangeTerminalShellIntegration((e) => {
        if (e.terminal === terminal) armQuiet();
      }),
      vscode.window.onDidStartTerminalShellExecution((e) => {
        if (e.terminal !== terminal) return;
        running++;
        if (quiet) clearTimeout(quiet);
      }),
      vscode.window.onDidEndTerminalShellExecution((e) => {
        if (e.terminal !== terminal) return;
        running = Math.max(0, running - 1);
        armQuiet();
      }),
    );
  });
}

export function runInTerminal(folder: string, args: string[], mode: TerminalMode = "reuse"): Promise<void> {
  return sendLine(folder, mode, (shell) => terminalCommand(folder, args, shell));
}

/** Runs a raw shell line (a custom command) in the bilbo folder with the venv active. */
export function runShellInTerminal(folder: string, commandLine: string, mode: TerminalMode = "reuse"): Promise<void> {
  return sendLine(folder, mode, (shell) => rawTerminalCommand(folder, commandLine, shell));
}

async function sendLine(folder: string, mode: TerminalMode, line: (shell: string | undefined) => string): Promise<void> {
  const terminal = acquire(folder, mode);
  // Claimed before anything is awaited, so a second run started meanwhile goes to another terminal.
  claim(terminal);
  try {
    terminal.show(true);
    if (!ready.has(terminal)) ready.set(terminal, waitUntilSettled(terminal));
    await ready.get(terminal);
    terminal.sendText(line(vscode.env.shell));
  } finally {
    startGrace(terminal);
  }
}

/**
 * Opens a separate terminal for one command (so it doesn't share the busy bilbo-ext terminal), and
 * runs it there the same way: venv activated, in the bilbo folder. Each call makes a new terminal.
 */
export async function runInNewTerminal(folder: string, name: string, line: (shell: string | undefined) => string): Promise<void> {
  const terminal = vscode.window.createTerminal({ name: `${name}`, cwd: folder });
  terminal.show(false);
  await waitUntilSettled(terminal);
  terminal.sendText(line(vscode.env.shell));
}

export function runToolInNewTerminal(folder: string, name: string, args: string[]): Promise<void> {
  return runInNewTerminal(folder, name, (shell) => terminalCommand(folder, args, shell));
}

export function runShellInNewTerminal(folder: string, name: string, commandLine: string): Promise<void> {
  return runInNewTerminal(folder, name, (shell) => rawTerminalCommand(folder, commandLine, shell));
}
