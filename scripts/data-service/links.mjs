// Static reading of the code: starting from an entry file, follow only the declarations
// it actually refers to (across relative imports) and report the hosts, key names,
// strings and calls found there. Nothing is executed.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import ts from 'typescript';

const EXTENSIONS = ['', '.ts', '.mts', '.mjs', '.js', '.cjs', '/index.ts', '/index.js'];
const HOST = /\b(?:https?|wss?):\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?)((?:\/[\w.%~-]*)*)/gi;
// The app's own addresses, namespaces and documentation links are not data providers.
const NOT_PROVIDERS = /(^|\.)(worldmonitor\.app|w3\.org|schema\.org|example\.(com|org)|localhost|127\.0\.0\.1|schemas\.xmlsoap\.org)(:\d+)?$/i;

const modules = new Map();

function resolveImport(from, spec) {
  if (!spec.startsWith('.')) return null;
  const base = resolve(dirname(from), spec);
  const candidates = [...EXTENSIONS.map(extension => base + extension), base.replace(/\.js$/, '.ts')];
  return candidates.find(file => !file.endsWith('.json') && existsSync(file) && statSync(file).isFile()) ?? null;
}

const requireSpec = node => {
  const call = node && ts.isAwaitExpression(node) ? node.expression : node;
  if (!call || !ts.isCallExpression(call)) return null;
  const isImport = call.expression.kind === ts.SyntaxKind.ImportKeyword;
  const isRequire = ts.isIdentifier(call.expression) && call.expression.text === 'require';
  const [first] = call.arguments;
  return (isImport || isRequire) && first && ts.isStringLiteralLike(first) ? first.text : null;
};

/** Declarations and import bindings of one file, plus the statements that run on their own. */
function load(file) {
  let module = modules.get(file);
  if (module) return module;
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  module = { file, source, declarations: new Map(), imports: new Map(), statements: [] };
  modules.set(file, module);

  const bind = (local, spec, name) => {
    const target = resolveImport(file, spec);
    if (target) module.imports.set(local, { target, name });
  };
  const bindPattern = (name, spec) => {
    if (ts.isIdentifier(name)) bind(name.text, spec, '*');
    else for (const element of name.elements) {
      if (ts.isIdentifier(element.name)) bind(element.name.text, spec, (element.propertyName ?? element.name).getText(source));
    }
  };
  // Bindings made inside functions (`await import()`, lazy `require()`).
  const findLazy = node => {
    if (ts.isVariableDeclaration(node)) {
      const spec = requireSpec(node.initializer);
      if (spec) bindPattern(node.name, spec);
    }
    ts.forEachChild(node, findLazy);
  };
  findLazy(source);

  const addStatement = statement => {
    if (ts.isImportDeclaration(statement)) {
      const spec = statement.moduleSpecifier.text;
      const clause = statement.importClause;
      if (!clause) return;
      if (clause.name) bind(clause.name.text, spec, 'default');
      const named = clause.namedBindings;
      if (named && ts.isNamespaceImport(named)) bind(named.name.text, spec, '*');
      else for (const element of named?.elements ?? []) {
        bind(element.name.text, spec, (element.propertyName ?? element.name).text);
      }
    } else if (ts.isExportDeclaration(statement)) {
      const spec = statement.moduleSpecifier?.text;
      for (const element of statement.exportClause?.elements ?? []) {
        if (spec) bind(element.name.text, spec, (element.propertyName ?? element.name).text);
      }
    } else if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) {
      module.declarations.set(statement.name?.text ?? 'default', statement);
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (requireSpec(declaration.initializer)) continue;
        if (ts.isIdentifier(declaration.name)) module.declarations.set(declaration.name.text, declaration);
        else {
          for (const element of declaration.name.elements) {
            if (ts.isIdentifier(element.name)) module.declarations.set(element.name.text, declaration);
          }
        }
      }
    } else if (!ts.isInterfaceDeclaration(statement) && !ts.isTypeAliasDeclaration(statement)) {
      module.statements.push(statement);
    }
  };
  source.statements.forEach(addStatement);
  // A factory's inner declarations count as declarations too, so one of its tasks can be followed alone.
  for (const statement of module.statements) {
    const right = ts.isExpressionStatement(statement) && ts.isBinaryExpression(statement.expression)
      ? statement.expression.right : null;
    if (right && ts.isFunctionExpression(right)) right.body.statements.forEach(inner => {
      if (ts.isFunctionDeclaration(inner) || ts.isVariableStatement(inner)) addStatement(inner);
    });
  }
  return module;
}

