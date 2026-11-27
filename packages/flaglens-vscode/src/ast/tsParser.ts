import ts from 'typescript';
import { FlagReference } from './types.js';

function getScriptKind(fileName: string): ts.ScriptKind {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (lower.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) {
    return ts.ScriptKind.JS;
  }
  return ts.ScriptKind.TS;
}

function getCalleeName(expr: ts.LeftHandSideExpression): string | null {
  if (ts.isIdentifier(expr)) {
    return expr.text;
  }
  if (ts.isPropertyAccessExpression(expr)) {
    return expr.name.text;
  }
  return null;
}

function getLineAndCol(
  sourceFile: ts.SourceFile,
  pos: number
): { line: number; column: number } {
  const lc = sourceFile.getLineAndCharacterOfPosition(pos);
  return { line: lc.line, column: lc.character };
}

/**
 * Parses JS/TS/JSX/TSX source text using the official TypeScript Compiler API
 * and returns all detected Flagsmith feature flag references.
 */
export function scanTypeScriptFlags(sourceText: string, fileName = 'file.tsx'): FlagReference[] {
  const sourceFile = ts.createSourceFile(
    fileName,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    getScriptKind(fileName)
  );

  const refs: FlagReference[] = [];
  const flagsObjectBindings = new Set<string>();
  const destructuredFlagVars = new Map<string, string>(); // localVar -> flagKey

  function addRef(
    key: string,
    kind: FlagReference['kind'],
    exprNode: ts.Node,
    keyNode: ts.Node
  ) {
    const keyStart = keyNode.getStart(sourceFile);
    const keyEnd = keyNode.getEnd();
    const { line, column } = getLineAndCol(sourceFile, keyStart);
    refs.push({
      key,
      kind,
      start: exprNode.getStart(sourceFile),
      end: exprNode.getEnd(),
      keyStart,
      keyEnd,
      line,
      column,
    });
  }

  function visit(node: ts.Node) {
    // 1. Track bindings from `const flags = useFlags([...])` or `const { my_flag } = useFlags([...])`
    if (
      ts.isVariableDeclaration(node) &&
      node.initializer &&
      ts.isCallExpression(node.initializer)
    ) {
      const callee = getCalleeName(node.initializer.expression);
      if (callee === 'useFlags') {
        if (ts.isIdentifier(node.name)) {
          flagsObjectBindings.add(node.name.text);
        } else if (ts.isObjectBindingPattern(node.name)) {
          for (const elem of node.name.elements) {
            if (ts.isIdentifier(elem.name)) {
              const flagKey =
                elem.propertyName && ts.isIdentifier(elem.propertyName)
                  ? elem.propertyName.text
                  : elem.name.text;
              destructuredFlagVars.set(elem.name.text, flagKey);
            }
          }
        }
      }
    }

    // 2. Detect call expressions: hasFeature, getValue, useFlags, useExperiment
    if (ts.isCallExpression(node)) {
      const callee = getCalleeName(node.expression);

      if (callee === 'hasFeature' || callee === 'getValue' || callee === 'useExperiment') {
        const arg0 = node.arguments[0];
        if (arg0 && ts.isStringLiteralLike(arg0) && arg0.text.trim().length > 0) {
          addRef(arg0.text, callee, node, arg0);
        }
      } else if (callee === 'useFlags') {
        const arg0 = node.arguments[0];
        if (arg0 && ts.isArrayLiteralExpression(arg0)) {
          for (const elem of arg0.elements) {
            if (ts.isStringLiteralLike(elem) && elem.text.trim().length > 0) {
              addRef(elem.text, 'useFlags', node, elem);
            }
          }
        }
      }
    }

    // 3. Detect `flags.flag_name.enabled` or `flags.flag_name.value` and destructured `flag_name.enabled`
    if (ts.isPropertyAccessExpression(node)) {
      const propName = node.name.text;
      if (propName === 'enabled' || propName === 'value') {
        if (ts.isPropertyAccessExpression(node.expression)) {
          const inner = node.expression;
          if (ts.isIdentifier(inner.expression) && flagsObjectBindings.has(inner.expression.text)) {
            addRef(inner.name.text, 'destructuredFlag', node, inner.name);
          }
        } else if (ts.isIdentifier(node.expression)) {
          const mappedKey = destructuredFlagVars.get(node.expression.text);
          if (mappedKey) {
            addRef(mappedKey, 'destructuredFlag', node, node.expression);
          }
        }
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);

  // Deduplicate exact same key + keyStart if visited via overlapping patterns
  const seen = new Set<string>();
  return refs.filter((r) => {
    const sig = `${r.key}:${r.keyStart}:${r.kind}`;
    if (seen.has(sig)) return false;
    seen.add(sig);
    return true;
  });
}
