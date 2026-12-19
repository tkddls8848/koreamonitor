// 경보 지명 사전(scripts/lib/alert-gazetteer.mjs): 이름 → 좌표 정밀도, 실패-닫힘 규칙.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KO_NAMES, findPlace } from '../scripts/lib/alert-gazetteer.mjs';

test('every Korean alias points at a place the dictionary really has, and it matches Korean text', () => {
  for (const [iso2, names] of Object.entries(KO_NAMES)) {
    for (const [english, korean] of Object.entries(names)) {
      assert.equal(findPlace(iso2, `Strike on ${english}`)?.nameEn, english, `${iso2} ${english}`);
      assert.equal(findPlace(iso2, `${korean}에서 폭발`)?.nameEn, english, `${iso2} ${korean}`);
    }
  }
});

test('a single named place is found only inside the given country, with word boundaries', () => {
  assert.deepEqual(findPlace('UA', 'Russia strikes Kharkiv with missiles'), { name: '하르키우', nameEn: 'Kharkiv', lat: 49.98, lon: 36.25, precision: 'city' });
  assert.equal(findPlace('RU', 'Russia strikes Kharkiv with missiles'), null);
  assert.equal(findPlace('UA', 'Kharkivska road reopened'), null);
});

test('two different places, an empty text or a bad country code are not placed', () => {
  assert.equal(findPlace('UA', 'Strikes hit Kyiv and Lviv'), null);
  assert.equal(findPlace('UA', ''), null);
  assert.equal(findPlace('', 'Kharkiv'), null);
  assert.equal(findPlace('ZZ', 'Kharkiv'), null);
  assert.equal(findPlace('UA', undefined), null);
});

test('regions are told apart from cities, and a name inside a longer region name is not counted twice', () => {
  assert.equal(findPlace('UA', 'Shelling in Chernihiv Oblast')?.precision, 'region');
  assert.equal(findPlace('IR', 'Unrest in Sistan and Baluchestan')?.precision, 'region');
  assert.equal(findPlace('IR', 'Explosion in Tehran')?.precision, 'city');
});

test('a capital standing for its government is not a place: "Moscow says" is the speaker, not the target', () => {
  assert.equal(findPlace('RU', 'Ukraine strikes bridge linking Russia to Crimea, Moscow says'), null);
  assert.equal(findPlace('UA', 'Kyiv warned of more strikes'), null);
  // The same city named once as the place and once as the speaker is still that one place.
  assert.equal(findPlace('RU', 'Drone strike hits Moscow, Moscow says')?.nameEn, 'Moscow');
  assert.equal(findPlace('RU', 'Drone strike hits Moscow suburb')?.nameEn, 'Moscow');
});
