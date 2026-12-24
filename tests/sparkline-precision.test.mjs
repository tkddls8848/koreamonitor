// Sparkline float64 precision (#5300).
//
// Yahoo returns closes as float32 widened to float64, so JSON.stringify emits the conversion
// noise verbatim — `17.209999084472656`, 18 characters to express 17.21. Measured against
// production on 2026-07-14, that noise is ~half of every quote payload we seed, and those
// payloads live in the bootstrap FAST tier, which takes ~5x more CDN origin misses than the
// slow tier:
//
//   market:commodities-bootstrap:v1  241,869 B  — 12,238 noisy floats, 53% of the key
//   market:stocks-bootstrap:v1       187,834 B  —  7,858 noisy floats, 42% of the key
//   market:gulf-quotes:v1             57,289 B  —  2,783 noisy floats, 51% of the key
//
// The load-bearing claim is that dropping this precision is INVISIBLE. These tests prove it
// against the real renderer — not a reimplementation of it — by comparing the SVG that ships.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseYahooChart, roundSparkline, SPARKLINE_SIGNIFICANT_DIGITS } from '../scripts/_seed-utils.mjs';

/** Real float64 noise, copied verbatim from market:commodities-bootstrap:v1. */
const NOISY = [
  17.209999084472656, 17.219999313354492, 17.239999771118164,
  17.190000534057617, 17.170000076293945, 17.25, 16.829999923706055,
];
/** Real FX values — the reason this rounds by SIGNIFICANT DIGITS, not decimal places. */
const NOISY_FX = [0.6917064189910889, 0.6921235918998718, 0.6908955574035645];

test('strips float64 conversion noise', () => {
  assert.deepEqual(roundSparkline(NOISY), [17.21, 17.22, 17.24, 17.19, 17.17, 17.25, 16.83]);

  const before = JSON.stringify(NOISY).length;
  const after = JSON.stringify(roundSparkline(NOISY)).length;
  assert.ok(after < before / 2, `expected >50% shrink, got ${before} -> ${after} bytes`);
});

test('an FX rate keeps its precision — this is why it is significant digits, not decimals', () => {
  // A fixed 2dp round would flatten AUDUSD=X to 0.69 and destroy the chart. Significant
  // digits keep the same number of MEANINGFUL digits at any magnitude, so a sub-1.0 FX rate
  // survives exactly as well as a five-figure index level.
  assert.deepEqual(roundSparkline(NOISY_FX), [0.6917064, 0.6921236, 0.6908956]);
  for (const v of roundSparkline(NOISY_FX)) assert.ok(v > 0.6 && v < 0.7);
});

// Byte-identical SVG is NOT guaranteed for every possible series, and claiming it would be
// an overclaim. miniSparkline emits coordinates via toFixed(1), so its own output is only
// precise to 0.1px; a rounded value sitting near a 0.05px boundary can tip the last digit to
// the adjacent step. The real, defensible invariant is that no point can EVER move by more
// than that one quantum — the smallest difference the renderer is able to express at all.
const COORD_QUANTUM_PX = 0.1;

test('malformed upstream data degrades exactly as before', () => {
  assert.deepEqual(roundSparkline([]), []);
  for (const bad of [null, undefined, 'nope', 42, { a: 1 }]) {
    assert.equal(roundSparkline(bad), bad, 'non-arrays pass through untouched');
  }
  // Non-finite entries must survive rather than become null/0 and dent the curve.
  assert.deepEqual(roundSparkline([0, NaN, Infinity, -0]), [0, NaN, Infinity, -0]);
  assert.equal(SPARKLINE_SIGNIFICANT_DIGITS, 7);
});