/** The string an expression stands for, or null when the code does not say. */
function constant(module, node, depth = 0) {
  if (!node || depth > 8) return null;
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isAsExpression(node) || ts.isParenthesizedExpression(node)) return constant(module, node.expression, depth + 1);
  if (ts.isTemplateExpression(node)) {
    let text = node.head.text;
    for (const span of node.templateSpans) {
      const part = constant(module, span.expression, depth + 1);
      if (part === null) return null;
      text += part + span.literal.text;
    }
    return text;
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = constant(module, node.left, depth + 1);
    const right = constant(module, node.right, depth + 1);
    return left === null || right === null ? null : left + right;
  }
  if (ts.isIdentifier(node)) {
    const local = localDeclaration(node);
    const [owner, declaration] = local ? [module, local] : lookup(module, node.text);
    return declaration && ts.isVariableDeclaration(declaration)
      ? constant(owner, declaration.initializer, depth + 1) : null;
  }
  if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
    const [owner, declaration] = lookup(module, node.expression.text);
    let object = declaration?.initializer;
    if (object && ts.isCallExpression(object)) object = object.arguments[0]; // Object.freeze({...})
    if (!object || !ts.isObjectLiteralExpression(object)) return null;
    const property = object.properties.find(entry => entry.name?.getText() === node.name.text);
    return property && ts.isPropertyAssignment(property) ? constant(owner, property.initializer, depth + 1) : null;
  }
  return null;
}

/** A `const` of an enclosing function or block. */
function localDeclaration(node) {
  for (let scope = node.parent; scope && !ts.isSourceFile(scope); scope = scope.parent) {
    if (!ts.isBlock(scope)) continue;
    for (const statement of scope.statements) {
      if (!ts.isVariableStatement(statement)) continue;
      const match = statement.declarationList.declarations.find(entry => entry.name.kind === ts.SyntaxKind.Identifier
        && entry.name.text === node.text && entry.initializer !== node);
      if (match) return match;
    }
  }
  return null;
}

/** `a:b:v1:${x}` names a family of keys: its fixed head, marked with `*`. */
function keyFamily(module, node, depth = 0) {
  if (!node || depth > 3) return null;
  if (ts.isTemplateExpression(node)) return node.head.text.split(':').length > 2 ? node.head.text + '*' : null;
  if (!ts.isIdentifier(node)) return null;
  const local = localDeclaration(node) ?? lookup(module, node.text)[1];
  return local && ts.isVariableDeclaration(local) ? keyFamily(module, local.initializer, depth + 1) : null;
}

/** True when `key` is one of `names`, or belongs to a family among them. */
export const namesKey = (names, key) => names.has(key)
  || [...names].some(name => (name.endsWith(':*') || name.endsWith(':'))
    && name.split(':').length > 2 && key.startsWith(name.replace(/\*$/, '')));

function lookup(module, name, depth = 0) {
  const declaration = module.declarations.get(name);
  if (declaration) return [module, declaration];
  const binding = module.imports.get(name);
  return binding && depth < 5 ? lookup(load(binding.target), binding.name, depth + 1) : [module, null];
}

const isMemberName = node => {
  const parent = node.parent;
  return (ts.isPropertyAccessExpression(parent) && parent.name === node)
    || (ts.isPropertyAssignment(parent) && parent.name === node);
};

/**
 * Walk `entry`: every top-level statement and `export default`, or only the declaration `only`,
 * or only `node` (an expression of that file).
 */
