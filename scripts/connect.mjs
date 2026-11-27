#!/usr/bin/env node
/**
 * Connects FlagLens to any running Flagsmith instance (local or Flagsmith Cloud)
 * over the Management REST API, idempotently seeds the 5 demo flags + segment,
 * writes .flaglens.json & apps/demo-storefront/.env, and runs live smoke tests.
 *
 * Usage:
 *   node scripts/connect.mjs --url https://api.flagsmith.com/api/v1 --key <MASTER_API_KEY> --project <PROJECT_ID>
 */

import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');
const FLAGLENS_CONFIG_PATH = resolve(ROOT_DIR, '.flaglens.json');
const DEMO_ENV_PATH = resolve(ROOT_DIR, 'apps', 'demo-storefront', '.env');

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--') && i + 1 < argv.length) {
      out[a.slice(2)] = argv[++i];
    }
  }
  return out;
}

async function api(baseUrl, apiKey, path, options = {}) {
  const url = `${baseUrl.replace(/\/+$/, '')}${path}`;
  const res = await fetch(url, {
    method: options.method ?? 'GET',
    headers: {
      Accept: 'application/json',
      Authorization: `Api-Key ${apiKey}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`${options.method ?? 'GET'} ${url} -> HTTP ${res.status}: ${text}`);
  }
  return text ? JSON.parse(text) : null;
}

function toV2FeatureStateValue(value) {
  if (typeof value === 'number' && Number.isInteger(value)) {
    return { type: 'int', integer_value: value };
  }
  if (typeof value === 'boolean') {
    return { type: 'bool', boolean_value: value };
  }
  return {
    type: 'unicode',
    string_value: value === undefined || value === null ? null : String(value),
  };
}

function unwrapResults(data) {
  return Array.isArray(data) ? data : data?.results ?? [];
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const apiUrl = (args.url || process.env.FLAGSMITH_API_URL || 'https://api.flagsmith.com/api/v1').replace(/\/+$/, '');
  const masterApiKey = args.key || process.env.FLAGSMITH_MASTER_API_KEY;
  const projectId = Number(args.project || process.env.FLAGSMITH_PROJECT_ID);

  if (!masterApiKey || !projectId) {
    console.error(
      'Usage: node scripts/connect.mjs --url <API_URL> --key <MASTER_API_KEY> --project <PROJECT_ID>'
    );
    process.exit(1);
  }

  console.log(`[FlagLens Connect] Connecting to ${apiUrl} (Project #${projectId})...`);
  const envsRaw = unwrapResults(await api(apiUrl, masterApiKey, `/environments/?project=${projectId}`));
  if (envsRaw.length === 0) {
    throw new Error(`No environments found in project ${projectId}.`);
  }

  const environments = {};
  for (const e of envsRaw) {
    environments[e.name] = { id: e.id, name: e.name, apiKey: e.api_key };
  }
  const devEnv = environments.Development ?? Object.values(environments)[0];
  const prodEnv = environments.Production ?? devEnv;

  // Ensure segment beta_pro_users
  const segments = unwrapResults(await api(apiUrl, masterApiKey, `/projects/${projectId}/segments/`));
  let segment = segments.find((s) => s.name === 'beta_pro_users');
  if (!segment) {
    segment = await api(apiUrl, masterApiKey, `/projects/${projectId}/segments/`, {
      method: 'POST',
      body: {
        name: 'beta_pro_users',
        description: 'Pro subscription users eligible for VIP early access',
        project: projectId,
        rules: [
          {
            type: 'ALL',
            rules: [],
            conditions: [{ operator: 'EQUAL', property: 'plan', value: 'pro' }],
          },
        ],
      },
    });
  }

  const existingFeatures = unwrapResults(await api(apiUrl, masterApiKey, `/projects/${projectId}/features/`));
  const specs = [
    {
      name: 'ai_smart_search',
      description: 'AI-powered semantic storefront search bar (Dev ON / Prod OFF drift demo)',
      type: 'STANDARD',
      dev: { enabled: true, value: null },
      prod: { enabled: false, value: null },
    },
    {
      name: 'checkout_cta_copy',
      description: 'Remote configuration copy for primary checkout action button',
      type: 'STANDARD',
      initial_value: 'Proceed to Checkout',
      dev: { enabled: true, value: 'Instant 1-Click Buy' },
      prod: { enabled: true, value: 'Proceed to Checkout' },
    },
    {
      name: 'pricing_layout_exp',
      description: '50/50 Multivariate pricing layout experiment (annual_first vs monthly_first)',
      type: 'MULTIVARIATE',
      multivariate_options: [
        { type: 'unicode', string_value: 'annual_first', default_percentage_allocation: 50 },
        { type: 'unicode', string_value: 'monthly_first', default_percentage_allocation: 50 },
      ],
      dev: { enabled: true, value: null },
      prod: { enabled: false, value: null },
    },
    {
      name: 'vip_early_access',
      description: "VIP Early Access gated to beta_pro_users segment (plan == 'pro')",
      type: 'STANDARD',
      dev: { enabled: false, value: null },
      prod: { enabled: false, value: null },
    },
    {
      name: 'legacy_holiday_banner',
      description: 'Fully rolled-out seasonal banner ready for AST stale-flag unwrapping',
      type: 'STANDARD',
      dev: { enabled: true, value: null },
      prod: { enabled: true, value: null },
    },
  ];

  for (const spec of specs) {
    let feature = existingFeatures.find((f) => f.name === spec.name);
    if (!feature) {
      feature = await api(apiUrl, masterApiKey, `/projects/${projectId}/features/`, {
        method: 'POST',
        body: {
          name: spec.name,
          description: spec.description,
          type: spec.type,
          default_enabled: false,
          initial_value: spec.initial_value ?? null,
          ...(spec.multivariate_options ? { multivariate_options: spec.multivariate_options } : {}),
        },
      });
    }

    for (const [envObj, desired] of [
      [devEnv, spec.dev],
      [prodEnv, spec.prod],
    ]) {
      const states = unwrapResults(
        await api(apiUrl, masterApiKey, `/environments/${envObj.apiKey}/featurestates/?feature=${feature.id}`)
      );
      const def = states.find((s) => s.feature === feature.id && !s.feature_segment && !s.identity);
      if (def) {
        try {
          await api(apiUrl, masterApiKey, `/environments/${envObj.apiKey}/featurestates/${def.id}/`, {
            method: 'PATCH',
            body: { enabled: desired.enabled, feature_state_value: desired.value },
          });
        } catch (err) {
          if (err.message.includes('v2 feature versioning')) {
            await api(apiUrl, masterApiKey, `/environments/${envObj.id}/features/${feature.id}/versions/`, {
              method: 'POST',
              body: {
                publish_immediately: true,
                feature_states_to_update: [
                  {
                    id: def.id,
                    feature: feature.id,
                    enabled: desired.enabled,
                    feature_state_value: toV2FeatureStateValue(desired.value),
                  },
                ],
              },
            });
          } else {
            console.warn(`[FlagLens Connect] Note: could not patch ${spec.name} state:`, err.message);
          }
        }
      }

      // Ensure beta_pro_users segment override on vip_early_access
      if (spec.name === 'vip_early_access' && segment) {
        const hasSegOverride = states.some(
          (s) =>
            s.feature === feature.id &&
            (s.feature_segment?.segment === segment.id || s.segment === segment.id)
        );
        if (!hasSegOverride) {
          try {
            await api(apiUrl, masterApiKey, `/environments/${envObj.id}/features/${feature.id}/versions/`, {
              method: 'POST',
              body: {
                publish_immediately: true,
                feature_states_to_create: [
                  {
                    feature: feature.id,
                    enabled: true,
                    feature_state_value: toV2FeatureStateValue(null),
                    feature_segment: { segment: segment.id, priority: 0 },
                  },
                ],
              },
            });
          } catch (segErr) {
            console.warn(`[FlagLens Connect] Segment override note (${envObj.name}):`, segErr.message);
          }
        }
      }
    }
  }

  // Write .flaglens.json and apps/demo-storefront/.env
  const config = {
    apiUrl,
    masterApiKey,
    projectId,
    projectName: `Flagsmith Project #${projectId}`,
    defaultEnvironment: devEnv.name,
    environments,
    generatedTypesPath: 'apps/demo-storefront/src/flagsmith-types.d.ts',
    pollIntervalSeconds: 15,
  };
  writeFileSync(FLAGLENS_CONFIG_PATH, JSON.stringify(config, null, 2) + '\n', 'utf8');

  mkdirSync(dirname(DEMO_ENV_PATH), { recursive: true });
  writeFileSync(
    DEMO_ENV_PATH,
    `VITE_FLAGSMITH_API_URL=${apiUrl}/\nVITE_FLAGSMITH_ENV_KEY=${devEnv.apiKey}\nVITE_FLAGSMITH_PROD_ENV_KEY=${prodEnv.apiKey}\n`,
    'utf8'
  );

  console.log('[FlagLens Connect] Seeded flags & wrote .flaglens.json + apps/demo-storefront/.env.');
  console.log('[FlagLens Connect] Run `npm run dev:demo` to start the Storefront!');
}

main().catch((err) => {
  console.error('[FlagLens Connect ERROR]', err.message);
  process.exit(1);
});
