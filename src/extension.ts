import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import * as path from "node:path";
import * as vscode from "vscode";
import { toolExecutable, buildChain, singleCommand, chainWarnings, runButtonTooltip, isValidDeviceName, listTestFiles, listTestFolders, isValidMarkName, pytestArgsError, splitArgs, testArgsForPaths } from "./core";
import { currentBranch, gitHeadPath } from "./runner";
import { readDeviceInfo, setDevice as setToolDevice } from "./toolAdapter";
import { customError, type CustomCommand } from "./custom";
import { getTerminal, runInTerminal, runShellInTerminal } from "./terminal";
import { Store } from "./store";
import { branchLinks, ticketFromBranch } from "./branchLinks";
import { ANALYSE_INPUT_NAME, RUN_BUTTON_TEXT, STATE_DIR_NAME, STATUS_FILE_NAME, TOOL } from "./constants";
import { cardLinks, isWebUrl } from "./deviceLinks";
import { DeviceView } from "./deviceView";
import { PanelProvider, type Node } from "./views";

const ADD_DEVICE = "$(add) Add new device…";

/** splitArgs that treats an unparsable string (unterminated quote) as no extra args. */
function safeSplit(input: string): string[] {
  try {
    return splitArgs(input);
  } catch {
    return [];
  }
}

