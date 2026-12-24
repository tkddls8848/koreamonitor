import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const __dirname = dirname(fileURLToPath(import.meta.url));

const VARIANT_FILES = ['full', 'finance', 'commodity', 'energy', ];
const PANEL_WIDE_CLASS_RE = /className:\s*['"][^'"]*\bpanel-wide\b/;
const COMPONENT_SOURCE_RE = /\.tsx?$/;

function callExpressions(source) {
  const sourceFile = ts.createSourceFile('App.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  assert.deepStrictEqual(sourceFile.parseDiagnostics, [], 'App.ts call-site extraction must parse cleanly');
  const calls = [];
  const walk = (node) => {
    if (ts.isCallExpression(node)) calls.push({ node, sourceFile });
    node.forEachChild(walk);
  };
  walk(sourceFile);
  return calls;
}

function literalFirstArgument(call) {
  return ts.isStringLiteralLike(call.arguments[0]) ? call.arguments[0].text : null;
}

function callName(node, sourceFile) {
  if (ts.isIdentifier(node.expression)) return node.expression.text;
  if (ts.isPropertyAccessExpression(node.expression)) return node.expression.name.text;
  return node.expression.getText(sourceFile);
}

function panelFetchIds(callback, sourceFile) {
  const ids = new Set();
  const aliasIds = new Map();
  const stateObjects = new Set(['this.state']);
  const panelCollections = new Set(['this.state.panels']);
  let changed = true;
  while (changed) {
    changed = false;
    callback.forEachChild(function collectAliases(node) {
      if (ts.isVariableDeclaration(node) && node.initializer) {
        const initializer = unwrapExpression(node.initializer);
        const initializerText = initializer.getText(sourceFile);
        if (ts.isIdentifier(node.name)) {
          if (stateObjects.has(initializerText) && !stateObjects.has(node.name.text)) {
            stateObjects.add(node.name.text);
            changed = true;
          }
          if (
            (panelCollections.has(initializerText)
              || (ts.isPropertyAccessExpression(initializer)
                && initializer.name.text === 'panels'
                && stateObjects.has(unwrapExpression(initializer.expression).getText(sourceFile))))
            && !panelCollections.has(node.name.text)
          ) {
            panelCollections.add(node.name.text);
            changed = true;
          }
          const panelId = panelAccessId(initializer, panelCollections);
          if (panelId && aliasIds.get(node.name.text) !== panelId) {
            aliasIds.set(node.name.text, panelId);
            changed = true;
          }
        }
        if (ts.isObjectBindingPattern(node.name) && stateObjects.has(initializerText)) {
          for (const element of node.name.elements) {
            if (!ts.isIdentifier(element.name)) continue;
            const property = element.propertyName ?? element.name;
            if ((ts.isIdentifier(property) || ts.isStringLiteralLike(property)) && property.text === 'panels'
              && !panelCollections.has(element.name.text)) {
              panelCollections.add(element.name.text);
              changed = true;
            }
          }
        }
      }
      node.forEachChild(collectAliases);
    });
  }

  const unresolvedReceivers = new Set();
  callback.forEachChild(function collectFetchCalls(node) {
    if (ts.isCallExpression(node)) {
      let receiver = null;
      let methodName = null;
      if (ts.isPropertyAccessExpression(node.expression)) {
        receiver = unwrapExpression(node.expression.expression);
        methodName = node.expression.name.text;
      } else if (ts.isElementAccessExpression(node.expression)) {
        receiver = unwrapExpression(node.expression.expression);
        methodName = ts.isStringLiteralLike(node.expression.argumentExpression)
          ? node.expression.argumentExpression.text
          : null;
      }
      if (receiver) {
        const panelId = panelAccessId(receiver, panelCollections)
          || (ts.isIdentifier(receiver) ? aliasIds.get(receiver.text) : null);
        if (methodName === 'fetchData') {
          if (panelId) ids.add(panelId);
          else unresolvedReceivers.add(receiver.getText(sourceFile));
        } else if (methodName === null && panelId) {
          unresolvedReceivers.add(`${receiver.getText(sourceFile)}[computed method]`);
        }
      }
    }
    node.forEachChild(collectFetchCalls);
  });
  assert.deepStrictEqual(
    [...unresolvedReceivers],
    [],
    `scheduleRefresh callback could not resolve fetchData receiver(s): ${[...unresolvedReceivers].join(', ')}`,
  );
  return [...ids];
}

function localFunctionDeclarations(sourceFile) {
  const declarations = new Map();
  sourceFile.forEachChild(function collect(node) {
    if (ts.isFunctionDeclaration(node) && node.name && node.body) {
      declarations.set(node.name.text, node);
    } else if (
      ts.isVariableDeclaration(node)
      && ts.isIdentifier(node.name)
      && node.initializer
      && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))
    ) {
      declarations.set(node.name.text, node.initializer);
    } else if (
      ts.isVariableDeclaration(node)
      && ts.isIdentifier(node.name)
      && node.initializer
      && ts.isObjectLiteralExpression(node.initializer)
    ) {
      collectObjectFunctionDeclarations(node.name.text, node.initializer, declarations);
    } else if (ts.isMethodDeclaration(node)) {
      const methodName = staticPropertyName(node.name);
      let owner = node.parent;
      while (owner && !ts.isClassDeclaration(owner) && !ts.isClassExpression(owner)) owner = owner.parent;
      if (methodName && owner) {
        const isStatic = node.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.StaticKeyword);
        if (isStatic && owner.name) declarations.set(`${owner.name.text}.${methodName}`, node);
        else declarations.set(`this.${methodName}`, node);
      }
    }
    node.forEachChild(collect);
  });
  return declarations;
}

