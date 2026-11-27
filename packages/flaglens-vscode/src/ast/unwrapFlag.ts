import ts from 'typescript';
import { UnwrapEdit } from './types.js';

function getScriptKind(fileName: string): ts.ScriptKind {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (lower.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) {
    return ts.ScriptKind.JS;
  }
  return ts.ScriptKind.TS;
}

/**
 * Checks whether an expression is a Flagsmith feature check for `flagKey`,
 * returning { matched: true, negated: boolean } when matched.
 * Supports:
 *   - flagsmith.hasFeature('key')
 *   - flags.key.enabled
 *   - key.enabled (destructured)
 *   - !flagsmith.hasFeature('key')
 */
function matchFlagCondition(
  expr: ts.Expression,
  flagKey: string
): { matched: boolean; negated: boolean } {
  const unwrapped = ts.isParenthesizedExpression(expr) ? expr.expression : expr;

  if (ts.isPrefixUnaryExpression(unwrapped) && unwrapped.operator === ts.SyntaxKind.ExclamationToken) {
    const inner = matchFlagCondition(unwrapped.operand, flagKey);
    return inner.matched ? { matched: true, negated: !inner.negated } : inner;
  }

  if (ts.isCallExpression(unwrapped)) {
    const callee = ts.isPropertyAccessExpression(unwrapped.expression)
      ? unwrapped.expression.name.text
      : ts.isIdentifier(unwrapped.expression)
        ? unwrapped.expression.text
        : null;

    if (callee === 'hasFeature') {
      const arg0 = unwrapped.arguments[0];
      if (arg0 && ts.isStringLiteralLike(arg0) && arg0.text === flagKey) {
        return { matched: true, negated: false };
      }
    }
  }

  if (ts.isPropertyAccessExpression(unwrapped) && unwrapped.name.text === 'enabled') {
    if (
      ts.isPropertyAccessExpression(unwrapped.expression) &&
      unwrapped.expression.name.text === flagKey
    ) {
      return { matched: true, negated: false };
    }
    if (ts.isIdentifier(unwrapped.expression) && unwrapped.expression.text === flagKey) {
      return { matched: true, negated: false };
    }
  }

  return { matched: false, negated: false };
}

function getIndentOfPos(sourceText: string, pos: number): string {
  const lineStart = sourceText.lastIndexOf('\n', pos - 1) + 1;
  const prefix = sourceText.slice(lineStart, pos);
  const m = prefix.match(/^[\t ]*/);
  return m ? m[0] : '';
}

function unwrapStatementText(stmt: ts.Statement, sourceText: string, targetIndent: string): string {
  if (!ts.isBlock(stmt)) {
    return stmt.getText().trim();
  }

  if (stmt.statements.length === 0) {
    return '';
  }

  // Extract body inside `{ ... }` and re-indent cleanly to match the replaced `if` statement
  const rawLines = stmt.statements.map((s) => {
    const start = s.getStart();
    const origIndent = getIndentOfPos(sourceText, start);
    const lines = s.getText().split(/\r?\n/);
    return lines
      .map((line, idx) => {
        if (idx === 0) {
          return `${targetIndent}${line}`;
        }
        if (origIndent && line.startsWith(origIndent)) {
          return `${targetIndent}${line.slice(origIndent.length)}`;
        }
        return line;
      })
      .join('\n');
  });

  return rawLines.join('\n').trimStart();
}

/**
 * Computes safe AST-based edits to unwrap a stale feature flag (`flagKey`).
 * Handles:
 *   1. `if (flagsmith.hasFeature('key')) { A } else { B }` -> `A` (or `B`)
 *   2. `flagsmith.hasFeature('key') ? A : B` -> `A` (or `B`)
 *   3. `{flagsmith.hasFeature('key') && <JSX />}` -> `{<JSX />}` (or removes expression)
 */
