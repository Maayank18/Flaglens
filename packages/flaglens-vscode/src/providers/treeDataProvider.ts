import * as path from 'node:path';
import * as vscode from 'vscode';
import { EnrichedFlag } from '../api/types.js';
import { FlagStore, WorkspaceFlagLocation } from '../state/flagStore.js';

type NodeKind = 'section' | 'flag' | 'ghostFlag' | 'envDetail' | 'reference' | 'status';

export class FlagTreeItem extends vscode.TreeItem {
  constructor(
    public readonly nodeKind: NodeKind,
    label: string,
    collapsibleState: vscode.TreeItemCollapsibleState,
    public readonly flag?: EnrichedFlag,
    public readonly location?: WorkspaceFlagLocation,
    public readonly envName?: string,
    public readonly ghostFlagName?: string
  ) {
    super(label, collapsibleState);
  }
}

export class FlagTreeDataProvider implements vscode.TreeDataProvider<FlagTreeItem> {
  private readonly _onDidChangeTreeData = new vscode.EventEmitter<FlagTreeItem | undefined>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  private sectionFlags = new Map<string, EnrichedFlag[]>();
  private ghostEntries: Array<{ name: string; locations: WorkspaceFlagLocation[] }> = [];

  constructor(private readonly store: FlagStore) {
    this.store.onDidChange(() => {
      this._onDidChangeTreeData.fire(undefined);
    });
  }

  getTreeItem(element: FlagTreeItem): vscode.TreeItem {
    return element;
  }

  getChildren(element?: FlagTreeItem): FlagTreeItem[] {
    if (!element) {
      return this.getRootSections();
    }

    if (element.nodeKind === 'section' && element.id) {
      if (element.id === 'section:ghost') {
        return this.ghostEntries.map((g) => this.buildGhostItem(g.name, g.locations));
      }
      const flags = this.sectionFlags.get(element.id) ?? [];
      return flags.map((f) => this.buildFlagItem(f));
    }

    if (element.nodeKind === 'ghostFlag' && element.ghostFlagName) {
      const locs = this.store.getWorkspaceReferences(element.ghostFlagName);
      return locs.map((loc) => this.buildReferenceItem(loc));
    }

    if (element.nodeKind === 'flag' && element.flag) {
      const children: FlagTreeItem[] = [];
      for (const [envName, summary] of Object.entries(element.flag.environments)) {
        const enabled = summary.defaultState?.enabled ? 'ON' : 'OFF';
        const val =
          summary.defaultState?.feature_state_value !== null &&
          summary.defaultState?.feature_state_value !== undefined
            ? ` = ${JSON.stringify(summary.defaultState.feature_state_value)}`
            : '';
        const mv =
          element.flag.feature.type === 'MULTIVARIATE' && summary.mvAllocations.length > 0
            ? ` · MV ${summary.mvAllocations.map((m) => `${m.percentage}% ${m.value}`).join('/')}`
            : '';
        const seg =
          summary.segmentOverrides.length > 0
            ? ` · ${summary.segmentOverrides.map((s) => `${s.segmentName}=${s.featureState.enabled ? 'ON' : 'OFF'}`).join(', ')}`
            : '';

        const envItem = new FlagTreeItem(
          'envDetail',
          `${envName}: ${enabled}${val}`,
          vscode.TreeItemCollapsibleState.None,
          element.flag,
          undefined,
          envName
        );
        envItem.contextValue = 'envDetail';
        envItem.description = `${mv}${seg}`.replace(/^ · /, '');
        envItem.tooltip = `Click Toggle button to flip "${element.flag.feature.name}" in ${envName}`;
        envItem.iconPath = new vscode.ThemeIcon(
          summary.defaultState?.enabled ? 'pass-filled' : 'circle-outline',
          summary.defaultState?.enabled ? new vscode.ThemeColor('charts.green') : undefined
        );
        children.push(envItem);
      }

      const refs = this.store.getWorkspaceReferences(element.flag.feature.name);
      for (const loc of refs) {
        children.push(this.buildReferenceItem(loc, element.flag));
      }

      return children;
    }

    return [];
  }

