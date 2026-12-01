import * as vscode from "vscode";
import { TOOL } from "./constants";
import { RemoteSession } from "./remote";
import { spawnTool } from "./runner";
import { planTransfer as plan, type TransferDeps, type TransferKind, type TransferUi } from "./transferFlow";

const ui: TransferUi = {
  input: ({ title, value, placeHolder, validate }) =>
    Promise.resolve(vscode.window.showInputBox({ title, prompt: title, value, placeHolder, validateInput: validate, ignoreFocusOut: true })),
  async pick(title, rows) {
    const items = rows.map((r, index) => ({ ...r, index }));
    const picked = await vscode.window.showQuickPick(items, { title, matchOnDescription: true, ignoreFocusOut: true });
    return picked?.index;
  },
  async saveDialog(title, defaultPath) {
    return (await vscode.window.showSaveDialog({ title, defaultUri: vscode.Uri.file(defaultPath) }))?.fsPath;
  },
  async openFile(title, folder) {
    const [uri] = (await vscode.window.showOpenDialog({ title, canSelectMany: false, canSelectFiles: true, canSelectFolders: false, defaultUri: vscode.Uri.file(folder) })) ?? [];
    return uri?.fsPath;
  },
  warn: (m) => void vscode.window.showWarningMessage(m),
  error: (m) => void vscode.window.showErrorMessage(m),
  activeFile() {
    const uri = vscode.window.activeTextEditor?.document.uri;
    return uri?.scheme === "file" ? uri.fsPath : undefined;
  },
};

const deps: TransferDeps = {
  connect: (folder) =>
    Promise.resolve(
      vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: `${TOOL.label}: connecting with ${TOOL.name} ${TOOL.commands.telnet}…` },
        () => RemoteSession.open(spawnTool(folder, [TOOL.commands.telnet])),
      ),
    ),
};

/** Asks for the paths (see transferFlow.ts) and returns the tool arguments, or undefined if cancelled. */
export function planTransfer(kind: TransferKind, folder: string, usePicker: boolean): Promise<string[] | undefined> {
  return plan(kind, folder, usePicker, ui, deps);
}
