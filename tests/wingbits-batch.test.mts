import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { transformSync } from 'esbuild';

import { AIRCRAFT_DETAILS_BATCH_LIMIT } from '../server/_shared/aircraft-details-batch.ts';
import { GENERATED_MESSAGE_RULES } from '../src/generated/server/request_validation.ts';
import { validateGeneratedRequest } from '../server/request-validator.ts';

const root = resolve(import.meta.dirname, '..');
const handlerSource = readFileSync(
  resolve(root, 'server/koreamonitor/military/v1/get-aircraft-details-batch.ts'),
  'utf8',
);
let moduleCounter = 0;

function replaceRequired(source: string, search: string | RegExp, replacement: string, label: string): string {
  const patched = source.replace(search, replacement);
  assert.notEqual(patched, source, `failed to patch Wingbits service import: ${label}`);
  return patched;
}

describe('Wingbits aircraft-details batching', () => {

  it('keeps the shared batch bound at or below what the generated validator enforces', () => {
    const maxItems = GENERATED_MESSAGE_RULES[
      'koreamonitor.military.v1.GetAircraftDetailsBatchRequest'
    ]?.fields?.icao24s?.repeatedMaxItems;

    assert.equal(typeof maxItems, 'number', 'generated rules must still declare icao24s.repeatedMaxItems');
    assert.ok(
      AIRCRAFT_DETAILS_BATCH_LIMIT <= (maxItems as number),
      `AIRCRAFT_DETAILS_BATCH_LIMIT (${AIRCRAFT_DETAILS_BATCH_LIMIT}) exceeds the validator's max_items (${maxItems}); the browser would emit requests the RPC validator rejects with HTTP 400`,
    );
  });
});
