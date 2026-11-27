import * as fs from 'node:fs/promises';
import * as vscode from 'vscode';
import { FlagsmithClient } from '../api/flagsmithClient.js';
import {
  EnrichedFlag,
  FlagLensConfig,
  FlagsmithEnvironmentConfig,
  FlagsmithSegment,
} from '../api/types.js';
import { isSupportedFlagFile, scanDocumentText } from '../ast/scanner.js';
import { FlagReference } from '../ast/types.js';
import { loadFlagLensConfig } from '../config/configLoader.js';

export interface WorkspaceFlagLocation {
  uri: vscode.Uri;
  reference: FlagReference;
}

export class FlagStore implements vscode.Disposable {
  private readonly _onDidChange = new vscode.EventEmitter<void>();
  readonly onDidChange = this._onDidChange.event;

  private config: FlagLensConfig | null = null;
  private client: FlagsmithClient | null = null;
  private flagsByName = new Map<string, EnrichedFlag>();
  private environments: Record<string, FlagsmithEnvironmentConfig> = {};
  private segments: FlagsmithSegment[] = [];
  private workspaceRefsByFlag = new Map<string, WorkspaceFlagLocation[]>();
  private lastError: string | null = null;
  private connected = false;
  private refreshing = false;
  private pollTimer: NodeJS.Timeout | null = null;

  constructor() {
    this.reloadConfig();
  }

  getConfig(): FlagLensConfig | null {
    return this.config;
  }

  getClient(): FlagsmithClient | null {
    return this.client;
  }

  getAllFlags(): EnrichedFlag[] {
    return Array.from(this.flagsByName.values()).sort((a, b) =>
      a.feature.name.localeCompare(b.feature.name)
    );
  }

  getFlag(name: string): EnrichedFlag | undefined {
    return this.flagsByName.get(name);
  }

  getEnvironments(): Record<string, FlagsmithEnvironmentConfig> {
    return this.environments;
  }

  getSegments(): FlagsmithSegment[] {
    return this.segments;
  }

  getWorkspaceReferences(flagName: string): WorkspaceFlagLocation[] {
    return this.workspaceRefsByFlag.get(flagName) ?? [];
  }

  getUnusedServerFlags(): EnrichedFlag[] {
    return this.getAllFlags().filter(
      (f) => (this.workspaceRefsByFlag.get(f.feature.name)?.length ?? 0) === 0
    );
  }

  getGhostFlags(): Array<{ name: string; locations: WorkspaceFlagLocation[] }> {
    const ghosts: Array<{ name: string; locations: WorkspaceFlagLocation[] }> = [];
    for (const [name, locations] of this.workspaceRefsByFlag.entries()) {
      if (!this.flagsByName.has(name) && locations.length > 0) {
        ghosts.push({ name, locations });
      }
    }
    return ghosts.sort((a, b) => a.name.localeCompare(b.name));
  }

  isConnected(): boolean {
    return this.connected;
  }

  getLastError(): string | null {
    return this.lastError;
  }

  optimisticToggle(flagName: string, envName: string, nextEnabled: boolean): void {
    const flag = this.flagsByName.get(flagName);
    const summary = flag?.environments[envName];
    if (!flag || !summary?.defaultState) return;
    summary.defaultState.enabled = nextEnabled;
    const envValues = Object.values(flag.environments);
    const enabledSet = new Set(envValues.map((e) => Boolean(e.defaultState?.enabled)));
    const valueSet = new Set(
      envValues.map((e) => JSON.stringify(e.defaultState?.feature_state_value ?? null))
    );
    flag.hasDrift = envValues.length > 1 && (enabledSet.size > 1 || valueSet.size > 1);
    flag.allEnabled = envValues.length > 0 && envValues.every((e) => Boolean(e.defaultState?.enabled));
    this._onDidChange.fire();
  }

  reloadConfig(): void {
    this.config = loadFlagLensConfig();
    this.client = this.config ? new FlagsmithClient(this.config) : null;
    if (this.config) {
      this.environments = { ...this.config.environments };
    } else {
      this.environments = {};
    }
    this.restartPolling();
  }

  private restartPolling(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    const seconds = Math.max(5, this.config?.pollIntervalSeconds ?? 15);
    this.pollTimer = setInterval(() => {
      void this.refresh();
    }, seconds * 1000);
  }

  async refresh(): Promise<void> {
    if (this.refreshing) return;
    this.refreshing = true;

    try {
      this.reloadConfig();
      if (!this.client || !this.config) {
        this.connected = false;
        this.lastError = 'No .flaglens.json or flaglens.* workspace settings found.';
        this.flagsByName.clear();
        await this.scanWorkspaceReferences();
        this._onDidChange.fire();
        return;
      }

      const snapshot = await this.client.fetchProjectSnapshot();
      this.environments = snapshot.environments;
      this.segments = snapshot.segments;
      this.flagsByName.clear();
      for (const flag of snapshot.flags) {
        this.flagsByName.set(flag.feature.name, flag);
      }
      this.connected = true;
      this.lastError = null;
      await this.scanWorkspaceReferences();
    } catch (err) {
      this.connected = false;
      this.lastError = err instanceof Error ? err.message : String(err);
      await this.scanWorkspaceReferences();
    } finally {
      this.refreshing = false;
      this._onDidChange.fire();
    }
  }

  async scanWorkspaceReferences(): Promise<void> {
    const nextMap = new Map<string, WorkspaceFlagLocation[]>();
    const files = await vscode.workspace.findFiles(
      '**/*.{ts,tsx,js,jsx,mjs,py}',
      '{**/node_modules/**,**/dist/**,**/dist-test/**,**/.git/**,**/out/**}'
    );

    const openDocsByUri = new Map(
      vscode.workspace.textDocuments.map((d) => [d.uri.toString(), d])
    );

    for (const uri of files) {
      if (!isSupportedFlagFile(uri.fsPath)) continue;
      try {
        const openDoc = openDocsByUri.get(uri.toString());
        const text = openDoc ? openDoc.getText() : await fs.readFile(uri.fsPath, 'utf8');
        const refs = scanDocumentText(text, uri.fsPath);
        for (const reference of refs) {
          const list = nextMap.get(reference.key) ?? [];
          list.push({ uri, reference });
          nextMap.set(reference.key, list);
        }
      } catch {
        // Ignore unreadable file
      }
    }

    this.workspaceRefsByFlag = nextMap;
  }

  updateDocumentReferences(document: vscode.TextDocument): void {
    if (!isSupportedFlagFile(document.fileName)) return;
    const uriStr = document.uri.toString();

    for (const [flagKey, locs] of this.workspaceRefsByFlag.entries()) {
      const filtered = locs.filter((l) => l.uri.toString() !== uriStr);
      if (filtered.length === 0) {
        this.workspaceRefsByFlag.delete(flagKey);
      } else {
        this.workspaceRefsByFlag.set(flagKey, filtered);
      }
    }

    const refs = scanDocumentText(document.getText(), document.fileName);
    for (const reference of refs) {
      const list = this.workspaceRefsByFlag.get(reference.key) ?? [];
      list.push({ uri: document.uri, reference });
      this.workspaceRefsByFlag.set(reference.key, list);
    }

    this._onDidChange.fire();
  }

  dispose(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this._onDidChange.dispose();
  }
}
