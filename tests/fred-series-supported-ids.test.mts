import assert from 'node:assert/strict';
import test from 'node:test';
import { getFredSeries } from '../server/koreamonitor/economic/v1/get-fred-series';
import { ALLOWED_FRED_SERIES } from '../server/koreamonitor/economic/v1/_fred-shared';
import { ValidationError } from '../src/generated/server/koreamonitor/economic/v1/service_server';

const SUPPORTED = [...ALLOWED_FRED_SERIES].sort();

test('an unsupported series ID is rejected with the supported IDs in the message', async () => {
  const request = new Request('https://api.koreamonitor.test/api/economic/v1/get-fred-series?series_id=DEXUSEU');
  await assert.rejects(
    getFredSeries({ request, pathParams: {}, headers: {} }, { seriesId: 'DEXUSEU', limit: 0 }),
    (error: unknown) => {
      assert.ok(error instanceof ValidationError);
      assert.equal(error.violations[0]!.description, `Unsupported FRED series ID. Supported: ${SUPPORTED.join(', ')}`);
      return true;
    },
  );
});
