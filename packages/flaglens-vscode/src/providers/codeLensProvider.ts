import * as vscode from 'vscode';
import { EnrichedFlag } from '../api/types.js';
import { isSupportedFlagFile, scanDocumentText } from '../ast/scanner.js';
import { computeUnwrapEdits } from '../ast/unwrapFlag.js';
import { FlagStore } from '../state/flagStore.js';

function shortEnvLabel(name: string): string {
  if (name.toLowerCase().startsWith('dev')) return 'Dev';
  if (name.toLowerCase().startsWith('prod')) return 'Prod';
  return name;
}

function formatFlagBadge(flag: EnrichedFlag): string {
  const envNames = Object.keys(flag.environments).sort((a, b) => {
    if (a.toLowerCase().startsWith('dev')) return -1;
    if (b.toLowerCase().startsWith('dev')) return 1;
    return a.localeCompare(b);
  });

  const parts = envNames.map((envName) => {
    const summary = flag.environments[envName];
    const enabled = Boolean(summary.defaultState?.enabled);
    const dot = enabled ? '●' : '○';
    const label = shortEnvLabel(envName);
    const state = enabled ? 'ON' : 'OFF';

    let extra = '';
    if (flag.feature.type === 'MULTIVARIATE' && summary.mvAllocations.length > 0 && enabled) {
      const pcts = summary.mvAllocations.map((m) => m.percentage).join('/');
      extra = ` [${pcts}]`;
    } else if (summary.segmentOverrides.length > 0) {
      extra = ` (+${summary.segmentOverrides.length} seg)`;
    } else if (
      summary.defaultState?.feature_state_value !== null &&
      summary.defaultState?.feature_state_value !== undefined &&
      String(summary.defaultState.feature_state_value).length > 0
    ) {
      const val = String(summary.defaultState.feature_state_value);
      const clipped = val.length > 14 ? `${val.slice(0, 11)}...` : val;
      extra = `="${clipped}"`;
    }

    return `${dot} ${label} ${state}${extra}`;
  });

  return parts.join(' | ');
}

export class FlagCodeLensProvider implements vscode.CodeLensProvider {
  private readonly _onDidChangeCodeLenses = new vscode.EventEmitter<void>();
  readonly onDidChangeCodeLenses = this._onDidChangeCodeLenses.event;

  constructor(private readonly store: FlagStore) {
    this.store.onDidChange(() => {
      this._onDidChangeCodeLenses.fire();
    });
  }

  provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
    if (!isSupportedFlagFile(document.fileName)) {
      return [];
    }

    const text = document.getText();
    const refs = scanDocumentText(text, document.fileName);
    const lenses: vscode.CodeLens[] = [];
    const seenLineKey = new Set<string>();
    const defaultEnv = this.store.getConfig()?.defaultEnvironment ?? 'Development';
    const connected = this.store.isConnected();

    for (const ref of refs) {
      const dedupKey = `${ref.line}:${ref.key}`;
      if (seenLineKey.has(dedupKey)) continue;
      seenLineKey.add(dedupKey);

      const range = new vscode.Range(ref.line, 0, ref.line, 0);
      const flag = this.store.getFlag(ref.key);

      if (!connected) {
        lenses.push(
          new vscode.CodeLens(range, {
            title: `$(debug-disconnect) FlagLens: Offline (${ref.key})`,
            command: 'flaglens.refresh',
            tooltip: this.store.getLastError() ?? 'Click to reconnect to Flagsmith',
          })
        );
        continue;
      }

      if (!flag) {
        lenses.push(
          new vscode.CodeLens(range, {
            title: `$(warning) Ghost Flag "${ref.key}" — Create in Flagsmith`,
            command: 'flaglens.createFlag',
            arguments: [ref.key],
            tooltip: `Create "${ref.key}" in Flagsmith project`,
          })
        );
        continue;
      }

      // Primary status badge + toggle default env
      const badge = formatFlagBadge(flag);
      lenses.push(
        new vscode.CodeLens(range, {
          title: `${badge} · Toggle ${shortEnvLabel(defaultEnv)}`,
          command: 'flaglens.toggleFlag',
          arguments: [flag.feature.name, defaultEnv],
          tooltip: `Click to toggle "${flag.feature.name}" in ${defaultEnv}`,
        })
      );

      // Simulate in Identity Simulator
      lenses.push(
        new vscode.CodeLens(range, {
          title: '$(beaker) Simulate',
          command: 'flaglens.simulateFlag',
          arguments: [flag.feature.name],
          tooltip: `Test "${flag.feature.name}" in the Transient Identity Simulator`,
        })
      );

      // Unwrap Stale Flag when enabled across all environments AND AST unwrapper matches this line
      if (flag.allEnabled && !document.fileName.toLowerCase().endsWith('.py')) {
        const unwrapEdits = computeUnwrapEdits(text, flag.feature.name, {
          fileName: document.fileName,
          keepEnabled: true,
          targetLine: ref.line,
        });
        if (unwrapEdits.length > 0) {
          lenses.push(
            new vscode.CodeLens(range, {
              title: '$(wand) Unwrap',
              command: 'flaglens.unwrapFlag',
              arguments: [document.uri, flag.feature.name, true, ref.line],
              tooltip: `"${flag.feature.name}" is ON in all environments. Click to unwrap via AST.`,
            })
          );
        }
      }
    }

    return lenses;
  }
}
