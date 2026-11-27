import * as vscode from 'vscode';
import { connectFlagsmithCommand } from './commands/connectCommand.js';
import { createFlagCommand } from './commands/createFlag.js';
import { generateTypesCommand } from './commands/generateTypes.js';
import { toggleFlagCommand } from './commands/toggleFlag.js';
import { unwrapFlagCommand } from './commands/unwrapFlagCommand.js';
import { FlagCodeActionProvider } from './providers/codeActionProvider.js';
import { FlagCodeLensProvider } from './providers/codeLensProvider.js';
import { FlagDiagnosticsProvider } from './providers/diagnosticsProvider.js';
import { FlagHoverProvider } from './providers/hoverProvider.js';
import { FlagTreeDataProvider, FlagTreeItem } from './providers/treeDataProvider.js';
import { FlagStore } from './state/flagStore.js';
import { IdentitySimulatorViewProvider } from './webview/identitySimulatorView.js';

const SUPPORTED_LANGUAGES: vscode.DocumentSelector = [
  { language: 'typescript' },
  { language: 'typescriptreact' },
  { language: 'javascript' },
  { language: 'javascriptreact' },
  { language: 'python' },
];

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const store = new FlagStore();
  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  statusBar.command = 'flaglens.refresh';
  statusBar.show();

  const updateStatusBar = () => {
    if (store.isConnected()) {
      const count = store.getAllFlags().length;
      const project = store.getConfig()?.projectName ?? 'Flagsmith';
      statusBar.text = `$(flag) FlagLens: Connected (${count} flags)`;
      statusBar.tooltip = `Connected to ${project} (${store.getConfig()?.apiUrl}). Click to refresh.`;
      statusBar.command = 'flaglens.refresh';
      statusBar.backgroundColor = undefined;
    } else {
      statusBar.text = '$(flag) FlagLens: Connect';
      statusBar.tooltip = store.getLastError() ?? 'Click to connect to Flagsmith';
      statusBar.command = 'flaglens.connect';
      statusBar.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
    }
  };

  store.onDidChange(updateStatusBar);

  const codeLensProvider = new FlagCodeLensProvider(store);
  const hoverProvider = new FlagHoverProvider(store);
  const diagnosticsProvider = new FlagDiagnosticsProvider(store);
  const codeActionProvider = new FlagCodeActionProvider(store);
  const treeProvider = new FlagTreeDataProvider(store);
  const simulatorProvider = new IdentitySimulatorViewProvider(context.extensionUri, store);

  const configWatcher = vscode.workspace.createFileSystemWatcher('**/.flaglens.json');
  configWatcher.onDidCreate(() => void store.refresh());
  configWatcher.onDidChange(() => void store.refresh());
  configWatcher.onDidDelete(() => void store.refresh());

  context.subscriptions.push(
    store,
    statusBar,
    diagnosticsProvider,
    configWatcher,
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('flaglens')) {
        void store.refresh();
      }
    }),
    vscode.languages.registerCodeLensProvider(SUPPORTED_LANGUAGES, codeLensProvider),
    vscode.languages.registerHoverProvider(SUPPORTED_LANGUAGES, hoverProvider),
    vscode.languages.registerCodeActionsProvider(SUPPORTED_LANGUAGES, codeActionProvider, {
      providedCodeActionKinds: FlagCodeActionProvider.providedCodeActionKinds,
    }),
    vscode.window.registerTreeDataProvider('flaglens.flagsView', treeProvider),
    vscode.window.registerWebviewViewProvider(
      IdentitySimulatorViewProvider.viewType,
      simulatorProvider
    ),
    vscode.commands.registerCommand('flaglens.connect', async () => {
      await connectFlagsmithCommand(store);
    }),
    vscode.commands.registerCommand('flaglens.refresh', async () => {
      await store.refresh();
    }),
    vscode.commands.registerCommand(
      'flaglens.toggleFlag',
      async (flagNameOrItem?: string | FlagTreeItem, envName?: string) => {
        await toggleFlagCommand(store, flagNameOrItem, envName);
      }
    ),
    vscode.commands.registerCommand(
      'flaglens.createFlag',
      async (flagKeyOrItem?: string | FlagTreeItem) => {
        await createFlagCommand(store, flagKeyOrItem);
      }
    ),
    vscode.commands.registerCommand('flaglens.generateTypes', async () => {
      await generateTypesCommand(store);
    }),
    vscode.commands.registerCommand(
      'flaglens.unwrapFlag',
      async (uri?: vscode.Uri, flagKey?: string, keepEnabled = true, targetLine?: number) => {
        await unwrapFlagCommand(uri, flagKey, keepEnabled, targetLine);
      }
    ),
    vscode.commands.registerCommand('flaglens.simulateFlag', async (flagName?: string) => {
      await simulatorProvider.focusWithFlag(flagName);
    }),
    vscode.commands.registerCommand('flaglens.copyFlagKey', async (item?: FlagTreeItem) => {
      const key = item?.flag?.feature.name;
      if (!key) return;
      await vscode.env.clipboard.writeText(key);
      vscode.window.setStatusBarMessage(`$(copy) Copied "${key}"`, 2500);
    }),
    vscode.commands.registerCommand('flaglens.findFlagReferences', async (item?: FlagTreeItem) => {
      const key = item?.flag?.feature.name;
      if (!key) return;
      const locs = store.getWorkspaceReferences(key);
      if (locs.length === 0) {
        vscode.window.showInformationMessage(`No references to "${key}" found in workspace.`);
        return;
      }
      if (locs.length === 1) {
        const l = locs[0];
        await vscode.window.showTextDocument(l.uri, {
          selection: new vscode.Range(
            l.reference.line,
            l.reference.column,
            l.reference.line,
            l.reference.column + l.reference.key.length
          ),
        });
        return;
      }
      const picked = await vscode.window.showQuickPick(
        locs.map((l) => ({
          label: `${vscode.workspace.asRelativePath(l.uri)}:${l.reference.line + 1}`,
          description: l.reference.kind,
          loc: l,
        })),
        { placeHolder: `References to "${key}"` }
      );
      if (picked) {
        await vscode.window.showTextDocument(picked.loc.uri, {
          selection: new vscode.Range(
            picked.loc.reference.line,
            picked.loc.reference.column,
            picked.loc.reference.line,
            picked.loc.reference.column + picked.loc.reference.key.length
          ),
        });
      }
    })
  );

  await store.refresh();
  updateStatusBar();
}

export function deactivate(): void {
  // Subscriptions are disposed automatically by VS Code
}
