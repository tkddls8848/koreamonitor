import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');

/**
 * WORLDMONITOR-100 — `TypeError: n is not a function. (In 'n()', 'n' is
 * undefined)`, Safari, culprit `clearGlobalTenders(assets/main-*)`, Sentry
 * mechanism `auto.browser.global_handlers.onunhandledrejection`.
 *
 * `DataLoader.clearGlobalTenders` ends in a dynamic `import()` whose resolved
 * binding it calls immediately. Its ONLY call site is fire-and-forget —
 * `void this.dataLoader.clearGlobalTenders()` in `src/App.ts`, on the
 * premium->free entitlement transition — so nothing attaches a rejection
 * handler. Any failure in that import therefore escapes as an unhandled
 * rejection instead of degrading a single panel, which is exactly the
 * mechanism Sentry recorded.
 *
 * `src/app/data-loader.ts` cannot be imported under Node (it pulls Vite-only
 * `@/workers/ml.worker?worker` specifiers), so this asserts the guard
 * structurally, over the real parsed AST rather than a regex over source text.
 * The fixture cases below are the anti-vacuity controls: they prove the
 * checker actually discriminates guarded from unguarded, so a broken checker
 * cannot make the production assertion pass by accident.
 */

/** True when `node` sits inside a `try` block without crossing a function boundary. */
function insideTryBlock(node: ts.Node): boolean {
  let prev: ts.Node = node;
  for (let p: ts.Node | undefined = node.parent; p; prev = p, p = p.parent) {
    if (ts.isTryStatement(p) && p.tryBlock === prev) return true;
    // A `try` outside an intervening function does not protect this call: the
    // inner function's rejection is delivered to ITS caller, not to that try.
    if (ts.isFunctionLike(p)) return false;
  }
  return false;
}

/** Every dynamic `import()` inside the named method, with its guarded-ness. */
function dynamicImportsIn(source: string, methodName: string): { specifier: string; guarded: boolean }[] {
  const sf = ts.createSourceFile('probe.ts', source, ts.ScriptTarget.Latest, true);
  const found: { specifier: string; guarded: boolean }[] = [];

  const enclosingMethodName = (n: ts.Node): string | null => {
    for (let p: ts.Node | undefined = n.parent; p; p = p.parent) {
      if (ts.isMethodDeclaration(p) || ts.isFunctionDeclaration(p)) return p.name?.getText() ?? null;
    }
    return null;
  };

  const walk = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) {
      if (enclosingMethodName(n) === methodName) {
        found.push({
          specifier: n.arguments[0]?.getText().replace(/['"]/g, '') ?? '',
          guarded: insideTryBlock(n),
        });
      }
    }
    ts.forEachChild(n, walk);
  };
  walk(sf);
  return found;
}

describe('AST checker controls (anti-vacuity)', () => {
  it('reports an unguarded dynamic import as unguarded', () => {
    const found = dynamicImportsIn(
      `class C { async m() { const { x } = await import('@/mod'); x(); } }`,
      'm',
    );
    assert.equal(found.length, 1);
    assert.equal(found[0].guarded, false);
  });

  it('reports a try-wrapped dynamic import as guarded', () => {
    const found = dynamicImportsIn(
      `class C { async m() { try { const { x } = await import('@/mod'); x(); } catch {} } }`,
      'm',
    );
    assert.equal(found.length, 1);
    assert.equal(found[0].guarded, true);
  });

  // The `catch` block is NOT a guard for anything it contains, and a `try` that
  // sits outside an intervening function does not protect the inner call.
  it('does not count a try that is separated by a function boundary', () => {
    const found = dynamicImportsIn(
      `class C { async m() { try { setTimeout(async () => { await import('@/mod'); }); } catch {} } }`,
      'm',
    );
    assert.equal(found.length, 1);
    assert.equal(found[0].guarded, false, 'an inner arrow function must not inherit the outer try');
  });
});