export function activate(context: vscode.ExtensionContext) {
  const store = new Store(context.globalState);
  const panel = new PanelProvider(store);
  const deviceView = new DeviceView();
  // bilbo writes .bilbo/device.yaml; these mirror it for the card, the status bar and the device picker.
  let device: string | undefined;
  let firmware: string | undefined;
  let branch: string | undefined;
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  status.command = "bilbo.setDevice";
  status.show();

  // Right next to the device selector (priority just below it): runs the current chain.
  const runButton = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 99);
  runButton.text = RUN_BUTTON_TEXT;
  runButton.command = "bilbo.runPipeline";
  runButton.show();
  const updateRunButton = () => {
    const chain = buildChain(store.steps, store.selectedMarks, store.release, safeSplit(store.pytestArgs));
    runButton.tooltip = runButtonTooltip(chain, chainWarnings(store.steps));
  };
  panel.onDidChangeTreeData(updateRunButton);
  updateRunButton();

  const treeView = vscode.window.createTreeView("bilbo.panel", { treeDataProvider: panel, manageCheckboxStateManually: true });

  async function requireFolder(): Promise<string | undefined> {
    const folder = store.folder;
    if (folder) return folder;
    const pick = await vscode.window.showWarningMessage(`Set the ${TOOL.label} folder first.`, "Set Folder…");
    if (pick) await setFolder();
    return store.folder;
  }

  // Menu `when` clauses can't compare against the chosen folder, so publish the exact test files
  // (as a path -> true map, usable with `resourcePath in bilbo.testFiles`).
  let testWatcher: vscode.FileSystemWatcher | undefined;
  let testTimer: ReturnType<typeof setTimeout> | undefined;

  async function refreshTestFiles() {
    const folder = store.folder;
    const files: Record<string, true> = {};
    if (folder) for (const f of listTestFiles(folder)) files[f] = true;
    await vscode.commands.executeCommand("setContext", "bilbo.testFiles", files);
    const folders: Record<string, true> = {};
    if (folder) for (const d of listTestFolders(folder)) folders[d] = true;
    await vscode.commands.executeCommand("setContext", "bilbo.testFolders", folders);
  }

  function watchTestFiles() {
    testWatcher?.dispose();
    testWatcher = undefined;
    const folder = store.folder;
    if (!folder) return;
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, "testing/tests/**"));
    const schedule = () => {
      clearTimeout(testTimer);
      testTimer = setTimeout(() => void refreshTestFiles(), 200);
    };
    watcher.onDidCreate(schedule);
    watcher.onDidDelete(schedule);
    testWatcher = watcher;
  }

  // bilbo can also be run by hand in the terminal, so follow the status file instead of only our own writes.
  let statusWatcher: vscode.FileSystemWatcher | undefined;

  function watchStatus() {
    statusWatcher?.dispose();
    statusWatcher = undefined;
    const folder = store.folder;
    if (!folder) return;
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, `${STATE_DIR_NAME}/${STATUS_FILE_NAME}`));
    watcher.onDidCreate(() => void refreshDevice());
    watcher.onDidChange(() => void refreshDevice());
    watcher.onDidDelete(() => void refreshDevice());
    statusWatcher = watcher;
  }

  // Switching branch rewrites the repo's HEAD file; also refresh when the window regains focus
  // (watchers can miss files outside the workspace).
  let headWatcher: vscode.FileSystemWatcher | undefined;

  async function watchBranch() {
    headWatcher?.dispose();
    headWatcher = undefined;
    const folder = store.folder;
    const head = folder ? await gitHeadPath(folder) : undefined;
    if (!head) return;
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(path.dirname(head)), path.basename(head)));
    watcher.onDidChange(() => void refreshDevice());
    watcher.onDidCreate(() => void refreshDevice());
    headWatcher = watcher;
  }

  async function refreshDevice() {
    const folder = store.folder;
    await vscode.commands.executeCommand("setContext", "bilbo.folderSet", !!folder);
    watchTestFiles();
    await refreshTestFiles();
    if (!folder) {
      device = undefined;
      firmware = undefined;
      branch = undefined;
      status.text = `$(chip) ${TOOL.label}: set folder`;
      status.tooltip = `Click to choose the ${TOOL.label} folder`;
      status.command = "bilbo.setFolder";
    } else {
      // bilbo writes this file whenever the device is set; a missing file just means "not set yet".
      const info = await readDeviceInfo(folder);
      device = info.device;
      firmware = info.firmware;
      branch = await currentBranch(folder);
      status.text = `$(chip) ${device ?? "no device"}${firmware ? ` · fw ${firmware}` : ""}`;
      status.tooltip = `Device: ${device ?? "none"}\nFirmware: ${firmware ?? "unknown"}\nFolder: ${folder}\nClick to change`;
      status.command = "bilbo.setDevice";
    }
    const ticket = ticketFromBranch(branch);
    deviceView.update({
      folderSet: !!folder,
      folder,
      device,
      firmware,
      branch,
      ticket,
      links: { ...cardLinks(device), ...branchLinks({ branch, ticket }) },
    });
    panel.refresh();
  }

  async function setFolder(uri?: vscode.Uri) {
    let folder = uri?.fsPath;
    if (!folder) {
      const picked = await vscode.window.showOpenDialog({
        canSelectFiles: false,
        canSelectFolders: true,
        canSelectMany: false,
        openLabel: `Use as ${TOOL.label} Folder`,
        defaultUri: store.folder ? vscode.Uri.file(store.folder) : undefined,
      });
      folder = picked?.[0]?.fsPath;
    }
    if (!folder) return;
    await store.setFolder(folder);
    watchStatus();
    if (!existsSync(toolExecutable(folder))) {
      vscode.window.showWarningMessage(
        `Saved, but ${toolExecutable(folder)} was not found. Run \`uv sync\` in that folder.`,
      );
    }
    await refreshDevice();
    void watchBranch();
  }

  function pickDevice(current: string | undefined): Promise<string | undefined> {
    return new Promise((resolve) => {
      const qp = vscode.window.createQuickPick<vscode.QuickPickItem>();
      qp.title = `${TOOL.label}: choose a device`;
      const render = () => {
        qp.items = [
          ...store.devices.map((name): vscode.QuickPickItem => ({
            label: name,
            description: name === current ? "current" : undefined,
            buttons: store.isCustomDevice(name)
              ? [{ iconPath: new vscode.ThemeIcon("trash"), tooltip: "Remove from list" }]
              : [],
          })),
          { label: "", kind: vscode.QuickPickItemKind.Separator },
          { label: ADD_DEVICE },
        ];
      };
      let result: string | undefined;
      render();
      qp.onDidTriggerItemButton(async (e) => {
        await store.removeDevice(e.item.label);
        render();
      });
      qp.onDidAccept(async () => {
        const label = qp.selectedItems[0]?.label;
        if (label === ADD_DEVICE) {
          qp.hide();
          const name = (
            await vscode.window.showInputBox({
              prompt: "Device name",
              validateInput: (v) => (isValidDeviceName(v.trim()) ? undefined : "Letters, digits, '.', '_' or '-'"),
            })
          )?.trim();
          if (name) {
            await store.addDevice(name);
            result = name;
          }
        } else {
          result = label;
          qp.hide();
        }
      });
      qp.onDidHide(() => {
        qp.dispose();
        resolve(result);
      });
      qp.show();
    });
  }

  async function openLink(url: string | undefined, missing: string) {
    if (!url) {
      vscode.window.showWarningMessage(missing);
    } else if (!isWebUrl(url)) {
      vscode.window.showErrorMessage(`Not a web link: ${url}. Check src/deviceLinks.ts.`);
    } else {
      await vscode.env.openExternal(vscode.Uri.parse(url));
    }
  }

  async function setDevice() {
    const folder = await requireFolder();
    if (!folder) return;
    const chosen = await pickDevice(device);
    if (!chosen) return;
    const result = await setToolDevice(folder, chosen);
    if (!result.ok) vscode.window.showErrorMessage(result.message);
    await refreshDevice();
  }

  /** Builds and sends the chain for the checked commands; `files` (relative to testing/) go to the test step. */
  async function runChain(folder: string, files: string[] = []) {
    // Running files always includes the test step, even if it isn't ticked.
    const enabled = files.length ? [...new Set([...store.steps, "test" as const])] : store.steps;
    const chain = buildChain(enabled, store.selectedMarks, store.release, splitArgs(store.pytestArgs), files);
    if (!chain.length) {
      vscode.window.showInformationMessage("Check at least one command under “Commands” first.");
      return;
    }
    const [warning] = chainWarnings(enabled);
    if (warning) {
      vscode.window.showWarningMessage(`Not running: ${warning}.`);
      return;
    }
    await runInTerminal(folder, chain);
  }

  async function runTests(clicked?: vscode.Uri, selected?: vscode.Uri[]) {
    const folder = await requireFolder();
    if (!folder) return;
    const uris = selected?.length ? selected : clicked ? [clicked] : [];
    const active = vscode.window.activeTextEditor?.document.uri;
    if (!uris.length && active) uris.push(active);
    const { args, rejected } = testArgsForPaths(
      folder,
      uris.map((u) => u.fsPath),
    );
    if (rejected.length) {
      vscode.window.showWarningMessage(`Skipped ${rejected.length} path(s) that are not a .py file or folder under ${folder}/testing/tests.`);
    }
    if (args.length === 1) return;
    await runChain(folder, args.slice(1));
  }

  async function runStep(node?: Node) {
    if (node?.kind !== "step") return;
    const folder = await requireFolder();
    if (!folder) return;
    const command = singleCommand(node.step.id, store.steps, store.selectedMarks, store.release, splitArgs(store.pytestArgs));
    if (command) await runInTerminal(folder, command);
  }

  async function runCustom(node?: Node) {
    if (node?.kind !== "custom") return;
    const folder = await requireFolder();
    if (!folder) return;
    const c = node.command;
    if (c.confirm) {
      const pick = await vscode.window.showWarningMessage(c.confirm, { modal: true, detail: c.command }, "Run");
      if (pick !== "Run") return;
    }
    await runShellInTerminal(folder, c.command);
  }

  async function askCustom(existing?: CustomCommand): Promise<{ name: string; command: string } | undefined> {
    const name = await vscode.window.showInputBox({
      title: existing ? "Edit custom command (1/2)" : "New custom command (1/2)",
      prompt: "Name shown in the view",
      value: existing?.name,
      validateInput: (v) => customError("name", v),
    });
    if (name === undefined) return;
    const command = await vscode.window.showInputBox({
      title: existing ? "Edit custom command (2/2)" : "New custom command (2/2)",
      prompt: `Shell command (one line). Runs in the ${TOOL.name} folder with the venv active.`,
      placeHolder: "e.g. ls -la build",
      value: existing?.command,
      validateInput: (v) => customError("command", v),
    });
    return command === undefined ? undefined : { name, command };
  }

  async function addCustom() {
    const result = await askCustom();
    if (!result) return;
    await store.addCustom(result.name, result.command);
    panel.refresh();
  }

  async function editCustom(node?: Node) {
    if (node?.kind !== "custom" || node.command.builtin) return;
    const result = await askCustom(node.command);
    if (!result) return;
    await store.updateCustom(node.command.id, result.name, result.command);
    panel.refresh();
  }

  async function deleteCustom(node?: Node) {
    if (node?.kind !== "custom" || node.command.builtin) return;
    const pick = await vscode.window.showWarningMessage(`Delete custom command "${node.command.name}"?`, { modal: true }, "Delete");
    if (pick !== "Delete") return;
    await store.removeCustom(node.command.id);
    panel.refresh();
  }

  // Terminals expose no selection API, so copy it via the clipboard (sentinel detects "nothing selected")
  // and put the clipboard back. The text goes to `bilbo analyse` through a file in the bilbo folder.
  async function analyseSelection() {
    const folder = await requireFolder();
    if (!folder) return;
    const previous = await vscode.env.clipboard.readText();
    const sentinel = `${TOOL.name}-no-selection-${Date.now()}`;
    await vscode.env.clipboard.writeText(sentinel);
    await vscode.commands.executeCommand("workbench.action.terminal.copySelection");
    const text = await vscode.env.clipboard.readText();
    await vscode.env.clipboard.writeText(previous);
    if (!text.trim() || text === sentinel) {
      vscode.window.showInformationMessage("Select some terminal text first.");
      return;
    }
    const file = path.join(folder, STATE_DIR_NAME, ANALYSE_INPUT_NAME);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, text);
    await runInTerminal(folder, [TOOL.commands.analyse, TOOL.flags.file, `${STATE_DIR_NAME}/${ANALYSE_INPUT_NAME}`]);
  }

  async function runPipeline() {
    const folder = await requireFolder();
    if (folder) await runChain(folder);
  }

  async function editPytestArgs() {
    const value = await vscode.window.showInputBox({
      title: "Extra pytest arguments",
      prompt: `Appended to \`${TOOL.name} ${TOOL.commands.test}\` (after ${TOOL.flags.marks}). Leave empty to clear.`,
      placeHolder: "-k dhcp -x -v   or   tests/knockoff_system/test_dhcp_pool.py",
      value: store.pytestArgs,
      validateInput: (v) => pytestArgsError(v),
    });
    if (value === undefined) return;
    await store.setPytestArgs(value);
    panel.refresh();
  }

  async function addMark() {
    const name = (
      await vscode.window.showInputBox({
        prompt: "Pytest mark name",
        placeHolder: "e.g. nightly",
        validateInput: (v) => (isValidMarkName(v.trim()) ? undefined : "Use letters, digits and '_' (not starting with a digit)"),
      })
    )?.trim();
    if (!name) return;
    await store.addMark(name);
    await store.setMarkChecked(name, true);
    panel.refresh();
  }

  context.subscriptions.push(
    status,
    runButton,
    treeView,
    vscode.window.registerWebviewViewProvider(DeviceView.viewType, deviceView),
    { dispose: () => { clearTimeout(testTimer); testWatcher?.dispose(); statusWatcher?.dispose(); headWatcher?.dispose(); } },
    vscode.window.onDidChangeWindowState((w) => { if (w.focused) void refreshDevice(); }),
    treeView.onDidChangeCheckboxState(async (e) => {
      for (const [node, state] of e.items) {
        const checked = state === vscode.TreeItemCheckboxState.Checked;
        if (node.kind === "mark") await store.setMarkChecked(node.name, checked);
        if (node.kind === "step") await store.setStepEnabled(node.step.id, checked);
        if (node.kind === "release") await store.setRelease(checked);
      }
      panel.refresh();
    }),
    vscode.commands.registerCommand("bilbo.setFolder", (uri?: vscode.Uri) => setFolder(uri)),
    vscode.commands.registerCommand("bilbo.setDevice", setDevice),
    vscode.commands.registerCommand("bilbo.openAllDevices", () => openLink(cardLinks(device).all, "")),
    vscode.commands.registerCommand("bilbo.openJira", () => {
      const ticket = ticketFromBranch(branch);
      return openLink(branchLinks({ branch, ticket }).jira, branch ? "No Jira ticket in the branch name (formats: src/branchLinks.ts)." : "No git branch.");
    }),
    vscode.commands.registerCommand("bilbo.openBitbucketBranch", () =>
      openLink(branchLinks({ branch }).branch, "No git branch."),
    ),
    vscode.commands.registerCommand("bilbo.openBitbucketPr", () => openLink(branchLinks({ branch }).pr, "No git branch.")),
    vscode.commands.registerCommand("bilbo.openThisDevice", () =>
      openLink(
        cardLinks(device).device,
        device ? `No id mapped for "${device}" in src/deviceLinks.ts.` : "Choose a device first.",
      ),
    ),
    vscode.commands.registerCommand("bilbo.runTests", runTests),
    vscode.commands.registerCommand("bilbo.runPipeline", runPipeline),
    vscode.commands.registerCommand("bilbo.runStep", runStep),
    vscode.commands.registerCommand("bilbo.runCustom", runCustom),
    vscode.commands.registerCommand("bilbo.addCustom", addCustom),
    vscode.commands.registerCommand("bilbo.editCustom", editCustom),
    vscode.commands.registerCommand("bilbo.deleteCustom", deleteCustom),
    vscode.commands.registerCommand("bilbo.analyseSelection", analyseSelection),
    vscode.commands.registerCommand("bilbo.openRepl", async () => {
      const folder = await requireFolder();
      if (folder) await runInTerminal(folder, [TOOL.commands.repl]);
    }),
    vscode.commands.registerCommand("bilbo.refresh", () => refreshDevice()),
    vscode.commands.registerCommand("bilbo.clearSteps", async () => {
      await store.clearSteps();
      panel.refresh();
    }),
    vscode.commands.registerCommand("bilbo.addMark", addMark),
    vscode.commands.registerCommand("bilbo.editPytestArgs", editPytestArgs),
    vscode.commands.registerCommand("bilbo.removeMark", async (node: Node) => {
      if (node.kind !== "mark") return;
      await store.removeMark(node.name);
      panel.refresh();
    }),
    vscode.commands.registerCommand("bilbo.showTerminal", () => {
      const folder = store.folder;
      if (folder) getTerminal(folder).show();
    }),
  );

  watchStatus();
  void refreshDevice().then(watchBranch);
}

export function deactivate() {}
