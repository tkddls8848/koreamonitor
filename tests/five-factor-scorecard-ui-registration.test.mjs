import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { createCountryDeepDivePanelHarness } from './helpers/country-deep-dive-panel-harness.mjs';
import { combineAbortSignals } from '../src/services/timeout-signal.ts';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

async function waitFor(predicate, timeoutMs = 2_000) {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error('timed out waiting for scorecard panel work');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe('five-factor scorecard country UI registration (#6441)', () => {
  it('mounts an abort-aware card through the canonical RPC service', async () => {
    const harness = await createCountryDeepDivePanelHarness({
      premiumAccess: true,
      scorecardResponse: {
        unavailable: false,
        unavailableReason: '',
        scorecard: {
          countryCode: 'DE', methodologyVersion: '1.0.0', computedAt: '2026-08-29T00:00:00.000Z',
          pillars: [{
            pillar: 'food', hasScore: false, score: 0, subScore: 0, band: '', inputCoverage: 0.55,
            aggregationMethod: 'country-weighted-components', inputs: [{
              inputId: 'food.productionBalance', available: true, value: 0.8, hasValue: true,
              year: 2024, unit: 'ratio', source: 'USDA PSD', sourceKey: 'resilience:food-stocks:v1',
              unavailableReason: '', quality: 'derived', observations: [],
            }, {
              inputId: 'food.importDiversity', available: false, value: 0, hasValue: false,
              year: 0, unit: '', source: 'UN Comtrade', sourceKey: 'comtrade:imports:v1',
              unavailableReason: 'source-unavailable', quality: 'unavailable', observations: [],
            }],
            insufficientReasons: ['coverage-below-floor'],
          }],
        },
      },
    });
    try {
      const panel = harness.createPanel();
      panel.show('Germany', 'DE', null, {});
      await waitFor(() => harness.getScorecardCalls().length === 1);
      assert.deepEqual(harness.getScorecardCalls(), [{ countryCode: 'DE', hasSignal: true }]);
      const text = harness.getPanelRoot().textContent;
      assert.match(text, /countryBrief\.fiveFactorScorecard\.pillars\.food/);
      assert.match(text, /countryBrief\.fiveFactorScorecard\.insufficient/);
      assert.match(text, /USDA PSD/);
      assert.match(text, /countryBrief\.fiveFactorScorecard\.reasons\.source-unavailable/);
      assert.doesNotMatch(text, /0\/5/);
      panel.close();
    } finally {
      harness.cleanup();
    }
  });

  it('calls the free RPC for a free user, with no Pro lock (#9742)', async () => {
    const harness = await createCountryDeepDivePanelHarness({
      premiumAccess: false,
      scorecardResponse: {
        unavailable: false,
        unavailableReason: '',
        scorecard: { countryCode: 'DE', methodologyVersion: '1.0.0', computedAt: '2026-08-29T00:00:00.000Z', pillars: [] },
      },
    });
    try {
      const panel = harness.createPanel();
      panel.show('Germany', 'DE', null, {});
      await waitFor(() => harness.getScorecardCalls().length === 1);
      assert.deepEqual(harness.getScorecardCalls(), [{ countryCode: 'DE', hasSignal: true }]);
      assert.doesNotMatch(harness.getPanelRoot().textContent, /countryBrief\.fiveFactorScorecard\.proLocked/);
      panel.close();
    } finally {
      harness.cleanup();
    }
  });

  it('does not render a stale scorecard response after the selected country changes', async () => {
    const harness = await createCountryDeepDivePanelHarness({ premiumAccess: true, scorecardMode: 'deferred-ignore-abort' });
    try {
      const panel = harness.createPanel();
      panel.show('Germany', 'DE', null, {});
      await waitFor(() => harness.getPendingScorecards().length === 1);
      panel.show('France', 'FR', null, {});
      await waitFor(() => harness.getPendingScorecards().length === 2);
      const response = (countryCode, source) => ({
        unavailable: false,
        unavailableReason: '',
        scorecard: {
          countryCode,
          methodologyVersion: '1.0.0',
          computedAt: '2026-08-29T00:00:00.000Z',
          pillars: [{
            pillar: 'energy', hasScore: true, score: 4, subScore: 70, band: 'strong-capability', inputCoverage: 1,
            aggregationMethod: 'country-weighted-components', insufficientReasons: [],
            inputs: [{ inputId: 'energy.productionBalance', available: true, value: 1, hasValue: true, year: 2024, unit: 'ratio', source, sourceKey: 'energy:mix:v1:_all', unavailableReason: '', quality: 'derived', observations: [] }],
          }],
        },
      });
      harness.resolveScorecard(0, response('DE', 'STALE-DE-SOURCE'));
      await new Promise((resolve) => setTimeout(resolve, 10));
      assert.doesNotMatch(harness.getPanelRoot().textContent, /STALE-DE-SOURCE/);
      harness.resolveScorecard(1, response('FR', 'CURRENT-FR-SOURCE'));
      await waitFor(() => harness.getPanelRoot().textContent.includes('CURRENT-FR-SOURCE'));
      panel.close();
    } finally {
      harness.cleanup();
    }
  });

  it('suppresses expected abort errors and reports ordinary scorecard failures', async () => {
    const aborted = await createCountryDeepDivePanelHarness({ premiumAccess: true, scorecardMode: 'deferred' });
    try {
      const panel = aborted.createPanel();
      panel.show('Germany', 'DE', null, {});
      await waitFor(() => aborted.getPendingScorecards().length === 1);
      panel.close();
      await new Promise((resolve) => setTimeout(resolve, 10));
      assert.equal(aborted.getLoadFailures().length, 0);
    } finally {
      aborted.cleanup();
    }

    const failed = await createCountryDeepDivePanelHarness({ premiumAccess: true, scorecardMode: 'reject' });
    try {
      const panel = failed.createPanel();
      panel.show('France', 'FR', null, {});
      await waitFor(() => failed.getLoadFailures().length === 1);
      assert.match(failed.getPanelRoot().textContent, /countryBrief\.fiveFactorScorecard\.unavailable/);
      panel.close();
    } finally {
      failed.cleanup();
    }
  });
});
