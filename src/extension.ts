import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import * as path from "node:path";
import * as vscode from "vscode";
import { toolExecutable, buildChain, singleCommand, chainWarnings, modifierCommands, runButtonTooltip, isValidDeviceName, listTestFiles, listTestFolders, isValidMarkName, pytestArgsError, shiftStep, testArgsForPaths, STEPS, type ChainContext } from "./core";
import { addable, CUSTOM, entryOf, mapValues, paramDef, valueError } from "./params";
import { currentBranch, gitHeadPath } from "./runner";
import { readDeviceInfo, setDeviceArgs } from "./toolAdapter";
import { customError, type CustomCommand } from "./custom";
import { planTransfer } from "./transfer";
import { profileCommandId, profileId, profileLaunch } from "./terminalProfiles";
import { presetNameError } from "./presets";
import { expandVariables, variableHelp, variableLines } from "./variables";
import { getTerminal, runInTerminal, runShellInNewTerminal, runShellInTerminal, runToolInNewTerminal, terminalMode, trackTerminals } from "./terminal";
import { Store } from "./store";
import { branchLinks, ticketFromBranch } from "./branchLinks";
import { ANALYSE_INPUT_NAME, RUN_BUTTON_TEXT, SETTINGS, STATE_DIR_NAME, STATUS_FILE_NAME, TERMINAL_PROFILES, TESTING_DIR, TOOL, type ParamDef, type StepId, type TerminalProfileDef } from "./constants";
import { cardLinks, deviceUrl, isWebUrl } from "./deviceLinks";
import { statusTooltip, STATUS_COMMANDS } from "./statusTooltip";
import { DeviceView } from "./deviceView";
import { DevicesProvider, type DeviceNode } from "./devicesView";
import { clampHistorySize, entryCommandLine, type HistoryEntry } from "./history";
import { TestLens } from "./testLens";
import { PanelProvider, StepDragController, type Node } from "./views";

const ADD_DEVICE = "$(add) Add new device…";

