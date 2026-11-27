export type FlagCallKind =
  | 'hasFeature'
  | 'getValue'
  | 'useFlags'
  | 'useExperiment'
  | 'destructuredFlag'
  | 'pyIsFeatureEnabled'
  | 'pyGetFeatureValue';

export interface FlagReference {
  key: string;
  kind: FlagCallKind;
  /** 0-based start offset of the entire expression or flag key literal */
  start: number;
  /** 0-based end offset */
  end: number;
  /** 0-based start/end of the flag key token itself (for diagnostics squiggles) */
  keyStart: number;
  keyEnd: number;
  /** 0-based line number */
  line: number;
  /** 0-based column */
  column: number;
}

export interface UnwrapEdit {
  start: number;
  end: number;
  replacement: string;
  description: string;
}
