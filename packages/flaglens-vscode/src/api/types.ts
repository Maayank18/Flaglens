export type FeatureType = 'STANDARD' | 'MULTIVARIATE';

export interface MultivariateOption {
  id: number;
  feature?: number;
  type: 'unicode' | 'int' | 'bool' | 'float';
  string_value: string | null;
  integer_value: number | null;
  boolean_value: boolean | null;
  default_percentage_allocation: number;
}

export interface MultivariateFeatureStateValue {
  id: number;
  multivariate_feature_option: number;
  percentage_allocation: number;
}

export interface FlagsmithFeature {
  id: number;
  name: string;
  description: string | null;
  type: FeatureType;
  default_enabled: boolean;
  initial_value: string | number | boolean | null;
  created_date?: string;
  is_archived?: boolean;
  multivariate_options?: MultivariateOption[];
}

export interface FlagsmithEnvironmentConfig {
  id: number;
  name: string;
  apiKey: string;
}

export interface FeatureSegmentRef {
  id: number;
  feature: number;
  segment: number;
  environment: number;
  priority: number;
}

export interface FlagsmithFeatureState {
  id: number;
  feature: number;
  environment: number;
  enabled: boolean;
  feature_state_value: string | number | boolean | null;
  feature_segment: number | FeatureSegmentRef | null;
  identity: number | null;
  segment?: number | null;
  multivariate_feature_state_values?: MultivariateFeatureStateValue[];
}

export interface SegmentCondition {
  operator: string;
  property: string;
  value: string;
}

export interface SegmentRule {
  type: 'ALL' | 'ANY' | 'NONE';
  rules: SegmentRule[];
  conditions: SegmentCondition[];
}

export interface FlagsmithSegment {
  id: number;
  name: string;
  description: string | null;
  project: number;
  rules: SegmentRule[];
}

export interface EnvironmentFlagStateSummary {
  environmentId: number;
  environmentName: string;
  environmentApiKey: string;
  defaultState: FlagsmithFeatureState | null;
  segmentOverrides: Array<{
    featureState: FlagsmithFeatureState;
    segmentId: number;
    segmentName: string;
  }>;
  mvAllocations: Array<{
    optionId: number;
    value: string;
    percentage: number;
  }>;
}

export interface EnrichedFlag {
  feature: FlagsmithFeature;
  environments: Record<string, EnvironmentFlagStateSummary>;
  hasDrift: boolean;
  allEnabled: boolean;
}

export interface IdentityTraitInput {
  trait_key: string;
  trait_value: string | number | boolean;
  transient: boolean;
}

export interface IdentityEvaluationFlag {
  id?: number;
  feature: {
    id: number;
    name: string;
    type?: FeatureType;
  };
  enabled: boolean;
  feature_state_value: string | number | boolean | null;
}

export interface IdentityEvaluationResponse {
  flags: IdentityEvaluationFlag[];
  traits: Array<{
    trait_key: string;
    trait_value: string | number | boolean;
  }>;
  identifier?: string;
}

export interface FlagLensConfig {
  apiUrl: string;
  masterApiKey: string;
  organisationId?: number;
  projectId: number;
  projectName?: string;
  defaultEnvironment: string;
  environments: Record<string, FlagsmithEnvironmentConfig>;
  generatedTypesPath: string;
  pollIntervalSeconds: number;
  source: 'file' | 'settings';
}
