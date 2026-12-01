import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

type Listener = (e: { terminal: FakeTerminal }) => void;

interface FakeTerminal {
  name: string;
  exitStatus: unknown;
  shellIntegration: unknown;
  creationOptions: { cwd?: string };
  sent: string[];
  shown: number;
  disposed: boolean;
  show(): void;
  sendText(t: string): void;
  dispose(): void;
}

const terminals: FakeTerminal[] = [];
const created: FakeTerminal[] = [];
const listeners = { integration: [] as Listener[], start: [] as Listener[], end: [] as Listener[] };
const subscribe = (list: Listener[]) => (l: Listener) => {
  list.push(l);
  return { dispose: () => void list.splice(list.indexOf(l), 1) };
};
let integrated = true;

mock.module("vscode", () => ({
  env: { shell: "/bin/zsh" },
  window: {
    terminals,
    onDidChangeTerminalShellIntegration: subscribe(listeners.integration),
    onDidStartTerminalShellExecution: subscribe(listeners.start),
    onDidEndTerminalShellExecution: subscribe(listeners.end),
    createTerminal(options: FakeTerminal["creationOptions"] & { name: string }): FakeTerminal {
      const t: FakeTerminal = {
        name: options.name,
        exitStatus: undefined,
        shellIntegration: integrated ? {} : undefined,
        creationOptions: options,
        sent: [],
        shown: 0,
        disposed: false,
        show() { this.shown++; },
        sendText(text) { this.sent.push(text); },
        dispose() { this.disposed = true; terminals.splice(terminals.indexOf(this), 1); },
      };
      terminals.push(t);
      created.push(t);
      return t;
    },
  },
}));

const { isBusy, runInTerminal, runShellInTerminal, TERMINAL_NAME, terminalMode, timing, trackTerminals } = await import("../src/terminal");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const emit = (list: Listener[], terminal: FakeTerminal) => [...list].forEach((l) => l({ terminal }));

let tracking: { dispose(): void };
beforeEach(() => {
  terminals.length = 0;
  created.length = 0;
  integrated = true;
  Object.assign(timing, { integrationWait: 60, quiet: 30, maxWait: 400, claim: 40 });
  tracking = trackTerminals();
});
afterEach(() => tracking.dispose());

/** What the shell reports for a command the extension typed: it starts, runs, ends. */
const startRun = (t: FakeTerminal) => emit(listeners.start, t);
const endRun = (t: FakeTerminal) => emit(listeners.end, t);

const pre = "source /work/bb/.venv/bin/activate && \\\ncd /work/bb && \\\nbilbo";

describe("runInTerminal", () => {
  test("one terminal named bilbo-ext, started in the bilbo folder; the command activates the venv itself", async () => {
    await runInTerminal("/work/bb", ["build", "-c", "build"]);
    expect(TERMINAL_NAME).toBe("bilbo-ext");
    expect(created).toHaveLength(1);
    expect(created[0].name).toBe("bilbo-ext");
    expect(created[0].creationOptions.cwd).toBe("/work/bb");
    expect(created[0].sent).toEqual([`${pre} build -c build`]);
    expect(created[0].shown).toBe(1);
  });

  test("reuses a terminal whose command has finished, and does not wait again", async () => {
    await runInTerminal("/work/bb", ["build"]);
    startRun(created[0]);
    endRun(created[0]);
    const start = Date.now();
    await runInTerminal("/work/bb", ["test", "-m", "smoke or slow"]);
    expect(Date.now() - start).toBeLessThan(25);
    expect(created).toHaveLength(1);
    expect(created[0].sent).toEqual([`${pre} build`, `${pre} test -m 'smoke or slow'`]);
  });

  test("waits for someone else's activation (e.g. the Python extension) to finish before sending", async () => {
    const pending = runInTerminal("/work/bb", ["build"]);
    const t = created[0];
    emit(listeners.start, t); // the Python extension's `source .../activate` starts running
    await sleep(120);
    expect(t.sent).toEqual([]); // still waiting while it runs, even past the quiet period
    emit(listeners.end, t);
    await pending;
    expect(t.sent).toEqual([`${pre} build`]);
  });

  test("without shell integration it falls back to a fixed delay", async () => {
    integrated = false;
    const start = Date.now();
    await runInTerminal("/work/bb", ["build"]);
    expect(Date.now() - start).toBeGreaterThanOrEqual(55);
    expect(created[0].sent).toHaveLength(1);
  });

  test("never waits forever, and the stuck startup command doesn't make the terminal look busy for ever", async () => {
    const pending = runInTerminal("/work/bb", ["build"]);
    emit(listeners.start, created[0]); // a command that never ends
    await pending;
    expect(created[0].sent).toHaveLength(1);
    await sleep(60);
    expect(isBusy(created[0] as never)).toBe(false);
  });

  test("re-creates it when the bilbo folder changes", async () => {
    await runInTerminal("/work/bb", ["build"]);
    startRun(created[0]);
    endRun(created[0]);
    await runInTerminal("/other/bb", ["build"]);
    expect(created).toHaveLength(2);
    expect(created[0].disposed).toBe(true);
    expect(created[1].creationOptions.cwd).toBe("/other/bb");
  });

  test("re-creates it after the user closed it", async () => {
    await runInTerminal("/work/bb", ["build"]);
    created[0].exitStatus = { code: 0 };
    await runInTerminal("/work/bb", ["build"]);
    expect(created).toHaveLength(2);
  });
});

