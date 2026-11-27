import {
  EnrichedFlag,
  EnvironmentFlagStateSummary,
  FlagLensConfig,
  FlagsmithEnvironmentConfig,
  FlagsmithFeature,
  FlagsmithFeatureState,
  FlagsmithSegment,
  IdentityEvaluationResponse,
  IdentityTraitInput,
  MultivariateOption,
} from './types.js';

interface PaginatedResponse<T> {
  count?: number;
  next?: string | null;
  results?: T[];
}

export class FlagsmithApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly url: string,
    message: string
  ) {
    super(`Flagsmith API ${status} (${url}): ${message}`);
    this.name = 'FlagsmithApiError';
  }
}

export class FlagsmithClient {
  private readonly v2Envs = new Set<string>();

  constructor(private readonly config: FlagLensConfig) {}

  private get baseUrl(): string {
    return this.config.apiUrl.replace(/\/+$/, '');
  }

  private async requestJson<T>(
    pathOrUrl: string,
    options: {
      method?: string;
      headers?: Record<string, string>;
      body?: unknown;
    } = {}
  ): Promise<T> {
    const url = pathOrUrl.startsWith('http')
      ? pathOrUrl
      : `${this.baseUrl}${pathOrUrl.startsWith('/') ? '' : '/'}${pathOrUrl}`;

    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...options.headers,
    };

    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    const res = await fetch(url, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });

    const text = await res.text();
    if (!res.ok) {
      throw new FlagsmithApiError(res.status, url, text || res.statusText);
    }

    if (!text) {
      return undefined as T;
    }
    return JSON.parse(text) as T;
  }

  private async listAll<T>(path: string, headers: Record<string, string>): Promise<T[]> {
    const items: T[] = [];
    let nextUrl: string | null = path;

    while (nextUrl) {
      const data: T[] | PaginatedResponse<T> = await this.requestJson(nextUrl, { headers });
      if (Array.isArray(data)) {
        items.push(...data);
        nextUrl = null;
      } else if (data && Array.isArray(data.results)) {
        items.push(...data.results);
        nextUrl = data.next ?? null;
      } else {
        nextUrl = null;
      }
    }

    return items;
  }

  private get managementHeaders(): Record<string, string> {
    if (!this.config.masterApiKey) {
      throw new Error('FlagLens masterApiKey is not configured.');
    }
    return {
      Authorization: `Api-Key ${this.config.masterApiKey}`,
    };
  }

  async listProjectEnvironments(): Promise<FlagsmithEnvironmentConfig[]> {
    interface RawEnv {
      id: number;
      name: string;
      api_key: string;
    }
    const raw = await this.listAll<RawEnv>(
      `/environments/?project=${this.config.projectId}`,
      this.managementHeaders
    );
    return raw.map((e) => ({ id: e.id, name: e.name, apiKey: e.api_key }));
  }

  async listFeatures(): Promise<FlagsmithFeature[]> {
    return this.listAll<FlagsmithFeature>(
      `/projects/${this.config.projectId}/features/`,
      this.managementHeaders
    );
  }

  async listMultivariateOptions(featureId: number): Promise<MultivariateOption[]> {
    return this.listAll<MultivariateOption>(
      `/projects/${this.config.projectId}/features/${featureId}/mv-options/`,
      this.managementHeaders
    );
  }

  async listSegments(): Promise<FlagsmithSegment[]> {
    return this.listAll<FlagsmithSegment>(
      `/projects/${this.config.projectId}/segments/`,
      this.managementHeaders
    );
  }

  async listEnvironmentFeatureStates(
    envApiKey: string,
    featureId?: number
  ): Promise<FlagsmithFeatureState[]> {
    const query = featureId !== undefined ? `?feature=${featureId}` : '';
    return this.listAll<FlagsmithFeatureState>(
      `/environments/${envApiKey}/featurestates/${query}`,
      this.managementHeaders
    );
  }

  async createFeature(params: {
    name: string;
    description?: string;
    default_enabled?: boolean;
    initial_value?: string | number | boolean | null;
    type?: 'STANDARD' | 'MULTIVARIATE';
  }): Promise<FlagsmithFeature> {
    return this.requestJson<FlagsmithFeature>(
      `/projects/${this.config.projectId}/features/`,
      {
        method: 'POST',
        headers: this.managementHeaders,
        body: {
          name: params.name,
          description: params.description ?? 'Created via FlagLens Quick-Fix',
          default_enabled: params.default_enabled ?? true,
          initial_value: params.initial_value ?? null,
          type: params.type ?? 'STANDARD',
        },
      }
    );
  }

  private toV2FeatureStateValue(
    value: string | number | boolean | null | undefined
  ): Record<string, unknown> {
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

  private async publishV2FeatureState(
    environmentId: number,
    featureId: number,
    featureStateId: number,
    enabled: boolean,
    value: string | number | boolean | null | undefined
  ): Promise<void> {
    await this.requestJson(
      `/environments/${environmentId}/features/${featureId}/versions/`,
      {
        method: 'POST',
        headers: this.managementHeaders,
        body: {
          publish_immediately: true,
          feature_states_to_update: [
            {
              id: featureStateId,
              feature: featureId,
              enabled,
              feature_state_value: this.toV2FeatureStateValue(value),
            },
          ],
        },
      }
    );
  }

  private async resolveCurrentDefaultStateId(
    envApiKey: string,
    featureId: number
  ): Promise<number | null> {
    const states = await this.listAll<FlagsmithFeatureState>(
      `/environments/${envApiKey}/featurestates/?feature=${featureId}`,
      this.managementHeaders
    );
    const def = states.find((s) => s.feature === featureId && !s.feature_segment && !s.identity);
    return def?.id ?? null;
  }

  async patchFeatureState(
    envApiKey: string,
    featureStateId: number,
    patch: {
      enabled: boolean;
      feature_state_value?: string | number | boolean | null;
      environmentId?: number;
      featureId?: number;
    }
  ): Promise<FlagsmithFeatureState | void> {
    if (this.v2Envs.has(envApiKey) && patch.environmentId && patch.featureId) {
      try {
        await this.publishV2FeatureState(
          patch.environmentId,
          patch.featureId,
          featureStateId,
          patch.enabled,
          patch.feature_state_value
        );
        return;
      } catch (err) {
        if (err instanceof FlagsmithApiError && err.status === 404) {
          const freshId = await this.resolveCurrentDefaultStateId(envApiKey, patch.featureId);
          if (freshId) {
            await this.publishV2FeatureState(
              patch.environmentId,
              patch.featureId,
              freshId,
              patch.enabled,
              patch.feature_state_value
            );
            return;
          }
        }
        throw err;
      }
    }

    try {
      return await this.requestJson<FlagsmithFeatureState>(
        `/environments/${envApiKey}/featurestates/${featureStateId}/`,
        {
          method: 'PATCH',
          headers: this.managementHeaders,
          body: {
            enabled: patch.enabled,
            feature_state_value: patch.feature_state_value ?? null,
          },
        }
      );
    } catch (err) {
      if (
        err instanceof FlagsmithApiError &&
        err.status === 400 &&
        err.message.includes('v2 feature versioning') &&
        patch.environmentId &&
        patch.featureId
      ) {
        this.v2Envs.add(envApiKey);
        await this.publishV2FeatureState(
          patch.environmentId,
          patch.featureId,
          featureStateId,
          patch.enabled,
          patch.feature_state_value
        );
        return;
      }
      if (err instanceof FlagsmithApiError && err.status === 404 && patch.featureId) {
        const freshId = await this.resolveCurrentDefaultStateId(envApiKey, patch.featureId);
        if (freshId && freshId !== featureStateId) {
          return this.patchFeatureState(envApiKey, freshId, patch);
        }
      }
      throw err;
    }
  }

  /**
   * Calls the public SDK Evaluation API with transient=true so identity
   * evaluations never pollute the self-hosted Postgres database.
   */
  async evaluateTransientIdentity(params: {
    environmentApiKey: string;
    identifier: string;
    traits: IdentityTraitInput[];
  }): Promise<IdentityEvaluationResponse> {
    return this.requestJson<IdentityEvaluationResponse>('/identities/', {
      method: 'POST',
      headers: {
        'X-Environment-Key': params.environmentApiKey,
      },
      body: {
        identifier: params.identifier,
        transient: true,
        traits: params.traits.map((t) => ({
          trait_key: t.trait_key,
          trait_value: t.trait_value,
          transient: true,
        })),
      },
    });
  }

  async fetchProjectSnapshot(): Promise<{
    environments: Record<string, FlagsmithEnvironmentConfig>;
    segments: FlagsmithSegment[];
    flags: EnrichedFlag[];
  }> {
    let environments = this.config.environments;
    if (Object.keys(environments).length === 0) {
      const fetchedEnvs = await this.listProjectEnvironments();
      environments = Object.fromEntries(fetchedEnvs.map((e) => [e.name, e]));
    }

    const [rawFeatures, segments] = await Promise.all([
      this.listFeatures(),
      this.listSegments(),
    ]);

    const features = await Promise.all(
      rawFeatures.map(async (feat) => {
        if (
          feat.type === 'MULTIVARIATE' &&
          (!feat.multivariate_options || feat.multivariate_options.length === 0)
        ) {
          try {
            const mvOptions = await this.listMultivariateOptions(feat.id);
            return { ...feat, multivariate_options: mvOptions };
          } catch {
            return feat;
          }
        }
        return feat;
      })
    );

    const segmentById = new Map<number, FlagsmithSegment>(segments.map((s) => [s.id, s]));

    const envEntries = Object.values(environments);
    const statesByEnvKey = new Map<string, FlagsmithFeatureState[]>();
    await Promise.all(
      envEntries.map(async (env) => {
        const states = await this.listEnvironmentFeatureStates(env.apiKey);
        statesByEnvKey.set(env.apiKey, states);
      })
    );

    const flags: EnrichedFlag[] = features.map((feature) => {
      const envSummaries: Record<string, EnvironmentFlagStateSummary> = {};
      const mvOptionMap = new Map<number, MultivariateOption>(
        (feature.multivariate_options ?? []).map((o) => [o.id, o])
      );

      for (const env of envEntries) {
        const allStates = (statesByEnvKey.get(env.apiKey) ?? []).filter(
          (s) => s.feature === feature.id && !s.identity
        );

        const defaultState =
          allStates.find((s) => !s.feature_segment && !s.segment) ?? null;

        const segmentOverrides = allStates
          .filter((s) => Boolean(s.feature_segment) || Boolean(s.segment))
          .map((s) => {
            const segId =
              typeof s.feature_segment === 'object' && s.feature_segment !== null
                ? s.feature_segment.segment
                : s.segment ?? 0;
            const seg = segmentById.get(segId);
            return {
              featureState: s,
              segmentId: segId,
              segmentName: seg?.name ?? `Segment #${segId}`,
            };
          });

        const mvAllocations = (defaultState?.multivariate_feature_state_values ?? []).map(
          (mv) => {
            const opt = mvOptionMap.get(mv.multivariate_feature_option);
            const rawVal =
              opt?.string_value ??
              (opt?.integer_value !== null && opt?.integer_value !== undefined
                ? String(opt.integer_value)
                : opt?.boolean_value !== null && opt?.boolean_value !== undefined
                  ? String(opt.boolean_value)
                  : `option_${mv.multivariate_feature_option}`);
            return {
              optionId: mv.multivariate_feature_option,
              value: rawVal,
              percentage: mv.percentage_allocation,
            };
          }
        );

        // Fallback if Flagsmith returns mv_options on feature without per-state allocations
        if (mvAllocations.length === 0 && (feature.multivariate_options?.length ?? 0) > 0) {
          for (const opt of feature.multivariate_options ?? []) {
            mvAllocations.push({
              optionId: opt.id,
              value:
                opt.string_value ??
                String(opt.integer_value ?? opt.boolean_value ?? `option_${opt.id}`),
              percentage: opt.default_percentage_allocation,
            });
          }
        }

        envSummaries[env.name] = {
          environmentId: env.id,
          environmentName: env.name,
          environmentApiKey: env.apiKey,
          defaultState,
          segmentOverrides,
          mvAllocations,
        };
      }

      const envValues = Object.values(envSummaries);
      const enabledSet = new Set(envValues.map((e) => Boolean(e.defaultState?.enabled)));
      const valueSet = new Set(
        envValues.map((e) => JSON.stringify(e.defaultState?.feature_state_value ?? null))
      );
      const hasDrift =
        envValues.length > 1 && (enabledSet.size > 1 || valueSet.size > 1);
      const allEnabled =
        envValues.length > 0 && envValues.every((e) => Boolean(e.defaultState?.enabled));

      return {
        feature,
        environments: envSummaries,
        hasDrift,
        allEnabled,
      };
    });

    return { environments, segments, flags };
  }
}
