import { FlagReference } from './types.js';

const PY_FLAG_CALL_REGEX =
  /\b(is_feature_enabled|get_feature_value)\s*\(\s*(['"])([a-zA-Z0-9_.-]+)\2/g;

/**
 * Scans Python source files for Flagsmith SDK calls:
 *   - is_feature_enabled('flag_key')
 *   - get_feature_value('flag_key')
 * Ignores single-line comments starting with `#`.
 */
export function scanPythonFlags(sourceText: string): FlagReference[] {
  const refs: FlagReference[] = [];
  const lines = sourceText.split(/\r?\n/);
  let offset = 0;

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const lineText = lines[lineIdx];
    const trimmed = lineText.trimStart();
    if (!trimmed.startsWith('#')) {
      // Strip trailing inline comment outside quotes crudely if `#` is after match
      PY_FLAG_CALL_REGEX.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = PY_FLAG_CALL_REGEX.exec(lineText)) !== null) {
        const fnName = match[1];
        const key = match[3];
        const matchStartInLine = match.index;
        const hashIdx = lineText.indexOf('#');
        if (hashIdx !== -1 && hashIdx < matchStartInLine) {
          continue;
        }
        const keyOffsetInMatch = match[0].lastIndexOf(key);
        const keyStart = offset + matchStartInLine + keyOffsetInMatch;
        const keyEnd = keyStart + key.length;

        refs.push({
          key,
          kind: fnName === 'is_feature_enabled' ? 'pyIsFeatureEnabled' : 'pyGetFeatureValue',
          start: offset + matchStartInLine,
          end: offset + matchStartInLine + match[0].length,
          keyStart,
          keyEnd,
          line: lineIdx,
          column: matchStartInLine,
        });
      }
    }
    // Account for \n or \r\n length accurately
    const newlineMatch = sourceText.slice(offset + lineText.length).match(/^\r?\n/);
    offset += lineText.length + (newlineMatch ? newlineMatch[0].length : 0);
  }

  return refs;
}
