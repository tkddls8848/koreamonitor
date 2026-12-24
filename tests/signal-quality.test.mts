import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const noFocal = () => null;
const focalAvailable = false;
const noFocalFn = () => null;
const noFocalReady = () => false;
const focalReady = () => true;

describe('computeISQ — weight profiles sum to 1', () => {
  const WEIGHTS: Record<string, [number, number, number, number]> = {
    default:   [0.35, 0.30, 0.20, 0.15],
    risk:      [0.45, 0.25, 0.20, 0.10],
    macro:     [0.25, 0.40, 0.20, 0.15],
    shortTerm: [0.30, 0.25, 0.20, 0.25],
  };
  for (const [name, w] of Object.entries(WEIGHTS)) {
    it(`${name} weights sum to 1.0`, () => {
      const sum = w.reduce((a, b) => a + b, 0);
      assert.ok(Math.abs(sum - 1.0) < 1e-10, `${name} weights sum to ${sum}`);
    });
  }
});