export function reach(entry, { only, node: start } = {}) {
  const found = { hosts: new Map(), words: new Set(), env: new Set(), strings: new Set(), calls: [] };
  const seen = new Set();
  const queue = [];
  const push = (module, node) => {
    if (node && !seen.has(node)) {
      seen.add(node);
      queue.push([module, node]);
    }
  };
  const follow = (module, name) => {
    const binding = module.imports.get(name);
    if (binding) {
      const target = load(binding.target);
      if (binding.name === '*') return; // namespace members are followed at their use
      const [owner, declaration] = lookup(target, binding.name);
      if (declaration) push(owner, declaration);
      return;
    }
    push(module, module.declarations.get(name));
  };

  const root = load(resolve(entry));
  if (start) push(root, start);
  else if (only) push(root, root.declarations.get(only));
  else {
    root.statements.forEach(statement => push(root, statement));
    for (const declaration of root.declarations.values()) {
      const exportsDefault = ts.getCombinedModifierFlags(declaration) & ts.ModifierFlags.Default;
      const configured = ts.isVariableDeclaration(declaration) && declaration.name.getText() === 'config';
      if (exportsDefault || configured) push(root, declaration);
    }
    // A script that only declares and exports (a handler) is entered through its exports.
    for (const declaration of root.declarations.values()) {
      const owner = ts.isVariableDeclaration(declaration) ? declaration.parent.parent : declaration;
      if (ts.getCombinedModifierFlags(owner) & ts.ModifierFlags.Export
        || owner.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword)) push(root, declaration);
    }
  }

  while (queue.length) {
    const [module, top] = queue.pop();
    const visit = node => {
      if (ts.isTypeNode(node) || ts.isImportDeclaration(node)) return;
      // `KEYS.name` names one entry, not the whole registry.
      if (ts.isPropertyAccessExpression(node)) {
        const value = constant(module, node);
        if (value !== null) {
          found.strings.add(value);
          return;
        }
      }
      if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) {
        const text = constant(module, node) ?? (ts.isTemplateExpression(node) ? node.head.text : node.text);
        found.strings.add(text);
        if (/^[A-Z][A-Z0-9_]+$/.test(text)) found.words.add(text);
        for (const [, host, path] of text.matchAll(HOST)) {
          if (NOT_PROVIDERS.test(host)) continue;
          const paths = found.hosts.get(host.toLowerCase()) ?? new Set();
          if (path && path !== '/') paths.add(path);
          found.hosts.set(host.toLowerCase(), paths);
        }
      } else if (ts.isIdentifier(node)) {
        if (/^[A-Z][A-Z0-9_]+$/.test(node.text)) {
          found.words.add(node.text);
          // `process.env.NAME` and `env.NAME`
          if (ts.isPropertyAccessExpression(node.parent) && node.parent.name === node
            && /(^|\.)env$/.test(node.parent.expression.getText())) found.env.add(node.text);
        }
        if (ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) {
          const owner = node.parent.expression;
          const binding = ts.isIdentifier(owner) ? module.imports.get(owner.text) : null;
          if (binding?.name === '*') {
            const [target, declaration] = lookup(load(binding.target), node.text);
            push(target, declaration);
          }
        } else if (!isMemberName(node)) {
          const value = constant(module, node);
          if (value !== null) found.strings.add(value);
          follow(module, node.text);
        }
      } else if (ts.isCallExpression(node)) {
        const name = ts.isPropertyAccessExpression(node.expression)
          ? node.expression.name.text : node.expression.getText();
        found.calls.push({ name, args: node.arguments.map(argument => constant(module, argument) ?? keyFamily(module, argument)) });
      } else if (ts.isArrayLiteralExpression(node) && node.elements.length > 1) {
        const [command, key] = node.elements.map(element => constant(module, element));
        if (command && key) found.calls.push({ name: 'command', args: [command, key] });
      } else if (ts.isPropertyAssignment(node) && node.name.getText() === 'extraKeys') {
        collectExtraKeys(module, node.initializer, found);
      } else if (ts.isPropertyAssignment(node) && node.name.getText() === 'metaKey') {
        found.calls.push({ name: 'metaKey', args: [constant(module, node.initializer)] });
      }
      ts.forEachChild(node, visit);
    };
    visit(top);
  }
  return found;
}

function collectExtraKeys(module, node, found, depth = 0) {
  if (depth > 6 || !node) return;
  if (ts.isIdentifier(node)) {
    const [owner, declaration] = lookup(module, node.text);
    collectExtraKeys(owner, declaration?.initializer, found, depth + 1);
    return;
  }
  if (ts.isPropertyAssignment(node) && ['key', 'metaKey'].includes(node.name.getText())) {
    found.calls.push({ name: 'extraKey', args: [constant(module, node.initializer)] });
  }
  ts.forEachChild(node, child => collectExtraKeys(module, child, found, depth + 1));
}

const WRITER = /^(run\w*Seed\w*|writeFreshnessMetadata|writeSeedMeta|writeExtraKey\w*|atomicPublish\w*|publish\w*|write\w*|set\w*Json|setCached\w*|redisSet\w*|upstashSet|envelopeWrite|metaKey|extraKey)$/;

/** Store keys (data and seed-meta) the walked code writes, as far as the code names them. */
export function writtenKeys({ calls }) {
  const keys = new Set();
  const meta = key => keys.add('seed-meta:' + key.replace(/:v\d+$/, ''));
  for (const { name, args } of calls) {
    if (name === 'command') {
      if (/^(SET|SETEX|PSETEX|HSET|ZADD|RPUSH|LPUSH|RENAME|SADD)$/i.test(args[0])) keys.add(args[1]);
      continue;
    }
    if (!WRITER.test(name)) continue;
    if ((name === 'runSeed' || name === 'writeFreshnessMetadata') && args[0] && args[1]) {
      keys.add(`seed-meta:${args[0]}:${args[1]}`);
    }
    for (const value of args) if (value?.includes(':')) keys.add(value);
    if (name === 'writeSeedMeta' && args[0]) meta(args[0]);
  }
  return keys;
}

