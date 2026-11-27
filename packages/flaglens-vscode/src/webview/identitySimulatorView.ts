import * as crypto from 'node:crypto';
import * as vscode from 'vscode';
import { IdentityTraitInput } from '../api/types.js';
import { FlagStore } from '../state/flagStore.js';

interface EvaluateRequestMessage {
  type: 'evaluate';
  environmentName: string;
  identifier: string;
  traits: Array<{ key: string; value: string }>;
}

interface ReadyMessage {
  type: 'ready';
}

type IncomingWebviewMessage = EvaluateRequestMessage | ReadyMessage;

function parseTraitValue(raw: string): string | number | boolean {
  const trimmed = raw.trim();
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed !== '' && !Number.isNaN(Number(trimmed))) return Number(trimmed);
  return raw;
}

export class IdentitySimulatorViewProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'flaglens.simulatorView';

  private view?: vscode.WebviewView;
  private highlightedFlag?: string;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly store: FlagStore
  ) {
    this.store.onDidChange(() => {
      this.postState();
    });
  }

  async focusWithFlag(flagName?: string): Promise<void> {
    this.highlightedFlag = flagName;
    if (this.view) {
      this.view.show?.(true);
      this.postState();
    } else {
      await vscode.commands.executeCommand('flaglens.simulatorView.focus');
    }
  }

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'media')],
    };

    webviewView.webview.html = this.getHtml(webviewView.webview);

    webviewView.webview.onDidReceiveMessage(async (msg: IncomingWebviewMessage) => {
      if (msg.type === 'ready') {
        this.postState();
        return;
      }
      if (msg.type === 'evaluate') {
        await this.handleEvaluate(msg);
      }
    });
  }

  private postState(): void {
    if (!this.view) return;
    const envs = Object.values(this.store.getEnvironments()).map((e) => e.name);
    const defaultEnv = this.store.getConfig()?.defaultEnvironment ?? envs[0] ?? 'Development';
    void this.view.webview.postMessage({
      type: 'state',
      connected: this.store.isConnected(),
      environments: envs.length > 0 ? envs : ['Development', 'Production'],
      defaultEnvironment: defaultEnv,
      highlightedFlag: this.highlightedFlag ?? '',
      lastError: this.store.getLastError(),
    });
  }

  private async handleEvaluate(msg: EvaluateRequestMessage): Promise<void> {
    if (!this.view) return;
    const client = this.store.getClient();
    const envs = this.store.getEnvironments();
    const env = envs[msg.environmentName] ?? Object.values(envs)[0];

    if (!client || !env || !this.store.isConnected()) {
      void this.view.webview.postMessage({
        type: 'evalError',
        error: 'Flagsmith is offline. Click "Connect to Flagsmith" above to connect.',
      });
      return;
    }

    const traits: IdentityTraitInput[] = msg.traits
      .filter((t) => t.key.trim().length > 0)
      .map((t) => ({
        trait_key: t.key.trim(),
        trait_value: parseTraitValue(t.value),
        transient: true,
      }));

    try {
      const response = await client.evaluateTransientIdentity({
        environmentApiKey: env.apiKey,
        identifier: msg.identifier.trim() || 'anonymous_simulator_user',
        traits,
      });

      const rows = (response.flags ?? []).map((evalFlag) => {
        const flagName = evalFlag.feature?.name ?? `feature_${evalFlag.id}`;
        const serverFlag = this.store.getFlag(flagName);
        const envDefault = serverFlag?.environments[env.name]?.defaultState;
        const defaultEnabled = Boolean(envDefault?.enabled);
        const defaultValue = envDefault?.feature_state_value ?? null;

        const differed =
          Boolean(evalFlag.enabled) !== defaultEnabled ||
          JSON.stringify(evalFlag.feature_state_value ?? null) !==
            JSON.stringify(defaultValue);

        let reason = 'Default';
        if (differed) {
          reason =
            serverFlag?.feature.type === 'MULTIVARIATE' ? 'MV Bucket' : 'Segment';
        } else if (serverFlag?.feature.type === 'MULTIVARIATE' && evalFlag.enabled) {
          reason = 'MV';
        }

        return {
          name: flagName,
          enabled: Boolean(evalFlag.enabled),
          value: evalFlag.feature_state_value,
          defaultEnabled,
          defaultValue,
          differed,
          reason,
        };
      });

      rows.sort((a, b) => Number(b.differed) - Number(a.differed) || a.name.localeCompare(b.name));

      void this.view.webview.postMessage({
        type: 'evalResult',
        environmentName: env.name,
        identifier: msg.identifier,
        rows,
      });
    } catch (err) {
      void this.view.webview.postMessage({
        type: 'evalError',
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private getHtml(webview: vscode.Webview): string {
    const nonce = crypto.randomBytes(16).toString('base64');
    const styleUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'media', 'webview.css')
    );

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="stylesheet" href="${styleUri}" />
  <title>FlagLens Identity Simulator</title>
</head>
<body>
  <div class="container">
    <div class="header-bar">
      <span class="transient-badge">● Transient · Zero DB Writes</span>
    </div>
    <p class="sim-hint">Simulate any user + traits against live Flagsmith rules.</p>

    <div class="top-grid">
      <div class="field">
        <label for="envSelect">Environment</label>
        <select id="envSelect"></select>
      </div>
      <div class="field">
        <label for="identityInput">Identity ID</label>
        <input id="identityInput" type="text" value="user_pro_42" placeholder="e.g. user_123" />
      </div>
    </div>

    <div class="preset-row">
      <button type="button" class="secondary" id="presetAnonBtn">Anon</button>
      <button type="button" class="secondary" id="presetFreeBtn">Free (plan=free)</button>
      <button type="button" class="secondary active" id="presetProBtn">Pro (plan=pro)</button>
    </div>

    <div class="traits-header">
      <span>Traits</span>
      <button type="button" class="secondary small" id="addTraitBtn">+ Trait</button>
    </div>
    <div id="traitsContainer" class="traits-list"></div>

    <button type="button" class="primary full" id="evaluateBtn">Simulate Flags</button>

    <div id="statusBox" class="status-box hidden"></div>
    <div id="resultsBox" class="results-box"></div>
  </div>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();

    const envSelect = document.getElementById('envSelect');
    const identityInput = document.getElementById('identityInput');
    const traitsContainer = document.getElementById('traitsContainer');
    const addTraitBtn = document.getElementById('addTraitBtn');
    const presetAnonBtn = document.getElementById('presetAnonBtn');
    const presetFreeBtn = document.getElementById('presetFreeBtn');
    const presetProBtn = document.getElementById('presetProBtn');
    const evaluateBtn = document.getElementById('evaluateBtn');
    const statusBox = document.getElementById('statusBox');
    const resultsBox = document.getElementById('resultsBox');

    let highlightedFlag = '';
    let traits = [{ key: 'plan', value: 'pro' }];
    let hasAutoEvaluated = false;

    function setActivePreset(btn) {
      [presetAnonBtn, presetFreeBtn, presetProBtn].forEach((b) => b.classList.remove('active'));
      if (btn) btn.classList.add('active');
    }

    function renderTraits() {
      traitsContainer.innerHTML = '';
      traits.forEach((trait, idx) => {
        const row = document.createElement('div');
        row.className = 'trait-row';

        const keyEl = document.createElement('input');
        keyEl.type = 'text';
        keyEl.placeholder = 'key';
        keyEl.value = trait.key;
        keyEl.addEventListener('input', (e) => {
          traits[idx].key = e.target.value;
          setActivePreset(null);
        });
        keyEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') triggerEvaluate(); });

        const valEl = document.createElement('input');
        valEl.type = 'text';
        valEl.placeholder = 'value';
        valEl.value = trait.value;
        valEl.addEventListener('input', (e) => {
          traits[idx].value = e.target.value;
          setActivePreset(null);
        });
        valEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') triggerEvaluate(); });

        const rmBtn = document.createElement('button');
        rmBtn.type = 'button';
        rmBtn.className = 'secondary small';
        rmBtn.textContent = '×';
        rmBtn.addEventListener('click', () => {
          traits.splice(idx, 1);
          setActivePreset(null);
          renderTraits();
        });

        row.appendChild(keyEl);
        row.appendChild(valEl);
        row.appendChild(rmBtn);
        traitsContainer.appendChild(row);
      });
    }

    function triggerEvaluate() {
      if (!envSelect.value) return;
      evaluateBtn.disabled = true;
      evaluateBtn.textContent = 'Simulating...';
      statusBox.className = 'status-box hidden';
      vscode.postMessage({
        type: 'evaluate',
        environmentName: envSelect.value,
        identifier: identityInput.value,
        traits
      });
    }

    identityInput.addEventListener('input', () => setActivePreset(null));
    identityInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') triggerEvaluate(); });
    envSelect.addEventListener('change', triggerEvaluate);

    addTraitBtn.addEventListener('click', () => {
      traits.push({ key: '', value: '' });
      setActivePreset(null);
      renderTraits();
    });

    presetAnonBtn.addEventListener('click', () => {
      identityInput.value = 'guest_visitor';
      traits = [];
      setActivePreset(presetAnonBtn);
      renderTraits();
      triggerEvaluate();
    });

    presetFreeBtn.addEventListener('click', () => {
      identityInput.value = 'user_free_101';
      traits = [{ key: 'plan', value: 'free' }];
      setActivePreset(presetFreeBtn);
      renderTraits();
      triggerEvaluate();
    });

    presetProBtn.addEventListener('click', () => {
      identityInput.value = 'user_pro_42';
      traits = [{ key: 'plan', value: 'pro' }];
      setActivePreset(presetProBtn);
      renderTraits();
      triggerEvaluate();
    });

    evaluateBtn.addEventListener('click', triggerEvaluate);

    window.addEventListener('message', (event) => {
      const msg = event.data;
      if (msg.type === 'state') {
        const prev = envSelect.value;
        envSelect.innerHTML = '';
        (msg.environments || []).forEach((envName) => {
          const opt = document.createElement('option');
          opt.value = envName;
          opt.textContent = envName;
          envSelect.appendChild(opt);
        });
        envSelect.value = prev && msg.environments.includes(prev) ? prev : msg.defaultEnvironment;
        highlightedFlag = msg.highlightedFlag || '';
        if (!msg.connected && msg.lastError) {
          statusBox.className = 'status-box error';
          statusBox.textContent = msg.lastError;
        } else {
          statusBox.className = 'status-box hidden';
          if (msg.connected && !hasAutoEvaluated) {
            hasAutoEvaluated = true;
            triggerEvaluate();
          }
        }
      } else if (msg.type === 'evalError') {
        evaluateBtn.disabled = false;
        evaluateBtn.textContent = 'Simulate Flags';
        statusBox.className = 'status-box error';
        statusBox.textContent = msg.error;
      } else if (msg.type === 'evalResult') {
        evaluateBtn.disabled = false;
        evaluateBtn.textContent = 'Simulate Flags';
        statusBox.className = 'status-box hidden';
        renderResults(msg);
      }
    });

    function renderResults(data) {
      resultsBox.innerHTML = '';
      const diffRows = (data.rows || []).filter((r) => r.differed);
      const summary = document.createElement('div');
      summary.className = 'summary-banner' + (diffRows.length === 0 ? ' neutral' : '');
      summary.textContent =
        diffRows.length > 0
          ? '⚡ ' + diffRows.length + ' override(s): ' + diffRows.map((d) => d.name).join(', ')
          : 'Matches ' + data.environmentName + ' defaults (' + data.identifier + ')';
      resultsBox.appendChild(summary);

      const table = document.createElement('table');
      table.innerHTML = '<thead><tr><th>Flag</th><th>State</th><th>Value</th><th>Rule</th></tr></thead>';
      const tbody = document.createElement('tbody');

      (data.rows || []).forEach((row) => {
        const tr = document.createElement('tr');
        if (row.differed) tr.classList.add('diff-row');
        if (highlightedFlag && row.name === highlightedFlag) tr.classList.add('highlight-row');

        const tdName = document.createElement('td');
        tdName.textContent = row.name;

        const tdState = document.createElement('td');
        const pill = document.createElement('span');
        pill.className = 'pill ' + (row.enabled ? 'on' : 'off');
        pill.textContent = row.enabled ? 'ON' : 'OFF';
        tdState.appendChild(pill);

        const tdVal = document.createElement('td');
        tdVal.textContent = row.value === null || row.value === undefined ? '—' : String(row.value);

        const tdDiff = document.createElement('td');
        const span = document.createElement('span');
        span.className = 'reason-tag';
        span.textContent = row.differed ? ('⚡ ' + row.reason) : row.reason;
        tdDiff.appendChild(span);

        tr.appendChild(tdName);
        tr.appendChild(tdState);
        tr.appendChild(tdVal);
        tr.appendChild(tdDiff);
        tbody.appendChild(tr);
      });

      table.appendChild(tbody);
      resultsBox.appendChild(table);
    }

    renderTraits();
    vscode.postMessage({ type: 'ready' });
  </script>
</body>
</html>`;
  }
}