  private buildReferenceItem(loc: WorkspaceFlagLocation, flag?: EnrichedFlag): FlagTreeItem {
    const rel = vscode.workspace.asRelativePath(loc.uri);
    const refItem = new FlagTreeItem(
      'reference',
      `${path.basename(rel)}:${loc.reference.line + 1}`,
      vscode.TreeItemCollapsibleState.None,
      flag,
      loc
    );
    refItem.description = rel;
    refItem.iconPath = new vscode.ThemeIcon('go-to-file');
    refItem.command = {
      command: 'vscode.open',
      title: 'Open Reference',
      arguments: [
        loc.uri,
        {
          selection: new vscode.Range(
            loc.reference.line,
            loc.reference.column,
            loc.reference.line,
            loc.reference.column + loc.reference.key.length
          ),
        },
      ],
    };
    return refItem;
  }

  private buildGhostItem(name: string, locations: WorkspaceFlagLocation[]): FlagTreeItem {
    const item = new FlagTreeItem(
      'ghostFlag',
      name,
      vscode.TreeItemCollapsibleState.Collapsed,
      undefined,
      locations[0],
      undefined,
      name
    );
    item.contextValue = 'ghostFlag';
    item.description = `missing · ${locations.length}×`;
    item.tooltip = new vscode.MarkdownString(
      `**Ghost Flag \`${name}\`**\n\nReferenced in code (${locations.length}×) but does not exist in Flagsmith.\n\nClick **+** to create it in Flagsmith.`
    );
    item.iconPath = new vscode.ThemeIcon('warning', new vscode.ThemeColor('charts.orange'));
    return item;
  }

  private getRootSections(): FlagTreeItem[] {
    if (!this.store.isConnected()) {
      const connectItem = new FlagTreeItem(
        'status',
        'Connect to Flagsmith...',
        vscode.TreeItemCollapsibleState.None
      );
      connectItem.description = 'Setup Wizard';
      connectItem.iconPath = new vscode.ThemeIcon('plug');
      connectItem.command = { command: 'flaglens.connect', title: 'Connect to Flagsmith' };

      const offline = new FlagTreeItem(
        'status',
        'Retry Connection',
        vscode.TreeItemCollapsibleState.None
      );
      offline.description = this.store.getLastError() ?? 'Run npm run stack:up or stack:connect';
      offline.iconPath = new vscode.ThemeIcon('refresh');
      offline.command = { command: 'flaglens.refresh', title: 'Refresh' };
      return [connectItem, offline];
    }

    const allFlags = this.store.getAllFlags();
    const driftFlags = allFlags.filter((f) => f.hasDrift);
    const unusedFlags = this.store.getUnusedServerFlags();
    this.ghostEntries = this.store.getGhostFlags();

    this.sectionFlags.clear();
    this.sectionFlags.set('section:drift', driftFlags);
    this.sectionFlags.set('section:all', allFlags);
    this.sectionFlags.set('section:unused', unusedFlags);

    const sections: FlagTreeItem[] = [];

    if (this.ghostEntries.length > 0) {
      const ghostSection = new FlagTreeItem(
        'section',
        `Ghost Flags (${this.ghostEntries.length})`,
        vscode.TreeItemCollapsibleState.Expanded
      );
      ghostSection.id = 'section:ghost';
      ghostSection.iconPath = new vscode.ThemeIcon(
        'warning',
        new vscode.ThemeColor('charts.orange')
      );
      ghostSection.description = 'In code, missing on server';
      sections.push(ghostSection);
    }

    const driftSection = new FlagTreeItem(
      'section',
      `Environment Drift (${driftFlags.length})`,
      driftFlags.length > 0
        ? vscode.TreeItemCollapsibleState.Expanded
        : vscode.TreeItemCollapsibleState.Collapsed
    );
    driftSection.id = 'section:drift';
    driftSection.iconPath = new vscode.ThemeIcon(
      driftFlags.length > 0 ? 'diff' : 'check',
      driftFlags.length > 0 ? new vscode.ThemeColor('charts.yellow') : undefined
    );
    driftSection.description = driftFlags.length > 0 ? 'Dev ≠ Prod' : 'In sync';
    sections.push(driftSection);

    const allSection = new FlagTreeItem(
      'section',
      `All Project Flags (${allFlags.length})`,
      vscode.TreeItemCollapsibleState.Expanded
    );
    allSection.id = 'section:all';
    allSection.iconPath = new vscode.ThemeIcon('list-tree');
    allSection.description = this.store.getConfig()?.projectName ?? '';
    sections.push(allSection);

    const unusedSection = new FlagTreeItem(
      'section',
      `Unused Server Flags (${unusedFlags.length})`,
      unusedFlags.length > 0
        ? vscode.TreeItemCollapsibleState.Collapsed
        : vscode.TreeItemCollapsibleState.Collapsed
    );
    unusedSection.id = 'section:unused';
    unusedSection.iconPath = new vscode.ThemeIcon(
      unusedFlags.length > 0 ? 'trash' : 'pass'
    );
    unusedSection.description = '0 workspace refs';
    sections.push(unusedSection);

    return sections;
  }

