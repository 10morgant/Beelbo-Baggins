import { beforeEach, describe, expect, test } from "bun:test";
import { parseListing } from "../src/remote";
import { planTransfer as plan, type TransferUi } from "../src/transferFlow";

const inputs: (string | undefined)[] = [];
const picks: ((labels: string[]) => string | undefined)[] = [];
const shown = {
  inputs: [] as { value?: string; validate?: (v: string) => string | undefined }[],
  pickers: [] as string[][],
  warnings: [] as string[],
  errors: [] as string[],
};
let saveAs: string | undefined;
let openFile: string | undefined;
let active: string | undefined;

const ui: TransferUi = {
  input: async (o) => (shown.inputs.push(o), inputs.shift()),
  pick: async (_title, rows) => {
    const labels = rows.map((r) => r.label);
    shown.pickers.push(labels);
    const choice = picks.shift()?.(labels);
    const index = labels.indexOf(choice as string);
    return index < 0 ? undefined : index;
  },
  saveDialog: async () => saveAs,
  openFile: async () => openFile,
  warn: (m) => void shown.warnings.push(m),
  error: (m) => void shown.errors.push(m),
  activeFile: () => active,
};
const planTransfer = (kind: "get" | "put", folder: string, picker: boolean, deps: Parameters<typeof plan>[4]) => plan(kind, folder, picker, ui, deps);

/** A device with a small file system; counts how often it is contacted. */
function device() {
  const fs: Record<string, string> = { "/home/me": "docs/\nnotes.txt\n", "/home/me/docs": "a.log\n", "/": "home/\n", "/home": "me/\n" };
  const calls = { connected: 0, closed: 0, listed: [] as string[] };
  return {
    calls,
    deps: {
      connect: async () => {
        calls.connected++;
        return {
          pwd: async () => "/home/me",
          list: async (dir: string) => {
            calls.listed.push(dir);
            if (!(dir in fs)) throw new Error(`could not read ${dir} on the device`);
            return parseListing(fs[dir]);
          },
          close: async () => void calls.closed++,
        };
      },
    },
  };
}

beforeEach(() => {
  inputs.length = picks.length = 0;
  shown.inputs.length = shown.pickers.length = shown.warnings.length = shown.errors.length = 0;
  saveAs = openFile = active = undefined;
});

describe("without the picker: both paths are typed, the device is never contacted", () => {
  test("get asks for the device path, then a local path suggested from the name", async () => {
    const d = device();
    inputs.push("/var/log/syslog", "/work/out/syslog");
    expect(await planTransfer("get", "/work/bb", false, d.deps)).toEqual(["get", "/var/log/syslog", "/work/out/syslog"]);
    expect(shown.inputs[1].value).toBe("/work/bb/syslog");
    expect(d.calls.connected).toBe(0);
  });
  test("put suggests the open file, then asks for the device path; ~ is expanded", async () => {
    active = "/work/bb/conf.yaml";
    inputs.push("~/x.yaml", "/etc/conf.yaml");
    const args = await planTransfer("put", "/work/bb", false, device().deps);
    expect(shown.inputs[0].value).toBe("/work/bb/conf.yaml");
    expect(args?.[0]).toBe("put");
    expect(args?.[1]).toMatch(/\/x\.yaml$/);
    expect(args?.[1].startsWith("~")).toBe(false);
    expect(args?.[2]).toBe("/etc/conf.yaml");
  });
  test("cancelling at any step runs nothing", async () => {
    inputs.push(undefined);
    expect(await planTransfer("get", "/work/bb", false, device().deps)).toBeUndefined();
    inputs.push("/a", undefined);
    expect(await planTransfer("get", "/work/bb", false, device().deps)).toBeUndefined();
  });
  test("the device path must be absolute", async () => {
    inputs.push(undefined);
    await planTransfer("get", "/work/bb", false, device().deps);
    expect(shown.inputs[0].validate?.("relative")).toContain("absolute");
    expect(shown.inputs[0].validate?.("/ok")).toBeUndefined();
  });
});

describe("with the picker", () => {
  test("get: browse into a folder, pick a file, then choose where to save it; the session is closed", async () => {
    const d = device();
    picks.push((l) => l.find((x) => x.includes("docs")), (l) => l.find((x) => x.includes("a.log")));
    saveAs = "/work/out/a.log";
    expect(await planTransfer("get", "/work/bb", true, d.deps)).toEqual(["get", "/home/me/docs/a.log", "/work/out/a.log"]);
    expect(d.calls.listed).toEqual(["/home/me", "/home/me/docs"]);
    expect(d.calls).toMatchObject({ connected: 1, closed: 1 });
  });
  test("get: '..' goes up, and the current folder can be chosen whole", async () => {
    picks.push((l) => l.find((x) => x.includes("..")), (l) => l.find((x) => x.includes("Select this folder")));
    saveAs = "/work/out/home";
    const d = device();
    expect(await planTransfer("get", "/work/bb", true, d.deps)).toEqual(["get", "/home", "/work/out/home"]);
  });
  test("put: only folders are listed; the file keeps its name inside the chosen folder", async () => {
    openFile = "/work/bb/conf.yaml";
    picks.push((l) => l.find((x) => x.includes("docs")), (l) => l.find((x) => x.includes("Use this folder")));
    const d = device();
    expect(await planTransfer("put", "/work/bb", true, d.deps)).toEqual(["put", "/work/bb/conf.yaml", "/home/me/docs/conf.yaml"]);
    expect(shown.pickers[0].some((l) => l.includes("notes.txt"))).toBe(false);
    expect(d.calls.closed).toBe(1);
  });
  test("cancelling the picker or a dialog runs nothing", async () => {
    picks.push(() => undefined);
    expect(await planTransfer("get", "/work/bb", true, device().deps)).toBeUndefined();
    expect(await planTransfer("put", "/work/bb", true, device().deps)).toBeUndefined();
  });
  test("if the device can't be reached the path is typed instead, with a warning", async () => {
    inputs.push("/etc/hosts");
    saveAs = "/work/hosts";
    const deps = { connect: async () => Promise.reject(new Error("timed out waiting for the shell prompt")) };
    expect(await planTransfer("get", "/work/bb", true, deps)).toEqual(["get", "/etc/hosts", "/work/hosts"]);
    expect(shown.warnings[0]).toContain("timed out");
  });
  test("an unreadable folder is reported and the browser steps up", async () => {
    const d = device();
    d.deps.connect = async () => ({
      pwd: async () => "/gone",
      list: async (dir: string) => {
        if (dir === "/gone") throw new Error("could not read /gone on the device");
        return parseListing("f\n");
      },
      close: async () => {},
    });
    picks.push((l) => l.find((x) => x.includes("Select this folder")));
    saveAs = "/x";
    expect(await planTransfer("get", "/work/bb", true, d.deps)).toEqual(["get", "/", "/x"]);
    expect(shown.errors[0]).toContain("/gone");
  });
});