export function computeUnwrapEdits(
  sourceText: string,
  flagKey: string,
  options: { fileName?: string; keepEnabled?: boolean; targetLine?: number } = {}
): UnwrapEdit[] {
  const fileName = options.fileName ?? 'file.tsx';
  const keepEnabled = options.keepEnabled ?? true;
  const sourceFile = ts.createSourceFile(
    fileName,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    getScriptKind(fileName)
  );

  const edits: UnwrapEdit[] = [];

  function matchesTargetLine(node: ts.Node): boolean {
    if (options.targetLine === undefined) return true;
    const startLine = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line;
    const endLine = sourceFile.getLineAndCharacterOfPosition(node.getEnd()).line;
    return options.targetLine >= startLine && options.targetLine <= endLine;
  }

  function visit(node: ts.Node) {
    // 1. IfStatement
    if (ts.isIfStatement(node)) {
      const cond = matchFlagCondition(node.expression, flagKey);
      if (cond.matched && matchesTargetLine(node)) {
        const useThen = cond.negated ? !keepEnabled : keepEnabled;
        const targetIndent = getIndentOfPos(sourceText, node.getStart(sourceFile));

        if (useThen) {
          const replacement = unwrapStatementText(node.thenStatement, sourceText, targetIndent);
          edits.push({
            start: node.getStart(sourceFile),
            end: node.getEnd(),
            replacement,
            description: `Unwrap if-statement for "${flagKey}" (keep enabled branch)`,
          });
        } else if (node.elseStatement) {
          const replacement = unwrapStatementText(node.elseStatement, sourceText, targetIndent);
          edits.push({
            start: node.getStart(sourceFile),
            end: node.getEnd(),
            replacement,
            description: `Unwrap if-statement for "${flagKey}" (keep disabled branch)`,
          });
        } else {
          // Remove entire `if (...) { ... }` statement and its trailing line whitespace
          let start = node.getStart(sourceFile);
          let end = node.getEnd();
          const lineStart = sourceText.lastIndexOf('\n', start - 1) + 1;
          if (/^[ \t]*$/.test(sourceText.slice(lineStart, start))) {
            start = lineStart;
          }
          const trailingMatch = sourceText.slice(end).match(/^[ \t]*\r?\n/);
          if (trailingMatch) {
            end += trailingMatch[0].length;
          }
          edits.push({
            start,
            end,
            replacement: '',
            description: `Remove dead if-statement for "${flagKey}"`,
          });
        }
        return;
      }
    }

    // 2. ConditionalExpression: `cond ? A : B`
    if (ts.isConditionalExpression(node)) {
      const cond = matchFlagCondition(node.condition, flagKey);
      if (cond.matched && matchesTargetLine(node)) {
        const useTrue = cond.negated ? !keepEnabled : keepEnabled;
        const keptNode = useTrue ? node.whenTrue : node.whenFalse;
        edits.push({
          start: node.getStart(sourceFile),
          end: node.getEnd(),
          replacement: keptNode.getText(sourceFile),
          description: `Unwrap ternary for "${flagKey}"`,
        });
        return;
      }
    }

    // 3. BinaryExpression `cond && expr` (including JSX `{flagsmith.hasFeature('key') && <JSX />}`)
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
    ) {
      const cond = matchFlagCondition(node.left, flagKey);
      if (cond.matched && matchesTargetLine(node)) {
        const isTruthy = cond.negated ? !keepEnabled : keepEnabled;
        const parent = node.parent;
        if (ts.isJsxExpression(parent)) {
          if (isTruthy) {
            // Keep `{<JSX />}` or unwrap directly if parent is inside JsxElement
            edits.push({
              start: node.getStart(sourceFile),
              end: node.getEnd(),
              replacement: node.right.getText(sourceFile),
              description: `Unwrap JSX guard for "${flagKey}"`,
            });
          } else {
            // Remove entire `{cond && <JSX />}` plus leading spaces on the line if standalone
            let start = parent.getStart(sourceFile);
            let end = parent.getEnd();
            const lineStart = sourceText.lastIndexOf('\n', start - 1) + 1;
            if (/^[ \t]*$/.test(sourceText.slice(lineStart, start))) {
              start = lineStart;
            }
            const trailingMatch = sourceText.slice(end).match(/^[ \t]*\r?\n/);
            if (trailingMatch) {
              end += trailingMatch[0].length;
            }
            edits.push({
              start,
              end,
              replacement: '',
              description: `Remove disabled JSX guard for "${flagKey}"`,
            });
          }
        } else {
          edits.push({
            start: node.getStart(sourceFile),
            end: node.getEnd(),
            replacement: isTruthy ? node.right.getText(sourceFile) : 'false',
            description: `Unwrap logical-AND guard for "${flagKey}"`,
          });
        }
        return;
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return edits;
}

export function applyUnwrapEdits(sourceText: string, edits: UnwrapEdit[]): string {
  const sorted = [...edits].sort((a, b) => b.start - a.start);
  let result = sourceText;
  for (const edit of sorted) {
    result = result.slice(0, edit.start) + edit.replacement + result.slice(edit.end);
  }
  return result;
}
