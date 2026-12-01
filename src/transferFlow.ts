// The get/put dialogue: which paths to ask for and in what order. Pure (the `vscode` side is behind
// `TransferUi`, see transfer.ts), so `bun test` covers it.
import * as path from "node:path";
import { TOOL } from "./constants";
import { expandHome, joinRemote, localPathError, parentRemote, pickerRows, remotePathError, type PickerRow, type RemoteSession } from "./remote";

export type TransferKind = "get" | "put";

/** Anything that can browse the device; RemoteSession is the real one. */
export type Browser = Pick<RemoteSession, "pwd" | "list" | "close">;

export interface TransferDeps {
  /** Starts a `telnet` session on the device. */
  connect(folder: string): Promise<Browser>;
}

/** What the dialogue needs from the editor. */
export interface TransferUi {
  /** A text box; undefined when cancelled. */
  input(o: { title: string; value?: string; placeHolder?: string; validate?: (v: string) => string | undefined }): Promise<string | undefined>;
  /** A list; the index of the chosen row, undefined when cancelled. */
  pick(title: string, rows: { label: string; description?: string }[]): Promise<number | undefined>;
  /** A save dialog suggesting `defaultPath`. */
  saveDialog(title: string, defaultPath: string): Promise<string | undefined>;
  /** An open-file dialog starting in `folder`. */
  openFile(title: string, folder: string): Promise<string | undefined>;
  warn(message: string): void;
  error(message: string): void;
  /** The file open in the editor, if it is on disk. */
  activeFile(): string | undefined;
}

const ICONS: Record<PickerRow["kind"], string> = { up: "arrow-up", here: "check", type: "edit", dir: "folder", file: "file" };

async function askRemotePath(ui: TransferUi, title: string, value?: string): Promise<string | undefined> {
  const typed = await ui.input({ title, value, placeHolder: "/path/on/the/device", validate: remotePathError });
  return typed?.trim();
}

/**
 * Walks the device's folders. `folders`: only a folder can be chosen (the current one, via "Use this
 * folder"); otherwise a file or the current folder. Undefined if cancelled.
 */
async function browse(ui: TransferUi, session: Browser, title: string, folders: boolean): Promise<string | undefined> {
  let dir = await session.pwd();
  for (;;) {
    let entries;
    try {
      entries = await session.list(dir);
    } catch (e) {
      ui.error((e as Error).message);
      if (dir === "/") return askRemotePath(ui, title);
      dir = parentRemote(dir);
      continue;
    }
    const rows = pickerRows(dir, entries, folders);
    const index = await ui.pick(
      `${title} (${dir})`,
      rows.map((row) => {
        const label =
          row.kind === "up" ? ".." : row.kind === "type" ? "Type a path…" : row.kind === "here" ? (folders ? "Use this folder" : "Select this folder") : row.name;
        return { label: `$(${ICONS[row.kind]}) ${label}`, description: row.kind === "here" ? dir : undefined };
      }),
    );
    if (index === undefined) return undefined;
    const row = rows[index];
    switch (row.kind) {
      case "up":
      case "dir":
        dir = row.path;
        break;
      case "here":
      case "file":
        return row.path;
      case "type": {
        const typed = await askRemotePath(ui, title, dir);
        if (typed) return typed;
      }
    }
  }
}

/** Browses the device over a telnet session that is closed as soon as the choice is made. If it can't connect, the path is typed instead. */
async function chooseRemote(ui: TransferUi, folder: string, title: string, folders: boolean, deps: TransferDeps): Promise<string | undefined> {
  let session: Browser;
  try {
    session = await deps.connect(folder);
  } catch (e) {
    ui.warn(`Could not browse the device (${(e as Error).message}). Type the path instead.`);
    return askRemotePath(ui, title);
  }
  try {
    return await browse(ui, session, title, folders);
  } catch (e) {
    ui.warn(`Lost the connection to the device (${(e as Error).message}). Type the path instead.`);
    return askRemotePath(ui, title);
  } finally {
    await session.close();
  }
}

async function askLocal(ui: TransferUi, title: string, value: string): Promise<string | undefined> {
  const typed = await ui.input({ title, value, validate: localPathError });
  return typed === undefined ? undefined : expandHome(typed.trim());
}

/**
 * Asks for the two paths and returns the tool arguments (`get <device path> <local path>` or
 * `put <local path> <device path>`), or undefined if cancelled. With `usePicker` the device's files
 * are browsed (over `telnet`) and local paths use the file dialogs; otherwise both are typed.
 */
export async function planTransfer(
  kind: TransferKind,
  folder: string,
  usePicker: boolean,
  ui: TransferUi,
  deps: TransferDeps,
): Promise<string[] | undefined> {
  const t = (text: string) => `${TOOL.label}: ${text}`;
  if (kind === "get") {
    const source = usePicker
      ? await chooseRemote(ui, folder, t("get from the device"), false, deps)
      : await askRemotePath(ui, t("path on the device to copy from"));
    if (!source) return undefined;
    const name = path.posix.basename(source);
    const suggested = path.join(folder, name);
    const dest = usePicker
      ? await ui.saveDialog(t(`save ${name} as`), suggested)
      : await askLocal(ui, t("local path to copy to (an existing folder receives it)"), suggested);
    return dest ? [TOOL.commands.get, source, dest] : undefined;
  }

  const active = ui.activeFile();
  const source = usePicker
    ? await ui.openFile(t("choose the file to put on the device"), active ? path.dirname(active) : folder)
    : await askLocal(ui, t("local path to copy from"), active ?? folder + path.sep);
  if (!source) return undefined;
  const name = path.basename(source);
  if (usePicker) {
    const dir = await chooseRemote(ui, folder, t(`put ${name} in which folder`), true, deps);
    return dir ? [TOOL.commands.put, source, joinRemote(dir, name)] : undefined;
  }
  const dest = await askRemotePath(ui, t("path on the device to copy to (an existing folder receives it)"));
  return dest ? [TOOL.commands.put, source, dest] : undefined;
}
