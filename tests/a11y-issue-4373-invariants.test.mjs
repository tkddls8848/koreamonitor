/**
 * Regression guard for the accessibility fixes in issue #4373:
 *   - aria-required-children: the "+" add button must NOT be a child of the
 *     role="tablist" element (PanelTabBar).
 *   - color-contrast: footer copyright, DEFCON badge, and live "active"
 *     pills must clear WCAG AA 4.5:1.
 *   - select-name: #regionSelect and .cascade-select must carry aria-labels.
 *   - bypass: a <main> landmark and a skip link must exist.
 *   - target-size: map time-range buttons and the layer-help "?" button must
 *     present a >=48x48 hit area.
 *
 * These are source-invariant assertions (the components render via
 * createElement / inline HTML strings with no DOM in the Node test runner,
 * the same shape as notifications-settings-ui-invariants.test.mjs) plus real
 * WCAG contrast math computed from the actual source values, so the contrast
 * guards fail if someone regresses a color rather than just a string.
 *
 * Run: node --test tests/a11y-issue-4373-invariants.test.mjs
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (...p) => readFileSync(resolve(__dirname, '..', ...p), 'utf-8');

// --- WCAG contrast helpers -------------------------------------------------

function hexToRgb(hex) {
  const m = hex.replace('#', '').trim();
  const full = m.length === 3 ? m.split('').map((c) => c + c).join('') : m;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
}

function relativeLuminance(hex) {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(a, b) {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

// Self-check the contrast math against the issue's reported figures.
describe('WCAG contrast helper sanity', () => {
  it('reproduces the issue figures (within rounding)', () => {
    assert.ok(Math.abs(contrastRatio('#5a5a5a', '#141414') - 2.67) < 0.1);
    assert.ok(Math.abs(contrastRatio('#ffffff', '#2d8a6e') - 4.22) < 0.1);
    assert.ok(Math.abs(contrastRatio('#ffffff', '#ff4444') - 3.41) < 0.1);
  });
});
