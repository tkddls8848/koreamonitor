import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  PARSERS, buildGlobalPolicy, parseTradeDefence, resolveCountry, summarizeList, tradeDefenceTargets,
} from '../scripts/_global-policy.mjs';
import { designationReadings } from '../scripts/_world-lens-observations.mjs';
import { publishLensDay, rankLens } from '../shared/world-lenses.ts';
import { collectGlobalPolicy } from '../scripts/seed-global-policy-actions.mjs';
import { buildImpactLinks } from '../scripts/seed-impact-links.mjs';

// Trimmed excerpts of the live files captured 2026-12-06.
const fixture = (name: string) => readFileSync(new URL(`./fixtures/global-policy/${name}`, import.meta.url), 'utf8');
const parsed = {
  EU: PARSERS.EU(fixture('eu-fsf.xml')), GB: PARSERS.GB(fixture('uk-sanctions-list.xml')),
  UN: PARSERS.UN(fixture('un-consolidated.xml')),
};
const sparql = JSON.parse(fixture('cellar-trade-defence.json')).results.bindings;
const DAY = 86_400_000;
const now = Date.parse('2026-12-06T04:00:00Z');

test('resolves the long official country forms the lists use', () => {
  assert.equal(resolveCountry('People’s Republic of China'), 'CN');
  assert.equal(resolveCountry('Republic of Belarus'), 'BY');
  assert.equal(resolveCountry('Democratic People\'s Republic of Korea'), 'KP');
  assert.equal(resolveCountry('Cyber'), null);
});

test('EU entries date from the first regulation and take regime state, then citizenship, then birth country', () => {
  const byId = Object.fromEntries(parsed.EU.entries.map((entry: any) => [entry.id, entry]));
  assert.equal(parsed.EU.publishedAt, Date.parse('2026-11-27T12:03:46.168+01:00'));
  assert.deepEqual([byId['EU.3862.44'].regime, byId['EU.3862.44'].state, byId['EU.3862.44'].listedAt], ['IRN', 'IR', Date.parse('2025-09-29')]);
  assert.equal(byId['EU.4231.93'].state, null);
  assert.deepEqual(byId['EU.4231.93'].countries, ['RU']);
  // Birth country fills in when no citizenship or address is given; the protected state is dropped later.
  assert.deepEqual(byId['EU.3331.57'].countries, ['UA']);
  assert.equal(byId['EU.3331.57'].excluded, 'UA');
  assert.deepEqual(byId['EU.5701.88'].countries, ['CN']);
});

test('UK and UN entries parse their own date, regime and country fields', () => {
  const uk = Object.fromEntries(parsed.GB.entries.map((entry: any) => [entry.id, entry]));
  assert.deepEqual([uk.RUS3812.listedAt, uk.RUS3812.state], [Date.parse('2026-12-02'), 'RU']);
  assert.equal(uk.LIB0080.state, 'LY');
  assert.equal(uk.GHR0214.state, null);
  const un = Object.fromEntries(parsed.UN.entries.map((entry: any) => [entry.id, entry]));
  assert.deepEqual([un['LYe.007'].listedAt, un['LYe.007'].state], [Date.parse('2026-11-24'), 'LY']);
  assert.deepEqual([un['QDi.001'].state, un['QDi.001'].countries], [null, ['EG']]);
});