  private buildFlagItem(flag: EnrichedFlag): FlagTreeItem {
    const item = new FlagTreeItem(
      'flag',
      flag.feature.name,
      vscode.TreeItemCollapsibleState.Collapsed,
      flag
    );
    item.contextValue = 'flag';

    const dev = flag.environments['Development'] ?? Object.values(flag.environments)[0];
    const prod = flag.environments['Production'];
    const refCount = this.store.getWorkspaceReferences(flag.feature.name).length;

    if (flag.hasDrift && dev && prod) {
      const dOn = Boolean(dev.defaultState?.enabled);
      const pOn = Boolean(prod.defaultState?.enabled);
      if (dOn !== pOn) {
        item.description = `${dOn ? 'ON' : 'OFF'} ≠ ${pOn ? 'ON' : 'OFF'} · ${refCount}×`;
      } else {
        item.description = `${dOn ? 'ON' : 'OFF'} (val drift) · ${refCount}×`;
      }
    } else if (dev) {
      const d = dev.defaultState?.enabled ? 'ON' : 'OFF';
      item.description = `${d} · ${refCount}×`;
    } else {
      item.description = `${refCount}×`;
    }

    const md = new vscode.MarkdownString(undefined, true);
    md.appendMarkdown(`**\`${flag.feature.name}\`** (${flag.feature.type})\n\n`);
    if (flag.feature.description) {
      md.appendMarkdown(`${flag.feature.description}\n\n`);
    }
    for (const [envName, sum] of Object.entries(flag.environments)) {
      const state = sum.defaultState?.enabled ? 'ON' : 'OFF';
      const val = sum.defaultState?.feature_state_value;
      const valText = val !== null && val !== undefined ? ` \`${JSON.stringify(val)}\`` : '';
      md.appendMarkdown(`- **${envName}:** ${state}${valText}\n`);
    }
    if (flag.allEnabled && refCount > 0) {
      md.appendMarkdown(`\n*100% enabled across all environments — candidate to unwrap*`);
    } else {
      md.appendMarkdown(`\n*${refCount} workspace reference(s)*`);
    }
    item.tooltip = md;

    if (flag.hasDrift) {
      item.iconPath = new vscode.ThemeIcon('diff', new vscode.ThemeColor('charts.yellow'));
    } else if (flag.feature.type === 'MULTIVARIATE') {
      item.iconPath = new vscode.ThemeIcon('beaker', new vscode.ThemeColor('charts.purple'));
    } else if (flag.allEnabled) {
      item.iconPath = new vscode.ThemeIcon('pass-filled', new vscode.ThemeColor('charts.green'));
    } else {
      item.iconPath = new vscode.ThemeIcon('circle-outline');
    }

    return item;
  }
}