export function activate(context: vscode.ExtensionContext) {
  // ---- settings (VS Code Settings UI, "Bilbo") ----
  const store = new Store(context.globalState);
  const panel = new PanelProvider(store);
  const devicesProvider = new DevicesProvider(store);
  const historyMax = () =>
    clampHistorySize(
      vscode.workspace.getConfiguration().get(SETTINGS.historySize.key),
      SETTINGS.historySize.default,
      SETTINGS.historySize.max,
    );
  const testHistoryMax = () =>
    clampHistorySize(vscode.workspace.getConfiguration().get(SETTINGS.testHistorySize.key), SETTINGS.testHistorySize.default, SETTINGS.testHistorySize.max);
  const terminalModeSetting = () => terminalMode(vscode.workspace.getConfiguration().get(SETTINGS.terminalMode.key));
  const lensEnabled = () => vscode.workspace.getConfiguration().get<boolean>(SETTINGS.testCodeLens.key, SETTINGS.testCodeLens.default);
  const testLens = new TestLens(() => store.folder, lensEnabled);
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
    const chain = buildChain(store.steps, store.chainContext);
    runButton.tooltip = runButtonTooltip(chain, chainWarnings(store.steps, store.order));
  };
  panel.onDidChangeTreeData(updateRunButton);
  updateRunButton();

  const treeView = vscode.window.createTreeView("bilbo.panel", {
    treeDataProvider: panel,
    manageCheckboxStateManually: true,
    dragAndDropController: new StepDragController(store, () => panel.refresh()),
  });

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
      status.command = "bilbo.setFolder";
    } else {
      // bilbo writes this file whenever the device is set; a missing file just means "not set yet".
      const info = await readDeviceInfo(folder);
      device = info.device;
      firmware = info.firmware;
      branch = await currentBranch(folder);
      status.text = `$(chip) ${device ?? "no device"}${firmware ? ` · fw ${firmware}` : ""}`;
      status.command = "bilbo.setDevice";
    }
    const ticket = ticketFromBranch(branch);
    devicesProvider.current = device;
    devicesProvider.refresh();
    testLens.refresh();
    const card = {
      folderSet: !!folder,
      folder,
      device,
      firmware,
      branch,
      ticket,
      links: { ...cardLinks(device), ...branchLinks({ branch, ticket }) },
    };
    deviceView.update(card);
    // The hover card for the status bar item: rich text whose links run the same commands as the Status card.
    const tooltip = new vscode.MarkdownString(statusTooltip(card), true);
    tooltip.isTrusted = { enabledCommands: [...STATUS_COMMANDS] };
    status.tooltip = tooltip;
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
    // Ticked modifiers (skip-jenkins, skip-jeff, ...) run first, in the same call, then the device is set.
    // It runs in the terminal so its output is visible; the status file watcher updates the card when it finishes.
    await run(folder, setDeviceArgs(chosen, modifierCommands(store.steps)));
  }

  /** Runs a tool invocation in the terminal and remembers it in the history. */
  async function run(folder: string, args: string[], label: string = args.join(" ")) {
    await store.recordRun({ label, args, at: Date.now() }, historyMax());
    panel.refresh();
    await runInTerminal(folder, args, terminalModeSetting());
  }

  /** Runs a raw shell line (custom command, verbatim tool) and remembers it. */
  async function runShell(folder: string, line: string, label: string) {
    await store.recordRun({ label, line, at: Date.now() }, historyMax());
    panel.refresh();
    await runShellInTerminal(folder, line, terminalModeSetting());
  }

  /** Replaces {device}, {firmware}, ... in `text`; shows why and returns undefined when that isn't possible. */
  function expand(text: string): string | undefined {
    const { text: out, error } = expandVariables(text, {
      device,
      firmware,
      branch,
      ticket: ticketFromBranch(branch),
      folder: store.folder,
    });
    if (error) vscode.window.showErrorMessage(`Not running: ${error}`);
    return error ? undefined : out;
  }

  /**
   * A text box like showInputBox, with an info button whose tooltip lists the variables one per line
   * (the prompt itself is a single wrapped line, so a list can't go there).
   */
  function askInput(o: { title: string; prompt: string; placeholder?: string; value?: string; validate?: (v: string) => string | undefined }): Promise<string | undefined> {
    return new Promise((resolve) => {
      const box = vscode.window.createInputBox();
      box.title = o.title;
      box.prompt = `${o.prompt} Variables: ${variableHelp()} (hover the ⓘ above for what they are)`;
      box.placeholder = o.placeholder;
      box.value = o.value ?? "";
      box.ignoreFocusOut = true;
      box.buttons = [{ iconPath: new vscode.ThemeIcon("info"), tooltip: variableLines() }];
      let done = false;
      const finish = (value?: string) => {
        if (done) return;
        done = true;
        box.dispose();
        resolve(value);
      };
      box.onDidChangeValue((v) => void (box.validationMessage = o.validate?.(v)));
      box.onDidAccept(() => {
        const error = o.validate?.(box.value);
        if (error) box.validationMessage = error;
        else finish(box.value);
      });
      box.onDidHide(() => finish());
      box.show();
    });
  }

  /** Asks for a param's value, suggesting `current`, then what was saved last time, then the declared default. */
  function askValue(step: StepId, id: string, def: ParamDef, current?: string, allowEmpty = false): Promise<string | undefined> {
    return askInput({
      title: `${step}: ${def.label}`,
      prompt: `${def.prompt ?? def.description}.${allowEmpty ? " Leave empty to clear." : ""}`,
      placeholder: def.placeholder,
      value: current ?? store.savedValue(step, id) ?? def.default,
      validate: (v) => (allowEmpty && !v.trim() ? undefined : valueError(def, v)),
    });
  }

  /**
   * What the chain is built from, ready to run: params that ask every time are asked, then the
   * variables in every value of the commands in `ids` are filled in. Undefined if cancelled or a
   * value can't be used (the reason is shown).
   */
  async function prepareContext(ids: readonly StepId[], extraArgs: string[] = []): Promise<ChainContext | undefined> {
    // Required params with no value yet, and params that ask every time, are asked now.
    for (const id of ids) {
      for (const p of STEPS.find((s) => s.id === id)?.params ?? []) {
        const def = paramDef(p.id);
        if (!def || def.kind === "flag") continue;
        const found = entryOf(store.params, id, p.id);
        if (!((def.required && !found?.entry.value?.trim()) || (def.askEachRun && found))) continue;
        const value = await askValue(id, p.id, def, found?.entry.value);
        if (value === undefined) return undefined;
        if (found) await store.setParamValue(id, found.index, value);
        else await store.addParam(id, { id: p.id, value: value.trim() });
      }
    }
    panel.refresh();
    const used = Object.fromEntries(ids.map((id) => [id, store.entriesOf(id)]));
    const params = mapValues(used, expand);
    if (!params) return undefined;
    for (const list of Object.values(params)) {
      for (const e of list ?? []) {
        const error = paramDef(e.id)?.kind === "raw" && e.value ? pytestArgsError(e.value) : undefined;
        if (error) {
          vscode.window.showErrorMessage(`Not running: ${error}.`);
          return undefined;
        }
      }
    }
    return { ...store.chainContext, params, extraArgs };
  }

  /** Builds and sends the chain for the checked commands; `files` (relative to testing/) go to the command that takes files. */
  async function runChain(folder: string, files: string[] = [], extraArgs: string[] = [], testName?: string) {
    // Running files always includes the command that takes them, even if it isn't ticked.
    const filesStep = STEPS.find((s) => s.files);
    const enabled = files.length && filesStep ? [...new Set([...store.steps, filesStep.id])] : store.steps;
    const ctx = await prepareContext(enabled, extraArgs);
    if (!ctx) return;
    const chain = buildChain(enabled, ctx, files);
    if (!chain.length) {
      vscode.window.showInformationMessage("Check at least one command under “Commands” first.");
      return;
    }
    const [warning] = chainWarnings(enabled, store.order);
    if (warning) {
      vscode.window.showWarningMessage(`Not running: ${warning}.`);
      return;
    }
    await run(folder, chain);
    // Test files, folders and single tests are remembered so they can be pinned and run again.
    if (files.length) {
      await store.recordTestRun({ paths: files, name: testName }, testHistoryMax());
      panel.refresh();
    }
  }

  /** Launch options for a terminal profile: the folder, and the modifiers ticked right now. Undefined if no folder is set. */
  async function profileOptions(def: TerminalProfileDef): Promise<vscode.TerminalOptions | undefined> {
    const folder = await requireFolder();
    if (!folder) return undefined;
    const { name, shellPath, shellArgs, cwd, env } = profileLaunch(def, folder, modifierCommands(store.steps), vscode.env.shell || undefined);
    // return { name, shellPath, shellArgs, cwd, env, iconPath: new vscode.ThemeIcon(def.icon) };
    return { name, shellPath, shellArgs, cwd, env, iconPath: {
        light: vscode.Uri.joinPath(context.extensionUri, "media", "run-light.svg"),
        dark: vscode.Uri.joinPath(context.extensionUri, "media", "run-dark.svg"),
      },
    };
  }

  // One dropdown entry (the + next to the terminal tabs) and one command per TERMINAL_PROFILES entry.
  const profileRegistrations = TERMINAL_PROFILES.flatMap((def) => [
    vscode.window.registerTerminalProfileProvider(profileId(def), {
      async provideTerminalProfile() {
        const options = await profileOptions(def);
        return options && new vscode.TerminalProfile(options);
      },
    }),
    vscode.commands.registerCommand(profileCommandId(def), async () => {
      const options = await profileOptions(def);
      if (options) vscode.window.createTerminal(options).show();
    }),
  ]);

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
    if (node.step.transfer) {
      const picker = vscode.workspace.getConfiguration().get<boolean>(SETTINGS.remotePicker.key, SETTINGS.remotePicker.default);
      const args = await planTransfer(node.step.transfer, folder, picker);
      if (args) await run(folder, args);
      return;
    }
    if (node.step.verbatim) {
      const line = expand(node.step.verbatim);
      if (line !== undefined) await runShell(folder, line, node.step.label);
      return;
    }
    const ctx = await prepareContext([node.step.id]);
    if (!ctx) return;
    const command = singleCommand(node.step.id, store.steps, ctx);
    if (command) await run(folder, command);
  }

  async function runCustom(node?: Node) {
    if (node?.kind !== "custom") return;
    const folder = await requireFolder();
    if (!folder) return;
    const c = node.command;
    const line = expand(c.command);
    if (line === undefined) return;
    if (c.confirm) {
      const pick = await vscode.window.showWarningMessage(c.confirm, { modal: true, detail: line }, "Run");
      if (pick !== "Run") return;
    }
    await runShell(folder, line, c.name);
  }

  async function askCustom(
    existing?: Pick<CustomCommand, "name" | "command">,
    verb: string = existing ? "Edit" : "New",
  ): Promise<{ name: string; command: string } | undefined> {
    const name = await vscode.window.showInputBox({
      title: `${verb} custom command (1/2)`,
      prompt: "Name shown in the view",
      value: existing?.name,
      validateInput: (v) => customError("name", v),
    });
    if (name === undefined) return;
    const command = await askInput({
      title: `${verb} custom command (2/2)`,
      prompt: `Shell command (one line). Runs in the ${TOOL.name} folder with the venv active.`,
      placeholder: "e.g. ls -la build",
      value: existing?.command,
      validate: (v) => customError("command", v),
    });
    return command === undefined ? undefined : { name, command };
  }

  async function addCustom() {
    const result = await askCustom();
    if (!result) return;
    await store.addCustom(result.name, result.command);
    panel.refresh();
  }

  async function savePreset() {
    const name = await vscode.window.showInputBox({
      title: "Save current setup as a preset",
      prompt: "Saves the ticked commands and modifiers, their order, marks, and all params (flags, values and extra arguments).",
      placeHolder: "e.g. nightly smoke",
      validateInput: (v) => presetNameError(v, store.presets),
    });
    if (name === undefined) return;
    await store.addPreset(name);
    panel.refresh();
  }

  async function loadPreset(node?: Node) {
    if (node?.kind !== "preset") return;
    const skipped = await store.applyState(node.preset);
    panel.refresh();
    if (skipped.length) vscode.window.showWarningMessage(`Loaded "${node.preset.name}". Marks that no longer exist were skipped: ${skipped.join(", ")}.`);
  }

  async function overwritePreset(node?: Node) {
    if (node?.kind !== "preset") return;
    const pick = await vscode.window.showWarningMessage(`Replace preset "${node.preset.name}" with the current setup?`, { modal: true }, "Replace");
    if (pick !== "Replace") return;
    await store.overwritePreset(node.preset.id);
    panel.refresh();
  }

  async function renamePreset(node?: Node) {
    if (node?.kind !== "preset") return;
    const name = await vscode.window.showInputBox({
      title: "Rename preset",
      value: node.preset.name,
      validateInput: (v) => presetNameError(v, store.presets, node.preset.id),
    });
    if (name === undefined) return;
    await store.renamePreset(node.preset.id, name);
    panel.refresh();
  }

  async function deletePreset(node?: Node) {
    if (node?.kind !== "preset") return;
    const pick = await vscode.window.showWarningMessage(`Delete preset "${node.preset.name}"?`, { modal: true }, "Delete");
    if (pick !== "Delete") return;
    await store.removePreset(node.preset.id);
    panel.refresh();
  }

  async function promoteHistory(node?: Node) {
    if (node?.kind !== "history") return;
    const result = await askCustom({ name: node.entry.label, command: entryCommandLine(node.entry) }, "Save history entry as");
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
    await runInTerminal(folder, [TOOL.commands.analyse, TOOL.flags.file, `${STATE_DIR_NAME}/${ANALYSE_INPUT_NAME}`], terminalModeSetting());
  }

  async function runHistory(node?: Node) {
    if (node?.kind !== "history") return;
    const folder = await requireFolder();
    if (!folder) return;
    const e: HistoryEntry = node.entry;
    if (e.args) await run(folder, e.args, e.label);
    else if (e.line) await runShell(folder, e.line, e.label);
  }

  /** Click on a remembered run: run the current chain on it again (it must still exist). */
  async function runTestRun(node?: Node) {
    if (node?.kind !== "testrun") return;
    const folder = await requireFolder();
    if (!folder) return;
    const { paths, name } = node.run;
    const missing = paths.filter((p) => !existsSync(path.join(folder, TESTING_DIR, p)));
    if (missing.length) {
      vscode.window.showWarningMessage(`Not running: ${missing.join(", ")} no longer exists under ${TESTING_DIR}/. Delete this entry.`);
      return;
    }
    await runChain(folder, paths, name ? ["-k", name] : [], name);
  }

  async function runTestByName(uri?: vscode.Uri, name?: string) {
    if (!uri || !name) return;
    const folder = await requireFolder();
    if (!folder) return;
    const { args } = testArgsForPaths(folder, [uri.fsPath]);
    // -k alone would match same-named tests in other files, so the file is passed too.
    await runChain(folder, args.slice(1), ["-k", name], name);
  }

  async function openDevicePage(node?: DeviceNode) {
    if (!node) return;
    await openLink(deviceUrl(node.name), `No id mapped for "${node.name}" in src/constants.ts.`);
  }

  async function selectPanels() {
    const cfg = vscode.workspace.getConfiguration();
    const panels = Object.values(SETTINGS.panels);
    const picked = await vscode.window.showQuickPick(
      panels.map((p) => ({ label: p.label, key: p.key, picked: cfg.get<boolean>(p.key, p.default) })),
      { title: `${TOOL.label}: choose the panels to show`, canPickMany: true },
    );
    if (!picked) return;
    const on = new Set(picked.map((p) => p.key));
    for (const p of panels) {
      if (on.has(p.key) !== cfg.get<boolean>(p.key, p.default)) {
        await cfg.update(p.key, on.has(p.key), vscode.ConfigurationTarget.Global);
      }
    }
  }

  async function runPipeline() {
    const folder = await requireFolder();
    if (folder) await runChain(folder);
  }

  async function runStepInNewTerminal(node?: Node) {
    if (node?.kind !== "step" || node.step.section !== "tool" || node.step.transfer) return;
    const folder = await requireFolder();
    if (!folder) return;
    if (node.step.verbatim) await runShellInNewTerminal(folder, node.step.label, node.step.verbatim);
    else await runToolInNewTerminal(folder, node.step.label, [...(node.step.command ?? [node.step.id])]);
  }

  /** The + on a command: pick one of its params (or a custom argument), ask for its value if it has one, switch it on. */
  async function addParam(node?: Node) {
    if (node?.kind !== "step") return;
    const step = node.step;
    const choices = addable(step, store.entriesOf(step.id));
    let id: string = CUSTOM;
    if (choices.length) {
      const picked = await vscode.window.showQuickPick(
        [
          ...choices.map(({ id, def }) => ({
            label: `$(${def.icon}) ${def.label}`,
            description: def.kind === "flag" ? def.flag : def.kind === "value" ? `${def.flag ?? ""} <value>`.trim() : "",
            detail: def.description,
            id,
          })),
          { label: "", kind: vscode.QuickPickItemKind.Separator, id: "" },
          { label: "$(add) Custom argument…", detail: "Any arguments, typed as you would on the command line", id: CUSTOM },
        ],
        { title: `Add an argument to ${step.label}`, matchOnDetail: true },
      );
      if (!picked) return;
      id = picked.id;
    }
    const def = paramDef(id)!;
    if (def.kind === "flag") await store.addParam(step.id, { id });
    else {
      // A custom argument has no saved value to suggest: it is a new thing each time.
      const value = id === CUSTOM ? await askValue(step.id, id, def, "") : await askValue(step.id, id, def);
      if (value === undefined) return;
      await store.addParam(step.id, { id, value: value.trim() });
    }
    panel.refresh();
  }

  /** Click on a param row: change its value (a pinned one that is off gets switched on; emptying a pinned one switches it off). */
  async function editParam(node?: Node) {
    if (node?.kind !== "param") return;
    const def = paramDef(node.id);
    if (!def || def.kind === "flag") return;
    const value = await askValue(node.step, node.id, def, node.entry?.value ?? (node.id === CUSTOM ? "" : undefined), node.pinned && !def.required);
    if (value === undefined) return;
    if (node.index !== undefined) {
      if (value.trim()) await store.setParamValue(node.step, node.index, value);
      else await store.removeParam(node.step, node.index);
    } else if (value.trim()) {
      await store.addParam(node.step, { id: node.id, value: value.trim() });
    }
    panel.refresh();
  }

  async function removeParam(node?: Node) {
    if (node?.kind !== "param" || node.index === undefined) return;
    await store.removeParam(node.step, node.index);
    panel.refresh();
  }

  async function shift(node: Node | undefined, delta: -1 | 1) {
    if (node?.kind !== "step") return;
    await store.setOrder(shiftStep(store.order, node.step.id, delta));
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
    trackTerminals(),
    ...profileRegistrations,
    vscode.window.registerWebviewViewProvider(DeviceView.viewType, deviceView),
    { dispose: () => { clearTimeout(testTimer); testWatcher?.dispose(); statusWatcher?.dispose(); headWatcher?.dispose(); } },
    vscode.window.onDidChangeWindowState((w) => { if (w.focused) void refreshDevice(); }),
    treeView.onDidChangeCheckboxState(async (e) => {
      for (const [node, state] of e.items) {
        const checked = state === vscode.TreeItemCheckboxState.Checked;
        if (node.kind === "mark") await store.setMarkChecked(node.name, checked);
        if (node.kind === "step") await store.setStepEnabled(node.step.id, checked);
        if (node.kind === "param" && node.pinned) {
          if (checked && node.index === undefined) await store.addParam(node.step, { id: node.id });
          if (!checked && node.index !== undefined) await store.removeParam(node.step, node.index);
        }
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
    vscode.commands.registerCommand("bilbo.runHistory", runHistory),
    vscode.commands.registerCommand("bilbo.promoteHistory", promoteHistory),
    vscode.commands.registerCommand("bilbo.savePreset", savePreset),
    vscode.commands.registerCommand("bilbo.loadPreset", loadPreset),
    vscode.commands.registerCommand("bilbo.overwritePreset", overwritePreset),
    vscode.commands.registerCommand("bilbo.renamePreset", renamePreset),
    vscode.commands.registerCommand("bilbo.deletePreset", deletePreset),
    vscode.commands.registerCommand("bilbo.clearHistory", async () => {
      await store.clearHistory();
      panel.refresh();
    }),
    vscode.commands.registerCommand("bilbo.runTestByName", runTestByName),
    vscode.commands.registerCommand("bilbo.runTestRun", runTestRun),
    vscode.commands.registerCommand("bilbo.pinTestRun", async (node?: Node) => {
      if (node?.kind !== "testrun") return;
      await store.pinTestRun(node.run.id, true);
      panel.refresh();
    }),
    vscode.commands.registerCommand("bilbo.unpinTestRun", async (node?: Node) => {
      if (node?.kind !== "testrun") return;
      await store.pinTestRun(node.run.id, false);
      panel.refresh();
    }),
    vscode.commands.registerCommand("bilbo.deleteTestRun", async (node?: Node) => {
      if (node?.kind !== "testrun") return;
      await store.removeTestRun(node.run.id);
      panel.refresh();
    }),
    vscode.commands.registerCommand("bilbo.clearTestRuns", async () => {
      await store.clearTestRuns();
      panel.refresh();
    }),
    vscode.commands.registerCommand("bilbo.openDevicePage", openDevicePage),
    vscode.window.registerTreeDataProvider("bilbo.devices", devicesProvider),
    vscode.languages.registerCodeLensProvider({ language: "python" }, testLens),
    vscode.workspace.onDidChangeConfiguration(async (ev) => {
      if (ev.affectsConfiguration(SETTINGS.historySize.key)) {
        await store.trimHistory(historyMax());
        panel.refresh();
      }
      if (ev.affectsConfiguration(SETTINGS.testHistorySize.key)) {
        await store.trimTestRuns(testHistoryMax());
        panel.refresh();
      }
      if (ev.affectsConfiguration(SETTINGS.testCodeLens.key)) testLens.refresh();
    }),
    vscode.commands.registerCommand("bilbo.runCustom", runCustom),
    vscode.commands.registerCommand("bilbo.addCustom", addCustom),
    vscode.commands.registerCommand("bilbo.editCustom", editCustom),
    vscode.commands.registerCommand("bilbo.deleteCustom", deleteCustom),
    vscode.commands.registerCommand("bilbo.analyseSelection", analyseSelection),
    vscode.commands.registerCommand("bilbo.openRepl", async () => {
      const folder = await requireFolder();
      if (folder) await run(folder, [TOOL.commands.repl]);
    }),
    vscode.commands.registerCommand("bilbo.refresh", () => refreshDevice()),
    vscode.commands.registerCommand("bilbo.clearSteps", async () => {
      await store.clearSteps();
      panel.refresh();
    }),
    vscode.commands.registerCommand("bilbo.addMark", addMark),
    vscode.commands.registerCommand("bilbo.addParam", addParam),
    vscode.commands.registerCommand("bilbo.editParam", editParam),
    vscode.commands.registerCommand("bilbo.removeParam", removeParam),
    vscode.commands.registerCommand("bilbo.moveStepUp", (node?: Node) => shift(node, -1)),
    vscode.commands.registerCommand("bilbo.moveStepDown", (node?: Node) => shift(node, 1)),
    vscode.commands.registerCommand("bilbo.resetOrder", async () => {
      await store.setOrder([]);
      panel.refresh();
    }),
    vscode.commands.registerCommand("bilbo.runStepNewTerminal", runStepInNewTerminal),
    vscode.commands.registerCommand("bilbo.selectPanels", selectPanels),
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