function collectObjectFunctionDeclarations(basePath, object, declarations) {
  for (const property of object.properties) {
    if (ts.isSpreadAssignment(property)) continue;
    const propertyName = staticPropertyName(property.name);
    if (!propertyName) continue;
    const path = `${basePath}.${propertyName}`;
    if (ts.isMethodDeclaration(property)) {
      declarations.set(path, property);
    } else if (ts.isPropertyAssignment(property)) {
      if (ts.isArrowFunction(property.initializer) || ts.isFunctionExpression(property.initializer)) {
        declarations.set(path, property.initializer);
      } else if (ts.isObjectLiteralExpression(property.initializer)) {
        collectObjectFunctionDeclarations(path, property.initializer, declarations);
      }
    }
  }
}

function staticPropertyName(node) {
  return ts.isIdentifier(node) || ts.isStringLiteralLike(node) || ts.isNumericLiteral(node)
    ? node.text
    : null;
}

function callablePath(node) {
  const current = unwrapExpression(node);
  if (
    ts.isCallExpression(current)
    && ts.isPropertyAccessExpression(current.expression)
    && current.expression.name.text === 'bind'
  ) {
    return callablePath(current.expression.expression);
  }
  if (current.kind === ts.SyntaxKind.ThisKeyword) return 'this';
  if (ts.isIdentifier(current)) return current.text;
  if (ts.isPropertyAccessExpression(current)) {
    const owner = callablePath(current.expression);
    return owner ? `${owner}.${current.name.text}` : null;
  }
  if (ts.isElementAccessExpression(current) && ts.isStringLiteralLike(current.argumentExpression)) {
    const owner = callablePath(current.expression);
    return owner ? `${owner}.${current.argumentExpression.text}` : null;
  }
  return null;
}

