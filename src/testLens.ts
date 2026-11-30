import * as vscode from "vscode";
import { findTests, isTestFile } from "./core";
import { TOOL } from "./constants";

/** A "run the chain with -k <test>" lens above each test definition in the tool's test files. */
export class TestLens implements vscode.CodeLensProvider {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeCodeLenses = this.changed.event;

  constructor(
    private readonly folder: () => string | undefined,
    private readonly enabled: () => boolean,
  ) {}

  refresh() {
    this.changed.fire();
  }

  provideCodeLenses(doc: vscode.TextDocument): vscode.CodeLens[] {
    const folder = this.folder();
    if (!this.enabled() || !folder || !isTestFile(folder, doc.uri.fsPath)) return [];
    return findTests(doc.getText()).map(
      (t) =>
        new vscode.CodeLens(new vscode.Range(t.line, 0, t.line, 0), {
          title: `$(play) Run ${TOOL.label} test -k ${t.name}`,
          tooltip: "Runs the ticked commands with only this test",
          command: "bilbo.runTestByName",
          arguments: [doc.uri, t.name],
        }),
    );
  }
}
