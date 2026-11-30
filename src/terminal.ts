import * as vscode from "vscode";
import { TERMINAL_NAME, TERMINAL_TIMING } from "./constants";
import { rawTerminalCommand, terminalCommand } from "./core";

// Name and wait times are in constants.ts; `timing` is the same object so tests can shrink it.
export { TERMINAL_NAME };
export const timing = TERMINAL_TIMING;

const ready = new WeakMap<vscode.Terminal, Promise<void>>();

function sameFolder(options: vscode.TerminalOptions | vscode.ExtensionTerminalOptions, folder: string): boolean {
  const cwd = "cwd" in options ? options.cwd : undefined;
  return (typeof cwd === "string" ? cwd : cwd?.fsPath) === folder;
}

/**
 * The single terminal every bilbo command runs in. It is a real shell (so pytest sees a tty and
 * prints colour) and starts in the bilbo folder. It is re-created if the bilbo folder changes.
 */
export function getTerminal(folder: string): vscode.Terminal {
  const existing = vscode.window.terminals.find((t) => t.name === TERMINAL_NAME && t.exitStatus === undefined);
  if (existing && sameFolder(existing.creationOptions, folder)) return existing;
  existing?.dispose();
  return vscode.window.createTerminal({ name: TERMINAL_NAME, cwd: folder });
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

    timers.push(setTimeout(finish, timing.maxWait));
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

export function runInTerminal(folder: string, args: string[]): Promise<void> {
  return sendLine(folder, (shell) => terminalCommand(folder, args, shell));
}

/** Runs a raw shell line (a custom command) in the bilbo folder with the venv active. */
export function runShellInTerminal(folder: string, commandLine: string): Promise<void> {
  return sendLine(folder, (shell) => rawTerminalCommand(folder, commandLine, shell));
}

async function sendLine(folder: string, line: (shell: string | undefined) => string): Promise<void> {
  const terminal = getTerminal(folder);
  terminal.show(true);
  if (!ready.has(terminal)) ready.set(terminal, waitUntilSettled(terminal));
  await ready.get(terminal);
  terminal.sendText(line(vscode.env.shell));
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
