import * as vscode from "vscode";
import { deviceUrl } from "./deviceLinks";
import type { Store } from "./store";

export interface DeviceNode {
  name: string;
}

/** A top-level list of every device (built-in and added), each with a button that opens its page. */
export class DevicesProvider implements vscode.TreeDataProvider<DeviceNode> {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;

  /** The device bilbo currently has set, shown as "current". */
  current: string | undefined;

  constructor(private readonly store: Store) {}

  refresh() {
    this.changed.fire();
  }

  getChildren(): DeviceNode[] {
    return this.store.devices.map((name) => ({ name }));
  }

  getTreeItem(node: DeviceNode): vscode.TreeItem {
    const url = deviceUrl(node.name);
    const item = new vscode.TreeItem(node.name, vscode.TreeItemCollapsibleState.None);
    item.id = `device.${node.name}`;
    const isCurrent = node.name === this.current;
    item.description = isCurrent ? "current" : undefined;
    item.tooltip = url ? `Open ${url}` : "No id mapped for this device (see DEVICE_IDS in src/constants.ts)";
    item.iconPath = new vscode.ThemeIcon(isCurrent ? "pass-filled" : "chip", new vscode.ThemeColor(isCurrent ? "charts.green" : "charts.blue"));
    // Only devices with a page get the open button.
    item.contextValue = url ? "device.linked" : "device.unlinked";
    return item;
  }
}
