import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { FlagsmithEnvironmentConfig } from '../api/types.js';
import { FlagStore } from '../state/flagStore.js';

interface RawProject {
  id: number;
  name: string;
}

interface RawEnvironment {
  id: number;
  name: string;
  api_key: string;
}

async function fetchManagementJson<T>(url: string, apiKey: string): Promise<T> {
  const res = await fetch(url, {
    headers: {
      Accept: 'application/json',
      Authorization: `Api-Key ${apiKey}`,
    },
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${text || res.statusText}`);
  }
  return (text ? JSON.parse(text) : null) as T;
}

function unwrapList<T>(data: T[] | { results?: T[] } | null): T[] {
  if (!data) return [];
  return Array.isArray(data) ? data : data.results ?? [];
}

/**
 * Interactive 3-step wizard that connects any workspace to Flagsmith Cloud or
 * a self-hosted Flagsmith instance and writes `.flaglens.json` automatically.
 */
export async function connectFlagsmithCommand(store: FlagStore): Promise<void> {
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (!folder) {
    vscode.window.showErrorMessage('Open a workspace folder before connecting FlagLens.');
    return;
  }

  const preset = await vscode.window.showQuickPick(
    [
      {
        label: 'Flagsmith Cloud',
        description: 'https://api.flagsmith.com/api/v1',
        url: 'https://api.flagsmith.com/api/v1',
      },
      {
        label: 'Self-Hosted / Local Docker',
        description: 'http://localhost:8000/api/v1',
        url: 'http://localhost:8000/api/v1',
      },
      {
        label: 'Custom Flagsmith URL...',
        description: 'Enter a self-hosted or private Flagsmith API URL',
        url: '',
      },
    ],
    { placeHolder: 'Select your Flagsmith instance' }
  );
  if (!preset) return;

  let apiUrl = preset.url;
  if (!apiUrl) {
    const custom = await vscode.window.showInputBox({
      prompt: 'Enter Flagsmith API v1 base URL',
      value: store.getConfig()?.apiUrl ?? 'http://localhost:8000/api/v1',
      validateInput: (v) =>
        /^https?:\/\/.+/.test(v.trim()) ? null : 'Must start with http:// or https://',
    });
    if (!custom) return;
    apiUrl = custom.trim().replace(/\/+$/, '');
  }

  const masterApiKey = (
    await vscode.window.showInputBox({
      prompt: 'Enter Flagsmith Organisation Master API Key (Organisation Settings -> API Keys)',
      password: true,
      placeHolder: 'e.g. vdcOTRAx... or ser....',
      validateInput: (v) => (v.trim().length > 8 ? null : 'Enter a valid Flagsmith API key.'),
    })
  )?.trim();
  if (!masterApiKey) return;

  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: 'FlagLens: Connecting to Flagsmith...',
      cancellable: false,
    },
    async () => {
      try {
        let projectId: number | undefined;
        let projectName = 'Flagsmith Project';

        try {
          const rawProjects = await fetchManagementJson<
            RawProject[] | { results?: RawProject[] }
          >(`${apiUrl}/projects/`, masterApiKey);
          const projects = unwrapList(rawProjects);
          if (projects.length === 1) {
            projectId = projects[0].id;
            projectName = projects[0].name;
          } else if (projects.length > 1) {
            const picked = await vscode.window.showQuickPick(
              projects.map((p) => ({
                label: p.name,
                description: `Project #${p.id}`,
                project: p,
              })),
              { placeHolder: 'Select Flagsmith Project' }
            );
            if (!picked) return;
            projectId = picked.project.id;
            projectName = picked.project.name;
          }
        } catch {
          // Fall back to manual project ID prompt if /projects/ listing is restricted
        }

        if (!projectId) {
          const idInput = await vscode.window.showInputBox({
            prompt: 'Enter Flagsmith Project ID (visible in your dashboard URL /project/<ID>/)',
            placeHolder: 'e.g. 56004',
            validateInput: (v) => (/^\d+$/.test(v.trim()) ? null : 'Enter a numeric Project ID.'),
          });
          if (!idInput) return;
          projectId = Number(idInput.trim());
          projectName = `Flagsmith Project #${projectId}`;
        }

        const rawEnvs = await fetchManagementJson<
          RawEnvironment[] | { results?: RawEnvironment[] }
        >(`${apiUrl}/environments/?project=${projectId}`, masterApiKey);
        const envList = unwrapList(rawEnvs);
        if (envList.length === 0) {
          throw new Error(`No environments found for Project #${projectId}.`);
        }

        const environments: Record<string, FlagsmithEnvironmentConfig> = {};
        for (const e of envList) {
          environments[e.name] = { id: e.id, name: e.name, apiKey: e.api_key };
        }
        const defaultEnvironment =
          environments['Development']?.name ?? Object.keys(environments)[0];

        const existing = store.getConfig();
        const config = {
          apiUrl,
          masterApiKey,
          projectId,
          projectName,
          defaultEnvironment,
          environments,
          generatedTypesPath:
            existing?.generatedTypesPath ?? 'apps/demo-storefront/src/flagsmith-types.d.ts',
          pollIntervalSeconds: existing?.pollIntervalSeconds ?? 15,
        };

        const configPath = path.join(folder.uri.fsPath, '.flaglens.json');
        await fs.writeFile(configPath, JSON.stringify(config, null, 2) + '\n', 'utf8');
        await store.refresh();

        vscode.window.showInformationMessage(
          `FlagLens: Connected to "${projectName}" (${store.getAllFlags().length} flags).`
        );
      } catch (err) {
        vscode.window.showErrorMessage(
          `FlagLens connection failed: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  );
}
