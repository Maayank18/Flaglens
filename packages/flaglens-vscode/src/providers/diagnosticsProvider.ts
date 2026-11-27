import * as vscode from 'vscode';
import { isSupportedFlagFile, scanDocumentText } from '../ast/scanner.js';
import { FlagStore } from '../state/flagStore.js';

export const GHOST_FLAG_CODE = 'flaglens.ghostFlag';

export class FlagDiagnosticsProvider implements vscode.Disposable {
  private readonly collection: vscode.DiagnosticCollection;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(private readonly store: FlagStore) {
    this.collection = vscode.languages.createDiagnosticCollection('flaglens');

    this.disposables.push(
      this.collection,
      this.store.onDidChange(() => this.refreshAllOpenDocuments()),
      vscode.workspace.onDidOpenTextDocument((doc) => this.updateDiagnostics(doc)),
      vscode.workspace.onDidChangeTextDocument((e) => this.updateDiagnostics(e.document)),
      vscode.workspace.onDidSaveTextDocument((doc) => {
        this.store.updateDocumentReferences(doc);
        this.updateDiagnostics(doc);
      }),
      vscode.workspace.onDidCloseTextDocument((doc) => this.collection.delete(doc.uri))
    );
  }

  refreshAllOpenDocuments(): void {
    for (const doc of vscode.workspace.textDocuments) {
      this.updateDiagnostics(doc);
    }
  }

  updateDiagnostics(document: vscode.TextDocument): void {
    if (!isSupportedFlagFile(document.fileName)) {
      return;
    }

    if (!this.store.isConnected()) {
      this.collection.delete(document.uri);
      return;
    }

    const projectName = this.store.getConfig()?.projectName ?? 'Flagsmith';
    const refs = scanDocumentText(document.getText(), document.fileName);
    const diagnostics: vscode.Diagnostic[] = [];

    for (const ref of refs) {
      if (this.store.getFlag(ref.key)) {
        continue;
      }

      const startPos = document.positionAt(ref.keyStart);
      const endPos = document.positionAt(ref.keyEnd);
      const range = new vscode.Range(startPos, endPos);

      const diag = new vscode.Diagnostic(
        range,
        `FlagLens: Ghost flag "${ref.key}" does not exist in Flagsmith project "${projectName}".`,
        vscode.DiagnosticSeverity.Warning
      );
      diag.source = 'FlagLens';
      diag.code = GHOST_FLAG_CODE;
      diagnostics.push(diag);
    }

    this.collection.set(document.uri, diagnostics);
  }

  dispose(): void {
    for (const d of this.disposables) {
      d.dispose();
    }
  }
}