function panelFetchIdsWithLocalHelpers(callback, sourceFile, declarations, seen = new Set()) {
  const callbackKey = callablePath(callback);
  const callbackDeclaration = callbackKey ? declarations.get(callbackKey) : null;
  if (callbackDeclaration) {
    if (seen.has(callbackKey)) return [];
    return panelFetchIdsWithLocalHelpers(
      callbackDeclaration,
      sourceFile,
      declarations,
      new Set([...seen, callbackKey]),
    );
  }
  if (
    ts.isIdentifier(unwrapExpression(callback))
    || ts.isPropertyAccessExpression(unwrapExpression(callback))
    || ts.isElementAccessExpression(unwrapExpression(callback))
    || (ts.isCallExpression(unwrapExpression(callback))
      && ts.isPropertyAccessExpression(unwrapExpression(callback).expression)
      && unwrapExpression(callback).expression.name.text === 'bind')
  ) {
    assert.fail(`scheduleRefresh callback ${callback.getText(sourceFile)} could not be resolved`);
  }

  const ids = new Set(panelFetchIds(callback, sourceFile));
  callback.forEachChild(function collectHelperFetches(node) {
    if (ts.isCallExpression(node)) {
      const helperName = callablePath(node.expression);
      const declaration = helperName ? declarations.get(helperName) : null;
      if (declaration && !seen.has(helperName)) {
        for (const id of panelFetchIdsWithLocalHelpers(
          declaration,
          sourceFile,
          declarations,
          new Set([...seen, helperName]),
        )) ids.add(id);
      }
    }
    node.forEachChild(collectHelperFetches);
  });
  return [...ids];
}

function unwrapExpression(node) {
  let current = node;
  while (ts.isParenthesizedExpression(current) || ts.isAsExpression(current)) current = current.expression;
  return current;
}

function panelAccessId(node, panelCollections) {
  const current = unwrapExpression(node);
  if (ts.isElementAccessExpression(current)
    && ts.isStringLiteralLike(current.argumentExpression)
    && panelCollections.has(unwrapExpression(current.expression).getText())) {
    return current.argumentExpression.text;
  }
  if (ts.isPropertyAccessExpression(current)
    && panelCollections.has(unwrapExpression(current.expression).getText())) {
    return current.name.text;
  }
  return null;
}

// Characters after which a `/` begins a regex literal rather than division.
// In object-literal / call-argument contexts (all we parse here) a regex value
// always follows one of these, so the heuristic is reliable for super(...) bodies.
const REGEX_START_PREFIX = new Set([undefined, '(', ',', ';', ':', '=', '!', '&', '|', '?', '{', '}', '[', '+', '-', '*', '%', '<', '>', '~', '^']);

function findMatchingBrace(src, openIndex) {
  let depth = 0;
  let quote = null;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  let inRegex = false;
  let regexClass = false;
  // Last non-whitespace code character, used to disambiguate `/` (regex vs divide).
  let prevSignificant;

  for (let i = openIndex; i < src.length; i++) {
    const char = src[i];
    const next = src[i + 1];

    if (lineComment) {
      if (char === '\n') lineComment = false;
      continue;
    }
    if (blockComment) {
      if (char === '*' && next === '/') {
        blockComment = false;
        i++;
      }
      continue;
    }
    if (inRegex) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (char === '\\') {
        escaped = true;
        continue;
      }
      if (char === '[') regexClass = true;
      else if (char === ']') regexClass = false;
      else if (char === '/' && !regexClass) inRegex = false;
      else if (char === '\n') inRegex = false; // unterminated literal; bail out
      continue;
    }
    if (quote) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (char === '\\') {
        escaped = true;
        continue;
      }
      if (char === quote) quote = null;
      continue;
    }

    if (char === '/' && next === '/') {
      lineComment = true;
      i++;
      continue;
    }
    if (char === '/' && next === '*') {
      blockComment = true;
      i++;
      continue;
    }
    if (char === '/' && REGEX_START_PREFIX.has(prevSignificant)) {
      inRegex = true;
      regexClass = false;
      prevSignificant = '/';
      continue;
    }
    if (char === '\'' || char === '"' || char === '`') {
      quote = char;
      prevSignificant = char;
      continue;
    }
    if (char === '{') depth++;
    else if (char === '}') {
      depth--;
      if (depth === 0) return i;
    }
    if (!/\s/.test(char)) prevSignificant = char;
  }
  return -1;
}