describe("busy terminals", () => {
  test("a command is never typed into a terminal that is still running one: another terminal is opened", async () => {
    await runInTerminal("/work/bb", ["build"]);
    startRun(created[0]); // still running
    await runInTerminal("/work/bb", ["test"]);
    expect(created.map((t) => t.name)).toEqual(["bilbo-ext", "bilbo-ext (2)"]);
    expect(created[0].sent).toEqual([`${pre} build`]);
    expect(created[1].sent).toEqual([`${pre} test`]);
    expect(created[1].creationOptions.cwd).toBe("/work/bb");
  });

  test("when the first one finishes it is used again (the oldest idle one wins)", async () => {
    await runInTerminal("/work/bb", ["build"]);
    startRun(created[0]);
    await runInTerminal("/work/bb", ["test"]);
    startRun(created[1]);
    endRun(created[0]);
    await runInTerminal("/work/bb", ["sync"]);
    expect(created).toHaveLength(2);
    expect(created[0].sent).toEqual([`${pre} build`, `${pre} sync`]);
    startRun(created[0]); // the shell reports the sync
    endRun(created[1]);
    endRun(created[0]);
    await runInTerminal("/work/bb", ["bundle"]);
    expect(created[0].sent.at(-1)).toBe(`${pre} bundle`); // both idle: the first again
  });

  test("a terminal is claimed from the moment it is chosen, so runs started together don't share one", async () => {
    await Promise.all([runInTerminal("/work/bb", ["build"]), runShellInTerminal("/work/bb", "ls")]);
    expect(created).toHaveLength(2);
    expect(created.map((t) => t.sent.length)).toEqual([1, 1]);
  });

  test("the claim is only kept until the shell reports the command, or a few seconds pass (no shell integration)", async () => {
    await runInTerminal("/work/bb", ["build"]);
    expect(isBusy(created[0] as never)).toBe(true);
    await sleep(60);
    expect(isBusy(created[0] as never)).toBe(false);
    await runInTerminal("/work/bb", ["test"]);
    expect(created).toHaveLength(1);
  });

  test("mode new opens a terminal for every run, even if one is idle", async () => {
    await runInTerminal("/work/bb", ["build"], "new");
    startRun(created[0]);
    endRun(created[0]);
    await runInTerminal("/work/bb", ["test"], "new");
    expect(created.map((t) => t.name)).toEqual(["bilbo-ext", "bilbo-ext (2)"]);
  });

  test("a closed terminal's name is free again", async () => {
    await runInTerminal("/work/bb", ["build"], "new");
    await runInTerminal("/work/bb", ["build"], "new");
    created[0].exitStatus = { code: 0 };
    await runInTerminal("/work/bb", ["build"], "new");
    expect(created.map((t) => t.name)).toEqual(["bilbo-ext", "bilbo-ext (2)", "bilbo-ext"]);
  });

  test("changing the bilbo folder closes idle terminals but leaves a busy one alone", async () => {
    await runInTerminal("/work/bb", ["build"]);
    startRun(created[0]); // still running
    await runInTerminal("/work/bb", ["test"]); // second terminal
    startRun(created[1]);
    endRun(created[1]); // finished
    await runInTerminal("/other/bb", ["build"]);
    expect(created[0].disposed).toBe(false);
    expect(created[1].disposed).toBe(true);
    expect(created[2].creationOptions.cwd).toBe("/other/bb");
  });

  test("terminalMode accepts the two modes and falls back to reuse", () => {
    expect(terminalMode("new")).toBe("new");
    expect(terminalMode("reuse")).toBe("reuse");
    expect(terminalMode("nope")).toBe("reuse");
    expect(terminalMode(undefined)).toBe("reuse");
  });
});
