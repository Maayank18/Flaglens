import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { FlagLensConfig } from '../api/types.js';

interface RawDotFlaglens {
  apiUrl?: string;
  masterApiKey?: string;
  organisationId?: number;
  projectId?: number;
  projectName?: string;
  defaultEnvironment?: string;
  environments?: Record<string, { id: number; name: string; apiKey: string }>;
  generatedTypesPath?: string;
  pollIntervalSeconds?: number;
}

export function findFlaglensConfigFile(): string | null {
  const folders = vscode.workspace.workspaceFolders ?? [];
  for (const folder of folders) {
    const candidate = path.join(folder.uri.fsPath, '.flaglens.json');
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

export function loadFlagLensConfig(): FlagLensConfig | null {
  const wsConfig = vscode.workspace.getConfiguration('flaglens');
  const filePath = findFlaglensConfigFile();

  if (filePath) {
    try {
      const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as RawDotFlaglens;
      if (raw.apiUrl && raw.masterApiKey && raw.projectId) {
        return {
          apiUrl: raw.apiUrl,
          masterApiKey: raw.masterApiKey,
          organisationId: raw.organisationId,
          projectId: raw.projectId,
          projectName: raw.projectName ?? `Project #${raw.projectId}`,
          defaultEnvironment:
            raw.defaultEnvironment ?? wsConfig.get<string>('defaultEnvironment', 'Development'),
          environments: raw.environments ?? {},
          generatedTypesPath:
            raw.generatedTypesPath ??
            wsConfig.get<string>('generatedTypesPath', 'apps/demo-storefront/src/flagsmith-types.d.ts'),
          pollIntervalSeconds:
            raw.pollIntervalSeconds ?? wsConfig.get<number>('pollIntervalSeconds', 15),
          source: 'file',
        };
      }
    } catch (err) {
      console.error('[FlagLens] Failed to parse .flaglens.json:', err);
    }
  }

  const apiUrl = wsConfig.get<string>('apiUrl', 'http://localhost:8000/api/v1');
  const masterApiKey = wsConfig.get<string>('masterApiKey', '');
  const projectId = wsConfig.get<number>('projectId', 0);

  if (!apiUrl || !masterApiKey || !projectId) {
    return null;
  }

  return {
    apiUrl,
    masterApiKey,
    projectId,
    projectName: `Project #${projectId}`,
    defaultEnvironment: wsConfig.get<string>('defaultEnvironment', 'Development'),
    environments: {},
    generatedTypesPath: wsConfig.get<string>(
      'generatedTypesPath',
      'apps/demo-storefront/src/flagsmith-types.d.ts'
    ),
    pollIntervalSeconds: wsConfig.get<number>('pollIntervalSeconds', 15),
    source: 'settings',
  };
}