function staticStringLiteralValue(rawValue) {
  const value = rawValue.trim();
  if (value.length < 2) return null;
  const quote = value[0];
  if ((quote === '\'' || quote === '"') && value.endsWith(quote)) {
    return value.slice(1, -1);
  }
  if (quote === '`' && value.endsWith('`') && !value.includes('${')) {
    return value.slice(1, -1);
  }
  return null;
}

function superObjectBodies(src) {
  const bodies = [];
  let searchIndex = 0;
  while (searchIndex < src.length) {
    const superIndex = src.indexOf('super(', searchIndex);
    if (superIndex === -1) break;
    const open = src.indexOf('{', superIndex);
    const closeParen = src.indexOf(')', superIndex);
    if (open === -1 || (closeParen !== -1 && closeParen < open)) {
      searchIndex = superIndex + 'super('.length;
      continue;
    }
    const close = findMatchingBrace(src, open);
    if (close === -1) {
      searchIndex = open + 1;
      continue;
    }
    bodies.push(src.slice(open + 1, close));
    searchIndex = close + 1;
  }
  return bodies;
}

describe('panel-config guardrails', () => {

  it('keeps brace depth balanced across regex literals inside super() bodies', () => {
    // Regression: a regex literal containing braces or quotes must not desync
    // findMatchingBrace/superObjectBodies (which would silently drop or
    // over-capture a panel footprint).
    const src =
      "class P { constructor() { super({ id: 'p', re: /[{}]'\"/, defaultRowSpan: 2 }); this.x = {}; } }";
    const bodies = superObjectBodies(src);
    assert.equal(bodies.length, 1, 'exactly the super(...) object body should be captured');
    assert.match(bodies[0], /id: 'p'/);
    assert.match(bodies[0], /defaultRowSpan: 2/);
    assert.ok(!bodies[0].includes('this.x'), 'capture must stop at the super() object close brace');
  });

  it('does not mistake division for a regex literal in super() bodies', () => {
    const src = "class P { constructor() { super({ id: 'p', ratio: width / 2, defaultRowSpan: 3 }); } }";
    const bodies = superObjectBodies(src);
    assert.equal(bodies.length, 1);
    assert.match(bodies[0], /defaultRowSpan: 3/);
  });

  it('flags a non-literal defaultRowSpan as unverifiable rather than skipping it', () => {
    // naturalDeferredPanelFootprints must surface values it cannot statically
    // resolve, so a footprint expressed via a constant/expression cannot
    // silently escape the registry-drift guard.
    const src = "super({ id: 'mystery', defaultRowSpan: ROW_SPAN_TALL });";
    const bodies = superObjectBodies(src);
    const body = bodies[0] ?? '';
    const rowSpanRaw = body.match(/defaultRowSpan:\s*([^,\n}]+)/);
    assert.ok(rowSpanRaw, 'expected a defaultRowSpan match');
    const value = rowSpanRaw[1].trim();
    assert.ok(!/^[2-4]$/.test(value) && value !== '1', 'value should be treated as unverifiable');
  });

  it('includes TSX sources and flags non-literal className as unverifiable', () => {
    assert.equal(COMPONENT_SOURCE_RE.test('FuturePanel.tsx'), true);

    const src = "super({ id: 'mystery-wide', className: panelClassName });";
    const bodies = superObjectBodies(src);
    const body = bodies[0] ?? '';
    const classNameRaw = body.match(/className:\s*([^,\n}]+)/);
    assert.ok(classNameRaw, 'expected a className match');
    assert.equal(staticStringLiteralValue(classNameRaw[1]), null);
  });
});

function levenshtein(a, b) {
  const m = a.length, n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = a[i - 1] === b[j - 1]
        ? dp[i - 1][j - 1]
        : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  return dp[m][n];
}