test('groups new designations by regime and day and counts the whole list per country', () => {
  const uk = summarizeList(parsed.GB, now);
  assert.equal(uk.entryCount, 4);
  assert.equal(uk.unattributed, 1, 'a thematic designation with no nationality or address creates no link');
  assert.deepEqual(uk.actions.map((a: any) => [a.actor, a.regime, a.at, a.count, a.targets]), [
    ['GB', 'Russia (Sanctions) (EU Exit)', Date.parse('2026-12-02'), 2, { RU: 2 }],
    ['GB', 'Libya (Sanctions) (EU Exit)', Date.parse('2026-11-24'), 1, { LY: 1 }],
  ]);
  assert.deepEqual(uk.stock, { RU: 2, LY: 1 });
  assert.match(uk.actions[0].url, /^https:\/\/www\.gov\.uk\//);
  // A listing made 2025-09-29 is stock, not a new action, and the protected state is not a target.
  const eu = summarizeList(parsed.EU, now);
  assert.deepEqual(eu.actions, []);
  assert.deepEqual(eu.stock, { IR: 1, RU: 1, CN: 1 });
  assert.deepEqual(summarizeList(parsed.UN, now).actions.map((a: any) => a.targets), [{ LY: 1 }]);
});

test('trade defence keeps duty-imposing regulations and drops corrections and terminated parties', () => {
  const items = parseTradeDefence(sparql, now);
  assert.ok(!items.some((item: any) => item.celex === '32026R2538'), 'a correcting regulation is not a measure');
  const byCelex = Object.fromEntries(items.map((item: any) => [item.celex, item]));
  assert.deepEqual(byCelex['32026R2547'].targets, ['IN', 'JP', 'TW', 'TR', 'VN']);
  assert.equal(byCelex['32026R2547'].stage, 'definitive');
  assert.equal(byCelex['32026R2497'].stage, 'provisional');
  assert.deepEqual(byCelex['32026R2497'].targets, ['CN', 'MX', 'VN', 'UZ']);
  assert.equal(byCelex['32026R2547'].url, 'https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32026R2547');
  assert.deepEqual(tradeDefenceTargets('imposing a definitive anti-dumping duty on imports of steel originating in Egypt, Japan and Vietnam, and terminating the investigation on imports thereof originating in India'), ['EG', 'JP', 'VN']);
});

test('a failed list keeps its last summary as retained, then expires', () => {
  const first = buildGlobalPolicy({ lists: { EU: parsed.EU, GB: parsed.GB, UN: parsed.UN }, tradeDefence: { items: [] }, previous: null, now });
  assert.deepEqual(['EU', 'GB', 'UN'].map((list) => first.lists[list].status), ['ok', 'ok', 'ok']);
  const later = now + 2 * DAY;
  const retained = buildGlobalPolicy({ lists: { EU: { error: new Error('HTTP 503') }, GB: parsed.GB, UN: parsed.UN },
    tradeDefence: { error: new Error('HTTP 500') }, previous: first, now: later });
  assert.equal(retained.lists.EU.status, 'retained');
  assert.equal(retained.lists.EU.fetchedAt, now);
  assert.equal(retained.lists.EU.error, 'HTTP 503');
  assert.equal(retained.tradeDefence.status, 'retained');
  const expired = buildGlobalPolicy({ lists: { EU: { error: new Error('HTTP 503') } }, previous: first, now: now + 46 * DAY });
  assert.equal(expired.lists.EU.status, 'unavailable');
  assert.deepEqual(expired.lists.EU.actions, []);
});

test('the collector publishes whatever sources answer and fails only when none do', async () => {
  const quiet = { log() {}, warn() {} };
  const body = (url: string) => url.includes('sparql') ? JSON.stringify({ results: { bindings: sparql } })
    : url.includes('webgate') ? fixture('eu-fsf.xml') : url.includes('fcdo') ? fixture('uk-sanctions-list.xml')
      : fixture('un-consolidated.xml');
  // The fixtures are far smaller than a real list, so only the entry-count guard is bypassed here.
  const okFetch = async (url: URL | string) => new Response(body(String(url)));
  const down = await collectGlobalPolicy({ fetchFn: async () => new Response('no', { status: 503 }), now, log: quiet }).catch((error: Error) => error);
  assert.match(String(down), /Every global policy source failed/);
  const partial = await collectGlobalPolicy({
    fetchFn: async (url: URL | string) => String(url).includes('sparql') ? okFetch(url) : new Response('no', { status: 503 }), now, log: quiet,
  });
  assert.equal(partial.tradeDefence.status, 'ok');
  assert.ok(partial.tradeDefence.items.length >= 5);
  assert.ok(Object.values(partial.lists).every((list: any) => list.status === 'unavailable'));
});

const globalInputs = () => ({
  globalPolicy: buildGlobalPolicy({ lists: { EU: parsed.EU, GB: parsed.GB, UN: parsed.UN },
    tradeDefence: { items: parseTradeDefence(sparql, now) }, previous: null, now }),
});

test('impact links name the EU, UK and UN as actors with dated evidence', () => {
  const { links } = buildImpactLinks(globalInputs(), now);
  const byId = Object.fromEntries(links.map((link: any) => [link.id, link]));
  assert.ok(byId['sanctions:GB:RU'], 'UK designations of 2026-12-02');
  assert.ok(byId['sanctions:UN:LY'] && byId['sanctions:GB:LY']);
  assert.equal(byId['sanctions:GB:RU'].evidence[0].source, 'UK Sanctions List (FCDO)');
  assert.match(byId['sanctions:GB:RU'].evidence[0].title, /^2 new listings naming RU under Russia/);
  assert.equal(byId['sanctions:GB:RU'].lastSeen, Date.parse('2026-12-02'));
  // EU trade defence: each measure targets every named origin.
  assert.ok(byId['tariffs:EU:CN'] && byId['tariffs:EU:VN']);
  assert.equal(byId['tariffs:EU:CN'].evidence[0].source, 'EU Official Journal (EUR-Lex)');
  assert.ok(byId['tariffs:EU:CN'].evidence[0].url.startsWith('https://eur-lex.europa.eu/'));
  assert.ok(byId['tariffs:EU:CN'].magnitude > byId['tariffs:EU:KR']?.magnitude || !byId['tariffs:EU:KR']);
});

test('policy evidence counts for 30 days and then drops', () => {
  const inputs = globalInputs();
  const uk = inputs.globalPolicy.lists.GB.actions[0];
  const at = (days: number) => ({ globalPolicy: { ...inputs.globalPolicy, tradeDefence: { status: 'ok', items: [] },
    lists: { GB: { ...inputs.globalPolicy.lists.GB, actions: [{ ...uk, at: now - days * DAY }] } } } });
  assert.ok(buildImpactLinks(at(25), now).links.some((link: any) => link.id === 'sanctions:GB:RU'));
  assert.ok(!buildImpactLinks(at(31), now).links.some((link: any) => link.id === 'sanctions:GB:RU'));
  // Half weight at the end of the window.
  const fresh = buildImpactLinks(at(0), now).links.find((link: any) => link.id === 'sanctions:GB:RU').magnitude;
  const old = buildImpactLinks(at(30), now).links.find((link: any) => link.id === 'sanctions:GB:RU').magnitude;
  assert.ok(Math.abs(old - fresh / 2) <= 1, `${old} vs ${fresh}`);
});

test('an unavailable list creates no link and a retained one still does', () => {
  const inputs = globalInputs();
  const lists = { ...inputs.globalPolicy.lists, GB: { ...inputs.globalPolicy.lists.GB, status: 'unavailable' } };
  assert.ok(!buildImpactLinks({ globalPolicy: { ...inputs.globalPolicy, lists } }, now).links.some((link: any) => link.actor === 'GB'));
  const retained = { ...inputs.globalPolicy.lists, GB: { ...inputs.globalPolicy.lists.GB, status: 'retained' } };
  assert.ok(buildImpactLinks({ globalPolicy: { ...inputs.globalPolicy, lists: retained } }, now).links.some((link: any) => link.actor === 'GB'));
});

test('the sanctions designation lens adds the EU, UK and UN stock with provenance', () => {
  const { globalPolicy } = globalInputs();
  const snapshot = { fetchedAt: now - 100, datasetDate: now - DAY };
  const base = designationReadings({ RU: 100 }, { fetchedAt: now }, snapshot, now, globalPolicy);
  assert.deepEqual(base.RU.slice(0, 1), [100 + 2 + 1]);
  assert.equal(base.RU[2], `${new Date(globalPolicy.lists.UN.publishedAt).toISOString().slice(0, 10)} · OFAC·EU·UK·UN`);
  assert.deepEqual(base.RU[3], { OFAC: 100, EU: 1, GB: 2 });
  assert.deepEqual(base.IR.slice(0, 1), [1]);
  // Without a fresh OFAC snapshot the other lists still produce readings.
  const alone = designationReadings({ RU: 100 }, { fetchedAt: now - 30 * 3_600_000 }, snapshot, now, globalPolicy);
  assert.equal(alone.RU[0], 3);
  // A stale copy of a list drops out.
  const stale = { ...globalPolicy, lists: { ...globalPolicy.lists, EU: { ...globalPolicy.lists.EU, fetchedAt: now - 4 * DAY } } };
  assert.equal(designationReadings({ RU: 100 }, { fetchedAt: now }, snapshot, now, stale).RU[0], 102);
});

// Rows copied from Global Affairs Canada's live list of 2026-12-10.
const canada = () => PARSERS.CA(fixture('ca-consolidated.json'), 'Thu, 03 Dec 2026 21:41:55 GMT');

test('Canada counts the state its regulation targets, once per designee', () => {
  const rows = canada().entries.map((entry: any) => [entry.regime, entry.state, entry.id]);
  assert.deepEqual(rows.filter(([, state]) => state).map(([regime, state]) => `${regime}=${state}`).sort(), [
    'Belarus=BY', 'Myanmar (Burma)=MM', 'Russia=RU', 'Russia=RU', 'Russia=RU', 'Russia=RU', 'Venezuela=VE',
  ]);
  // Two ships called Aria are two ships. Menyailo's second schedule item is the same person, dated by the first.
  assert.equal(canada().entries.find((entry: any) => entry.id === 'sema-ca:russia:1-part-1:44').listedAt, Date.parse('2014-05-12'));
  assert.ok(!rows.some(([, , id]) => id === 'sema-ca:russia:1-part-1-1:6'));
  // Protected-state and thematic regulations name no target, and the list has no country field.
  assert.deepEqual(rows.filter(([, state]) => !state).map(([regime]) => regime).sort(),
    ['Hamas', 'JVCFOR', 'Moldova', 'Settler', 'Ukraine']);
  const summary = summarizeList(canada(), now);
  assert.deepEqual(summary.stock, { RU: 4, BY: 1, VE: 1, MM: 1 });
  // Only listings inside the window become actions: nothing here is dated by the fetch.
  assert.deepEqual(summary.actions, []);
  const [action] = summarizeList(canada(), Date.parse('2026-02-20')).actions;
  assert.deepEqual([action.actor, action.at, action.targets], ['CA', Date.parse('2026-02-19'), { RU: 1 }]);
});

test('a Canadian listing reaches the impact links under its own listing date', () => {
  const at = Date.parse('2026-02-20T00:00:00Z');
  const globalPolicy = buildGlobalPolicy({ lists: { CA: canada() }, tradeDefence: { items: [] }, previous: null, now: at });
  const link = buildImpactLinks({ globalPolicy }, at).links.find((row: any) => row.id === 'sanctions:CA:RU');
  assert.equal(link.lastSeen, Date.parse('2026-02-19'));
  assert.equal(link.evidence[0].source, 'Global Affairs Canada');
});

test('Canada joining the designation lens shows no 7- or 30-day change', () => {
  const lists = { EU: parsed.EU, GB: parsed.GB, UN: parsed.UN };
  const day = (list: any, date: string, previous: any) => publishLensDay(previous, { 'designation-stock': designationReadings(
    { RU: 100 }, { fetchedAt: now }, { fetchedAt: now, datasetDate: now - DAY }, now,
    buildGlobalPolicy({ lists: list, tradeDefence: { items: [] }, previous: null, now })) }, date);
  const row = (archive: any, date: string) => rankLens(archive, 'designation-stock', date).find((r: any) => r.country === 'RU')!;
  const before = day(lists, '2026-11-29', null);
  const joined = day({ ...lists, CA: canada() }, '2026-12-06', before);
  assert.equal(row(joined, '2026-12-06').value, row(before, '2026-11-29').value! + 4);
  assert.equal(row(joined, '2026-12-06').change7d, undefined);
  // Once both ends are built from the same lists, changes return.
  assert.equal(row(day({ ...lists, CA: canada() }, '2026-12-13', joined), '2026-12-13').change7d, 0);
});
