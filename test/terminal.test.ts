import { beforeEach, describe, expect, mock, test } from "bun:test";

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

const { runInTerminal, TERMINAL_NAME, timing } = await import("../src/terminal");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const emit = (list: Listener[], terminal: FakeTerminal) => [...list].forEach((l) => l({ terminal }));

beforeEach(() => {
  terminals.length = 0;
  created.length = 0;
  integrated = true;
  Object.assign(timing, { integrationWait: 60, quiet: 30, maxWait: 400 });
});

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

  test("reuses the terminal and does not wait again", async () => {
    await runInTerminal("/work/bb", ["build"]);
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

  test("never waits forever", async () => {
    const pending = runInTerminal("/work/bb", ["build"]);
    emit(listeners.start, created[0]); // a command that never ends
    await pending;
    expect(created[0].sent).toHaveLength(1);
  });

  test("re-creates it when the bilbo folder changes", async () => {
    await runInTerminal("/work/bb", ["build"]);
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
