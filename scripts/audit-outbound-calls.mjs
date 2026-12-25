#!/usr/bin/env node
/**
 * Every request to the outside has a time limit: a `fetch(...)` or `fetchImpl(...)` in src/, api/, server/, shared/
 * or scripts/ must carry a `signal`. A call that passes its caller's options on is fine; the caller is checked.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import ts from 'typescript';

const FETCH = /^(?:(?:globalThis|window)\.)?fetch(?:Impl)?$/;
const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' }).split('\0')
  .filter((file) => /^(?:src|api|server|shared|scripts)\/.*\.(?:[cm]?[jt]s)$/.test(file) && !file.startsWith('src/generated/') && existsSync(file));

let calls = 0;
const missing = [];
for (const file of files) {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const visit = (node) => {
    if (ts.isCallExpression(node) && FETCH.test(node.expression.getText(source))) {
      calls += 1;
      const options = node.arguments[1];
      const limited = node.arguments.some(ts.isSpreadElement)
        || (options && (!ts.isObjectLiteralExpression(options) || options.properties.some((property) => property.name?.getText(source) === 'signal')));
      if (!limited) missing.push(`${file}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}
if (calls === 0) missing.push('no fetch was found to check');
if (missing.length > 0) {
  console.error(`Outbound calls without a time limit (pass signal: AbortSignal.timeout(ms)):\n${missing.join('\n')}`);
  process.exit(1);
}
console.log(`Outbound calls: ${calls} fetch calls, all with a time limit.`);
