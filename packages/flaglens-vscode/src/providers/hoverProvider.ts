import * as vscode from 'vscode';
import { isSupportedFlagFile, scanDocumentText } from '../ast/scanner.js';
import { FlagStore } from '../state/flagStore.js';

export class FlagHoverProvider implements vscode.HoverProvider {
  constructor(private readonly store: FlagStore) {}

  provideHover(
    document: vscode.TextDocument,
    position: vscode.Position
  ): vscode.Hover | undefined {
    if (!isSupportedFlagFile(document.fileName)) {
      return undefined;
    }

    const offset = document.offsetAt(position);
    const refs = scanDocumentText(document.getText(), document.fileName);
    const hit = refs.find((r) => offset >= r.keyStart && offset <= r.keyEnd);
    if (!hit) {
      return undefined;
    }

    const flag = this.store.getFlag(hit.key);
    const md = new vscode.MarkdownString(undefined, true);
    md.isTrusted = true;

    if (!flag) {
      md.appendMarkdown(`### $(warning) Ghost Flag: \`${hit.key}\`\n\n`);
      if (this.store.isConnected()) {
        md.appendMarkdown(
          `This flag does not exist in Flagsmith project **${this.store.getConfig()?.projectName ?? ''}**.\n\n`
        );
        const args = encodeURIComponent(JSON.stringify([hit.key]));
        md.appendMarkdown(
          `[$(add) Create '${hit.key}' in Flagsmith](command:flaglens.createFlag?${args})`
        );
      } else {
        md.appendMarkdown(
          `FlagLens is disconnected: ${this.store.getLastError() ?? 'Run npm run stack:up'}`
        );
      }
      return new vscode.Hover(md);
    }

    md.appendMarkdown(
      `### $(flag) \`${flag.feature.name}\` · \`${flag.feature.type}\`\n\n`
    );
    if (flag.feature.description) {
      md.appendMarkdown(`${flag.feature.description}\n\n`);
    }

    md.appendMarkdown('| Environment | Status | Remote Value | Segment Overrides |\n');
    md.appendMarkdown('| :--- | :---: | :--- | :--- |\n');

    for (const [envName, summary] of Object.entries(flag.environments)) {
      const enabled = summary.defaultState?.enabled ? 'ON' : 'OFF';
      const val =
        summary.defaultState?.feature_state_value !== null &&
        summary.defaultState?.feature_state_value !== undefined
          ? `\`${String(summary.defaultState.feature_state_value)}\``
          : '_null_';
      const segs =
        summary.segmentOverrides.length > 0
          ? summary.segmentOverrides
              .map((s) => `\`${s.segmentName}\`: ${s.featureState.enabled ? 'ON' : 'OFF'}`)
              .join(', ')
          : '—';
      md.appendMarkdown(`| **${envName}** | ${enabled} | ${val} | ${segs} |\n`);
    }

    const defaultEnvName = this.store.getConfig()?.defaultEnvironment ?? 'Development';
    const defaultEnvSummary =
      flag.environments[defaultEnvName] ?? Object.values(flag.environments)[0];

    if (
      flag.feature.type === 'MULTIVARIATE' &&
      defaultEnvSummary &&
      defaultEnvSummary.mvAllocations.length > 0
    ) {
      md.appendMarkdown(`\n**Multivariate Split (${defaultEnvSummary.environmentName}):**\n`);
      for (const mv of defaultEnvSummary.mvAllocations) {
        md.appendMarkdown(`- \`${mv.value}\`: **${mv.percentage}%**\n`);
      }
    }

    if (flag.hasDrift) {
      md.appendMarkdown('\n> **Env Drift Detected:** Environment states differ across environments.\n');
    }

    const toggleArgs = encodeURIComponent(
      JSON.stringify([flag.feature.name, defaultEnvName])
    );
    const simArgs = encodeURIComponent(JSON.stringify([flag.feature.name]));
    md.appendMarkdown(
      `\n[$(sync) Toggle ${defaultEnvName}](command:flaglens.toggleFlag?${toggleArgs}) · [$(beaker) Open Simulator](command:flaglens.simulateFlag?${simArgs})`
    );

    return new vscode.Hover(md);
  }
}
