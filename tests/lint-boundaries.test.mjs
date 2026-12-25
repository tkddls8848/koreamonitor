import assert from 'node:assert/strict';
import { test } from 'node:test';

import { importsOf, violation } from '../scripts/lint-boundaries.mjs';

test('imports that cross a boundary are refused, the others are not', () => {
  for (const [file, target] of [
    ['src/korea/app.ts', 'server/store.ts'], ['src/korea/app.ts', 'api/routes.ts'], ['src/services/live.ts', 'src/korea/app.ts'],
    ['api/routes.ts', 'src/korea/app.ts'], ['server/http.ts', 'src/services/live.ts'], ['server/http.ts', 'api/routes.ts'],
    ['server/store.ts', 'scripts/collect.ts'], ['shared/road-cctv.ts', 'server/store.ts'],
  ]) assert.ok(violation(file, target), `${file} -> ${target}`);
  for (const [file, target] of [
    ['src/korea/app.ts', 'src/services/live.ts'], ['src/korea/app.ts', 'shared/road-cctv.ts'], ['src/korea/api.ts', 'src/generated/client/x.ts'],
    ['api/routes.ts', 'server/store.ts'], ['api/routes.ts', 'src/generated/server/x.ts'], ['server/main.ts', 'api/routes.ts'],
    ['server/http.ts', 'src/generated/server/x.ts'], ['shared/a.ts', 'shared/b.ts'],
  ]) assert.equal(violation(file, target), null, `${file} -> ${target}`);
});

test('static, type, side-effect, dynamic and multi-line imports are all seen, with their line', () => {
  const text = "import a from '../../server/a.ts';\nimport type { B } from '@/services/b';\nimport './c.css';\nconst d = await import('./d.ts');\nimport {\n  e,\n} from '../../api/e.ts';\nimport f from 'node:fs';\n// boundary-ignore: reason\nimport g from '../../server/g.ts';\n";
  assert.deepEqual(importsOf('src/korea/x.ts', text), [
    { line: 1, target: 'server/a.ts' }, { line: 2, target: 'src/services/b' }, { line: 3, target: 'src/korea/c.css' },
    { line: 4, target: 'src/korea/d.ts' }, { line: 7, target: 'api/e.ts' },
  ]);
});
