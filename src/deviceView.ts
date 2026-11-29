import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import { renderCard, type CardState } from "./deviceCard";

/** The device/firmware card at the top of the Bilbo side bar. Only the device is changeable. */
export class DeviceView implements vscode.WebviewViewProvider {
  static readonly viewType = "bilbo.device";
  private view: vscode.WebviewView | undefined;
  private state: CardState = { folderSet: false };

  resolveWebviewView(view: vscode.WebviewView) {
    this.view = view;
    view.webview.options = { enableScripts: true };
    view.webview.onDidReceiveMessage((m: { command?: string }) => {
      // Whitelist: the page can only trigger these commands (it never supplies a URL).
      const allowed: Record<string, string> = {
        refresh: "bilbo.refresh",
        setDevice: "bilbo.setDevice",
        setFolder: "bilbo.setFolder",
        openAllDevices: "bilbo.openAllDevices",
        openThisDevice: "bilbo.openThisDevice",
        openJira: "bilbo.openJira",
        openBitbucketBranch: "bilbo.openBitbucketBranch",
        openBitbucketPr: "bilbo.openBitbucketPr",
      };
      const command = m.command && Object.hasOwn(allowed, m.command) ? allowed[m.command] : undefined;
      if (command) void vscode.commands.executeCommand(command);
    });
    view.onDidDispose(() => (this.view = undefined));
    this.render();
  }

  update(state: CardState) {
    this.state = state;
    this.render();
  }

  private render() {
    if (!this.view) return;
    const nonce = randomBytes(16).toString("hex");
    this.view.webview.html = renderCard(this.state, nonce, this.view.webview.cspSource);
  }
}
