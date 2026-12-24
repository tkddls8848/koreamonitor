import assert from 'node:assert/strict';
import { readFileSync as originalReadFileSync } from 'node:fs';
function readFileSync(path: any, options?: any): any {
  const content = originalReadFileSync(path, options);
  if (typeof content === 'string') {
    return content.replace(/\r\n/g, '\n');
  }
  return content;
}
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { CII_FORMULA_VERSION } from '../server/worldmonitor/intelligence/v1/_risk-config.ts';

const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');

function findNextMarkdownHeadingOffset(text: string, start: number): number {
  const remainder = text.slice(start);
  const lines = remainder.split('\n');
  let offset = 0;
  let inFence = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (/^\s*(?:```|~~~)/.test(line)) {
      inFence = !inFence;
    } else if (!inFence && /^#{1,3} /.test(line)) {
      return offset;
    }
    offset += line.length + (i < lines.length - 1 ? 1 : 0);
  }

  return -1;
}

function markdownSection(text: string, heading: string): string {
  const marker = `${heading}\n`;
  const start = text.indexOf(marker);
  assert.notEqual(start, -1, `Expected markdown section heading "${heading}"`);
  const sectionStart = start + marker.length;
  const nextHeading = findNextMarkdownHeadingOffset(text, sectionStart);
  return nextHeading === -1
    ? text.slice(sectionStart)
    : text.slice(sectionStart, sectionStart + nextHeading);
}

describe('CII docs drift guards', () => {
  it('section extraction ignores heading-looking lines inside fenced code blocks', () => {
    const section = markdownSection(
      [
        '### Target',
        'Before fence.',
        '```sh',
        '# install',
        '### not a section boundary',
        '```',
        'After fence.',
        '### Next',
        'Outside target.',
      ].join('\n'),
      '### Target',
    );

    assert.match(section, /### not a section boundary/);
    assert.match(section, /After fence\./);
    assert.doesNotMatch(section, /Outside target\./);
  });

  it('the CII version claim names a version after the current formula, and the change protocols point at the brief', () => {
    const claim = JSON.parse(readFileSync(resolve(root, 'docs/methodology/cii-next.json'), 'utf8')) as {
      next?: unknown; claimedBy?: unknown; claimedAt?: unknown;
    };
    assert.match(String(claim.next), /^v\d+$/, 'cii-next.json `next` must be a version such as v15');
    const versionNumber = (v: string) => Number(v.slice(1));
    assert.ok(
      versionNumber(String(claim.next)) > versionNumber(CII_FORMULA_VERSION),
      `cii-next.json claims ${String(claim.next)}, which is not after the current ${CII_FORMULA_VERSION}; move it on when a version ships`,
    );
    assert.ok(claim.claimedBy === null || (typeof claim.claimedBy === 'string' && claim.claimedBy.length > 0));
    if (claim.claimedBy !== null) assert.ok(Number.isFinite(Date.parse(String(claim.claimedAt))), 'a claim needs an ISO claimedAt');

    const brief = readFileSync(resolve(root, 'docs/methodology/cii-change-brief.md'), 'utf8');
    for (const path of [
      'tests/fixtures/cii/', 'scripts/cii-table-diff.mts', 'scripts/cii-capture-fixture.mts',
      'tests/cii-invariants.test.mts', 'tests/cii-fixtures.test.mts', 'docs/methodology/cii-next.json',
      'docs/methodology/cii-input-register.md',
    ]) {
      assert.ok(brief.includes(path), `the brief must name ${path}`);
      assert.ok(path.endsWith('/') || readFileSync(resolve(root, path)).length > 0, `${path} must exist`);
    }
    for (const id of ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9', 'P10', 'P11', 'P12', 'P13', 'P14', 'P15', 'P16']) {
      assert.match(brief, new RegExp(`^\\| ${id} \\|`, 'm'), `the brief's property table must list ${id}`);
    }
    for (const path of ['server/worldmonitor/intelligence/v1/_risk-config.ts', 'server/worldmonitor/intelligence/v1/get-risk-scores.ts']) {
      assert.ok(readFileSync(resolve(root, path), 'utf8').includes('docs/methodology/cii-change-brief.md'), `${path} change protocol must point at the brief`);
    }
  });
});
