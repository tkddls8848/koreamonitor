import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');

// ---------------------------------------------------------------------------
// Extract server-side classification data from _shared.ts source
// ---------------------------------------------------------------------------
const sharedSrc = readFileSync(
  join(root, 'server/koreamonitor/military/v1/_shared.ts'),
  'utf-8',
);

function extractArray(src, name) {
  // Match both `const X = [...]` and `const X = new Set([...])`
  const re = new RegExp(`(?:export )?const ${name}\\s*=\\s*(?:new Set\\()?\\[([\\s\\S]*?)\\]`);
  const m = src.match(re);
  if (!m) return [];
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
}

const MILITARY_PREFIXES = extractArray(sharedSrc, 'MILITARY_PREFIXES');
const SHORT_MILITARY_PREFIXES = extractArray(sharedSrc, 'SHORT_MILITARY_PREFIXES');
const AIRLINE_CODES = new Set(extractArray(sharedSrc, 'AIRLINE_CODES'));

function isMilitaryCallsign(callsign) {
  if (!callsign) return false;
  const cs = callsign.toUpperCase().trim();
  for (const prefix of MILITARY_PREFIXES) {
    if (cs.startsWith(prefix)) return true;
  }
  for (const prefix of SHORT_MILITARY_PREFIXES) {
    if (cs.startsWith(prefix) && cs.length > prefix.length && /\d/.test(cs[prefix.length]))
      return true;
  }
  if (/^[A-Z]{3}\d{1,2}$/.test(cs)) {
    const prefix = cs.slice(0, 3);
    if (!AIRLINE_CODES.has(prefix)) return true;
  }
  return false;
}
const seederSrc = readFileSync(join(root, 'scripts/seed-military-flights.mjs'), 'utf-8');

function extractHexRanges(src) {
  const ranges = [];
  const re = /start:\s*'([0-9A-Fa-f]+)',\s*end:\s*'([0-9A-Fa-f]+)'/g;
  let m;
  while ((m = re.exec(src)) !== null) {
    ranges.push({ start: m[1].toUpperCase(), end: m[2].toUpperCase() });
  }
  return ranges;
}

function extractExactAircraftRegistry(src, blockPattern) {
  const block = src.match(blockPattern)?.[1] ?? '';
  const records = {};
  const rowRe = /'([0-9A-F]{6})'\s*[:,]\s*\{\s*operator:\s*'([^']+)',\s*country:\s*'([^']+)',\s*aircraftType:\s*'([^']+)'/g;
  let match;
  while ((match = rowRe.exec(block)) !== null) {
    records[match[1]] = {
      operator: match[2],
      country: match[3],
      aircraftType: match[4],
    };
  }
  return records;
}

// ===========================================================================
// Tests
// ===========================================================================

describe('Military callsign classifier (server-side)', () => {
  describe('correctly identifies military callsigns', () => {
    const military = [
      'RCH1234', 'REACH01', 'MOOSE55', 'NAVY1', 'ARMY22',
      'COBRA11', 'DUKE01', 'SHELL22', 'RAPTOR1', 'REAPER01',
      'NATO01', 'GAF123', 'RAF01', 'FAF55', 'IAF01',
      'RSAF01', 'IRGC1', 'VKS01', 'PLAAF1',
    ];
    for (const cs of military) {
      it(`marks ${cs} as military`, () => {
        assert.ok(isMilitaryCallsign(cs), `${cs} should be military`);
      });
    }
  });

  describe('correctly identifies short-prefix military callsigns', () => {
    const shortMilitary = [
      'AE1234', 'RF01', 'TF122', 'PAT01', 'SAM1', 'OPS22',
    ];
    for (const cs of shortMilitary) {
      it(`marks ${cs} as military (short prefix + digit)`, () => {
        assert.ok(isMilitaryCallsign(cs), `${cs} should be military`);
      });
    }
  });

  describe('does NOT flag commercial airline callsigns', () => {
    const civilian = [
      'AEE123',  // Aegean Airlines
      'AEA456',  // Air Europa
      'THY1234', // Turkish Airlines
      'SVA123',  // Saudia
      'QTR456',  // Qatar Airways
      'UAE789',  // Emirates
      'BAW123',  // British Airways
      'AFR456',  // Air France
      'DLH789',  // Lufthansa
      'KLM12',   // KLM
      'AAL1234', // American Airlines
      'DAL5678', // Delta
      'UAL901',  // United
      'SWA1234', // Southwest
      'JAL123',  // Japan Airlines
      'ANA456',  // All Nippon Airways
      'KAL789',  // Korean Air
      'CCA123',  // Air China
      'AIC456',  // Air India
      'SIA789',  // Singapore Airlines
      'ELY123',  // El Al
      'RYR456',  // Ryanair
      'EZY789',  // easyJet
      'WZZ123',  // Wizz Air
      'FDX456',  // FedEx
      'UPS789',  // UPS
    ];
    for (const cs of civilian) {
      it(`does NOT mark ${cs} as military`, () => {
        assert.ok(!isMilitaryCallsign(cs), `${cs} should NOT be military`);
      });
    }
  });

  describe('short prefixes do NOT match when followed by letters', () => {
    const civilianShort = [
      'AEE123', // Aegean — starts with AE but next char is E (letter)
      'AERO1',  // Generic — starts with AE but not short-prefix match
      'RFAIR',  // hypothetical — RF followed by letter
      'TFLIGHT', // hypothetical — TF followed by letter
      'PATROL1', // starts with PAT but next char is R (letter)
      'SAMPLE',  // starts with SAM but next char is P (letter)
    ];
    for (const cs of civilianShort) {
      it(`does NOT mark ${cs} as military via short prefix`, () => {
        assert.ok(!isMilitaryCallsign(cs), `${cs} should NOT be military`);
      });
    }
  });
});
