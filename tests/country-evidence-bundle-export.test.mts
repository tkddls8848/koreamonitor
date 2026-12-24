import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import ts from 'typescript';
import { runInNewContext } from 'node:vm';
import { createCountryDeepDivePanelHarness } from './helpers/country-deep-dive-panel-harness.mjs';
import { createBrowserEnvironment } from './helpers/mini-dom.mts';
type GlobalSnapshot = { exists: boolean; value: unknown };

function snapshotGlobal(name: string): GlobalSnapshot {
  return {
    exists: Object.prototype.hasOwnProperty.call(globalThis, name),
    value: (globalThis as Record<string, unknown>)[name],
  };
}

function restoreGlobal(name: string, snapshot: GlobalSnapshot): void {
  if (snapshot.exists) {
    Object.defineProperty(globalThis, name, {
      configurable: true,
      writable: true,
      value: snapshot.value,
    });
    return;
  }
  delete (globalThis as Record<string, unknown>)[name];
}

function defineGlobal(name: string, value: unknown): void {
  Object.defineProperty(globalThis, name, {
    configurable: true,
    writable: true,
    value,
  });
}

function zeroCountryBriefSignals() {
  return {
    criticalNews: 0,
    protests: 0,
    militaryFlights: 0,
    militaryVessels: 0,
    militaryFlightsInCountry: 0,
    militaryVesselsInCountry: 0,
    outages: 0,
    aisDisruptions: 0,
    satelliteFires: 0,
    radiationAnomalies: 0,
    temporalAnomalies: 0,
    cyberThreats: 0,
    earthquakes: 0,
    displacementOutflow: 0,
    climateStress: 0,
    conflictEvents: 0,
    activeStrikes: 0,
    orefSirens: 0,
    orefHistory24h: 0,
    aviationDisruptions: 0,
    travelAdvisories: 0,
    travelAdvisoryMaxLevel: null,
    gpsJammingHexes: 0,
    isTier1: true,
    thermalEscalations: 0,
    sanctionsDesignations: 0,
    sanctionsNewDesignations: 0,
  };
}

describe('country evidence bundle export', () => {

  it('uses one Evidence snapshot, disables duplicate clicks and suppresses status after country close', async () => {
    const harness = await createCountryDeepDivePanelHarness({ premiumAccess: true });
    try {
      let settle!: (value: { state: 'host-accepted' }) => void;
      const delivered: Array<{ artifact: { content: string }; signal: AbortSignal }> = [];
      const panel = harness.createPanel((artifact: { content: string }, signal: AbortSignal) => {
        delivered.push({ artifact, signal });
        return new Promise(resolve => { settle = resolve; });
      });
      panel.show('France', 'FR', null, zeroCountryBriefSignals());
      for (let attempt = 0; attempt < 25 && !harness.getPanelRoot()?.querySelector('.cdp-evidence-export-btn'); attempt++) await new Promise(resolve => setTimeout(resolve, 0));
      const button = harness.getPanelRoot()!.querySelector('.cdp-evidence-export-btn') as HTMLButtonElement;
      button.dispatchEvent(new Event('click')); button.dispatchEvent(new Event('click'));
      assert.equal(delivered.length, 1); assert.equal(button.disabled, true);
      assert.equal(JSON.parse(delivered[0]!.artifact.content).code, 'FR');
      panel.hide(); assert.equal(delivered[0]!.signal.aborted, true);
      settle({ state: 'host-accepted' }); await new Promise(resolve => setImmediate(resolve));
      assert.deepEqual(harness.getToasts(), []);
    } finally { harness.cleanup(); }
  });

  it('passes the active dossier context to the evidence exporter for Pro users when clicked', async () => {
    const harness = await createCountryDeepDivePanelHarness({ premiumAccess: true });
    try {
      const panel = harness.createPanel();
      panel.show('France', 'FR', {
        code: 'FR',
        name: 'France',
        score: 38,
        level: 'normal',
        trend: 'stable',
        change24h: 0,
        components: { unrest: 8, conflict: 12, security: 9, information: 4 },
        lastUpdated: null,
      }, {
        criticalNews: 2,
        protests: 0,
        militaryFlights: 1,
        militaryVessels: 0,
        militaryFlightsInCountry: 0,
        militaryVesselsInCountry: 0,
        outages: 0,
        aisDisruptions: 0,
        satelliteFires: 0,
        radiationAnomalies: 0,
        temporalAnomalies: 0,
        cyberThreats: 0,
        earthquakes: 0,
        displacementOutflow: 0,
        climateStress: 0,
        conflictEvents: 0,
        activeStrikes: 0,
        orefSirens: 0,
        orefHistory24h: 0,
        aviationDisruptions: 0,
        travelAdvisories: 1,
        travelAdvisoryMaxLevel: 'exercise caution',
        gpsJammingHexes: 0,
        isTier1: true,
        thermalEscalations: 0,
        sanctionsDesignations: 0,
        sanctionsNewDesignations: 0,
      });
      panel.updateBrief({
        code: 'FR',
        brief: 'SITUATION NOW\n- Demonstrations remain localized.',
        generatedAt: '2026-06-10T11:55:00.000Z',
        cached: true,
      });
      panel.updateNews([{
        title: 'Transport unions announce strikes',
        source: 'Reuters',
        link: 'https://example.com/story',
        pubDate: '2026-06-10T06:00:00.000Z',
        threat: { level: 'medium' },
      }]);

      const button = harness.getPanelRoot()?.querySelector('.cdp-evidence-export-btn') as HTMLButtonElement | null;
      assert.ok(button, 'expected evidence export button');
      button.dispatchEvent(new Event('click'));

      await new Promise(resolve => setImmediate(resolve));

      const exports = harness.getEvidenceExports();
      assert.equal(exports.length, 1);
      assert.equal(exports[0].country, 'France');
      assert.equal(exports[0].code, 'FR');
      assert.equal(exports[0].context, 'Country dossier');
      assert.equal(exports[0].score, 38);
      assert.equal(exports[0].signals.criticalNews, 2);
      assert.equal(exports[0].signals.militaryFlights, 1);
      assert.equal(exports[0].brief, 'SITUATION NOW\n- Demonstrations remain localized.');
      assert.equal(exports[0].briefGeneratedAt, '2026-06-10T11:55:00.000Z');
      assert.equal(exports[0].briefCached, true);
      assert.equal(exports[0].headlines[0].title, 'Transport unions announce strikes');
      assert.equal(exports[0].headlines[0].source, 'Reuters');
      assert.equal(exports[0].headlines[0].link, 'https://example.com/story');
    } finally {
      harness.cleanup();
    }
  });

});
