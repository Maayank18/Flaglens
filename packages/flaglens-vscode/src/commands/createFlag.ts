import * as vscode from 'vscode';
import { FlagsmithApiError } from '../api/flagsmithClient.js';
import { FlagTreeItem } from '../providers/treeDataProvider.js';
import { FlagStore } from '../state/flagStore.js';

const inFlightCreations = new Set<string>();

export async function createFlagCommand(
  store: FlagStore,
  flagKeyOrItem?: string | FlagTreeItem
): Promise<void> {
  const client = store.getClient();
  if (!client || !store.isConnected()) {
    vscode.window.showWarningMessage(
      'FlagLens is offline. Run `FlagLens: Connect to Flagsmith` or `npm run stack:up` first.'
    );
    return;
  }

  let flagKey =
    typeof flagKeyOrItem === 'string'
      ? flagKeyOrItem.trim()
      : flagKeyOrItem?.ghostFlagName?.trim();
  if (!flagKey) {
    flagKey = (
      await vscode.window.showInputBox({
        prompt: 'Enter the Flagsmith feature name to create',
        placeHolder: 'e.g. express_apple_pay',
        validateInput: (val) =>
          /^[a-zA-Z0-9_.-]+$/.test(val.trim())
            ? null
            : 'Use letters, numbers, underscores, hyphens, or dots.',
      })
    )?.trim();
  }

  if (!flagKey || inFlightCreations.has(flagKey)) return;
  inFlightCreations.add(flagKey);

  try {
    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Window,
        title: `FlagLens: Creating "${flagKey}" in Flagsmith...`,
      },
      async () => {
        try {
          const created = await client.createFeature({
            name: flagKey,
            description: 'Created from IDE via FlagLens Ghost Flag Quick-Fix',
            default_enabled: true,
            initial_value: null,
            type: 'STANDARD',
          });

          // Keep Production OFF by default so new flags start safely enabled in Development only
          const envs = store.getEnvironments();
          const prodEnv = envs['Production'];
          if (prodEnv) {
            const states = await client.listEnvironmentFeatureStates(prodEnv.apiKey, created.id);
            const prodDefault = states.find(
              (s) => s.feature === created.id && !s.feature_segment && !s.identity
            );
            if (prodDefault && prodDefault.enabled) {
              await client.patchFeatureState(prodEnv.apiKey, prodDefault.id, {
                enabled: false,
                feature_state_value: prodDefault.feature_state_value,
                environmentId: prodEnv.id,
                featureId: created.id,
              });
            }
          }

          await store.refresh();
          vscode.window.showInformationMessage(
            `FlagLens: Created "${flagKey}" in Flagsmith (Dev: ON, Prod: OFF).`
          );
        } catch (err) {
          if (
            err instanceof FlagsmithApiError &&
            err.status === 400 &&
            err.message.toLowerCase().includes('already exists')
          ) {
            await store.refresh();
            vscode.window.showInformationMessage(
              `FlagLens: "${flagKey}" already exists in Flagsmith — synced.`
            );
            return;
          }
          vscode.window.showErrorMessage(
            `Failed to create "${flagKey}" in Flagsmith: ${err instanceof Error ? err.message : String(err)}`
          );
        }
      }
    );
  } finally {
    inFlightCreations.delete(flagKey);
  }
}
