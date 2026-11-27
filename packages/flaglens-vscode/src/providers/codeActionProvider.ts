import * as vscode from 'vscode';
import { isSupportedFlagFile, scanDocumentText } from '../ast/scanner.js';
import { computeUnwrapEdits } from '../ast/unwrapFlag.js';
import { FlagStore } from '../state/flagStore.js';
import { GHOST_FLAG_CODE } from './diagnosticsProvider.js';

export class FlagCodeActionProvider implements vscode.CodeActionProvider {
  static readonly providedCodeActionKinds = [vscode.CodeActionKind.QuickFix];

  constructor(private readonly store: FlagStore) {}

  provideCodeActions(
    document: vscode.TextDocument,
    range: vscode.Range | vscode.Selection,
    context: vscode.CodeActionContext
  ): vscode.CodeAction[] {
    if (!isSupportedFlagFile(document.fileName)) {
      return [];
    }

    const actions: vscode.CodeAction[] = [];
    const seenCreate = new Set<string>();

    // 1. Quick-Fix for Ghost Flag diagnostics
    for (const diag of context.diagnostics) {
      if (diag.code !== GHOST_FLAG_CODE) continue;
      const rawText = document.getText(diag.range);
      const flagKey = rawText.replace(/^['"`]|['"`]$/g, '').trim();
      if (!flagKey || seenCreate.has(flagKey)) continue;
      seenCreate.add(flagKey);

      const action = new vscode.CodeAction(
        `FlagLens: Create '${flagKey}' in Flagsmith`,
        vscode.CodeActionKind.QuickFix
      );
      action.isPreferred = true;
      action.diagnostics = [diag];
      action.command = {
        command: 'flaglens.createFlag',
        title: `Create '${flagKey}' in Flagsmith`,
        arguments: [flagKey],
      };
      actions.push(action);
    }

    // 2. Quick-Fix to Unwrap Stale / Existing Flags via TypeScript AST
    if (!document.fileName.toLowerCase().endsWith('.py')) {
      const text = document.getText();
      const refs = scanDocumentText(text, document.fileName);
      const cursorLine = range.start.line;
      const matchingRefs = refs.filter((r) => r.line === cursorLine);
      const seenUnwrap = new Set<string>();

      for (const ref of matchingRefs) {
        if (seenUnwrap.has(ref.key)) continue;
        seenUnwrap.add(ref.key);

        const editsKeep = computeUnwrapEdits(text, ref.key, {
          fileName: document.fileName,
          keepEnabled: true,
          targetLine: cursorLine,
        });

        if (editsKeep.length > 0) {
          const serverFlag = this.store.getFlag(ref.key);
          const unwrapKeep = new vscode.CodeAction(
            `FlagLens: Unwrap flag '${ref.key}' (keep enabled branch)`,
            vscode.CodeActionKind.QuickFix
          );
          unwrapKeep.isPreferred = Boolean(serverFlag?.allEnabled);
          unwrapKeep.command = {
            command: 'flaglens.unwrapFlag',
            title: `Unwrap flag '${ref.key}' (keep enabled branch)`,
            arguments: [document.uri, ref.key, true, cursorLine],
          };
          actions.push(unwrapKeep);

          const unwrapDrop = new vscode.CodeAction(
            `FlagLens: Unwrap flag '${ref.key}' (keep disabled branch)`,
            vscode.CodeActionKind.QuickFix
          );
          unwrapDrop.command = {
            command: 'flaglens.unwrapFlag',
            title: `Unwrap flag '${ref.key}' (keep disabled branch)`,
            arguments: [document.uri, ref.key, false, cursorLine],
          };
          actions.push(unwrapDrop);
        }
      }
    }

    return actions;
  }
}
