import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildDeductionPrompt, splitDeductionContext } from '../server/koreamonitor/intelligence/v1/deduction-prompt.ts';
import { __testing__ as feedTesting } from '../server/koreamonitor/news/v1/list-feed-digest.ts';

const item = (title, source = 'Actual feed') => ({ title, source });
const decodeRows = context => splitDeductionContext(context).recentNews.map(row => JSON.parse(row));

// All three panel consumers pass this builder's string through geoContext.
// Assert both physical rows and parsed fields, not the absence of attack text.
describe('news context record boundary', () => {

  it('rejects malformed marked records without promoting them to prose', () => {
    const invalid = ['not JSON', 'null', '[]', '{"title":"x"}', '{"title":1,"source":"AP"}',
      '{"title":"x","source":"AP","extra":"y"}'];
    const context = `Recent News: (JSON records)\n${invalid.map(row => `- ${row}`).join('\n')}`;
    assert.deepEqual(decodeRows(context), []);
    assert.doesNotMatch(buildDeductionPrompt({ query: 'Assess', geoContext: context }).userPrompt, /Recent News Signals/);
  });

  it('keeps legacy news contexts and primary context supported', () => {
    assert.deepEqual(splitDeductionContext('Theater: Gulf.\n\nRecent News:\n- Talks continue (AP)'), {
      primaryContext: 'Theater: Gulf.', recentNews: ['Talks continue (AP)'],
    });
  });
});
