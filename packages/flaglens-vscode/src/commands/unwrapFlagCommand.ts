import * as vscode from 'vscode';
import { computeUnwrapEdits } from '../ast/unwrapFlag.js';

export async function unwrapFlagCommand(
  uriArg?: vscode.Uri,
  flagKeyArg?: string,
  keepEnabled = true,
  targetLine?: number
): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  const targetUri = uriArg ?? editor?.document.uri;
  if (!targetUri) {
    vscode.window.showWarningMessage('Open a JS/TS/JSX/TSX file to unwrap a stale flag.');
    return;
  }

  const document = await vscode.workspace.openTextDocument(targetUri);
  let flagKey = flagKeyArg;
  if (!flagKey) {
    flagKey = (
      await vscode.window.showInputBox({
        prompt: 'Enter the stale Flagsmith flag key to unwrap in this file',
        placeHolder: 'legacy_holiday_banner',
      })
    )?.trim();
  }
  if (!flagKey) return;

  const edits = computeUnwrapEdits(document.getText(), flagKey, {
    fileName: document.fileName,
    keepEnabled,
    targetLine,
  });

  if (edits.length === 0) {
    vscode.window.showInformationMessage(
      `FlagLens: No unwrappable if/else, ternary, or JSX && expressions found for "${flagKey}".`
    );
    return;
  }

  const wsEdit = new vscode.WorkspaceEdit();
  for (const item of edits) {
    const startPos = document.positionAt(item.start);
    const endPos = document.positionAt(item.end);
    wsEdit.replace(targetUri, new vscode.Range(startPos, endPos), item.replacement, {
      needsConfirmation: true,
      label: item.description,
    });
  }

  const applied = await vscode.workspace.applyEdit(wsEdit);
  if (applied) {
    vscode.window.showInformationMessage(
      `FlagLens: Unwrapped ${edits.length} "${flagKey}" guard(s). Press Ctrl+Z to undo.`
    );
  }
}
