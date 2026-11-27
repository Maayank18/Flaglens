import * as vscode from 'vscode';
import { FlagTreeItem } from '../providers/treeDataProvider.js';
import { FlagStore } from '../state/flagStore.js';

export async function toggleFlagCommand(
  store: FlagStore,
  flagNameOrItem?: string | FlagTreeItem,
  envNameArg?: string
): Promise<void> {
  const client = store.getClient();
  const config = store.getConfig();
  if (!client || !config || !store.isConnected()) {
    vscode.window.showWarningMessage(
      'FlagLens is not connected to Flagsmith. Check .flaglens.json or run `npm run stack:up`.'
    );
    return;
  }

  let flagName: string | undefined;
  let itemEnvName: string | undefined;
  if (typeof flagNameOrItem === 'string') {
    flagName = flagNameOrItem;
  } else if (flagNameOrItem && flagNameOrItem.flag) {
    flagName = flagNameOrItem.flag.feature.name;
    itemEnvName = flagNameOrItem.envName;
  }

  if (!flagName) {
    const allFlags = store.getAllFlags();
    if (allFlags.length === 0) {
      vscode.window.showInformationMessage('No flags found in Flagsmith project.');
      return;
    }
    const picked = await vscode.window.showQuickPick(
      allFlags.map((f) => ({
        label: f.feature.name,
        description: f.hasDrift ? 'Env Drift' : f.feature.type,
      })),
      { placeHolder: 'Select a Flagsmith flag to toggle' }
    );
    if (!picked) return;
    flagName = picked.label;
  }

  const flag = store.getFlag(flagName);
  if (!flag) {
    vscode.window.showErrorMessage(`Flag "${flagName}" not found in Flagsmith cache.`);
    return;
  }

  let envName = envNameArg ?? itemEnvName ?? config.defaultEnvironment;
  if (!flag.environments[envName]) {
    const availableEnvs = Object.keys(flag.environments);
    if (availableEnvs.length === 0) {
      vscode.window.showErrorMessage(`No environments found for "${flagName}".`);
      return;
    }
    if (availableEnvs.length === 1) {
      envName = availableEnvs[0];
    } else {
      const pickedEnv = await vscode.window.showQuickPick(availableEnvs, {
        placeHolder: `Select environment to toggle "${flagName}"`,
      });
      if (!pickedEnv) return;
      envName = pickedEnv;
    }
  }

  const summary = flag.environments[envName];
  if (!summary?.defaultState) {
    vscode.window.showErrorMessage(
      `No default feature state found for "${flagName}" in ${envName}.`
    );
    return;
  }

  const nextEnabled = !summary.defaultState.enabled;
  store.optimisticToggle(flagName, envName, nextEnabled);
  try {
    await client.patchFeatureState(summary.environmentApiKey, summary.defaultState.id, {
      enabled: nextEnabled,
      feature_state_value: summary.defaultState.feature_state_value,
      environmentId: summary.environmentId,
      featureId: flag.feature.id,
    });
    void store.refresh();
    vscode.window.setStatusBarMessage(
      `$(flag) FlagLens: ${flagName} (${envName}) -> ${nextEnabled ? 'ON' : 'OFF'}`,
      3500
    );
  } catch (err) {
    store.optimisticToggle(flagName, envName, !nextEnabled);
    vscode.window.showErrorMessage(
      `Failed to toggle "${flagName}": ${err instanceof Error ? err.message : String(err)}`
    );
  }
}
