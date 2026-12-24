import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

import { toPlaceWeather, weatherPoint } from '../server/worldmonitor/infrastructure/v1/get-place-weather.ts';
import { parseSourceEntry } from '../src/services/live-video/model.ts';
import { AutoTour, DWELL_MS, neighbour, parseRoute, placesIn, SKIP_MS, temperatureText, weatherText } from '../src/korea/tour-model.ts';
import { OFFICIAL_SITES, PLACE_GROUPS, PLACES } from '../src/korea/tour-places.ts';

describe('the 구경 place list', () => {
  it('has unique ids and videos, both groups, and every field filled', () => {
    assert.equal(new Set(PLACES.map((place) => place.id)).size, PLACES.length);
    const videos = PLACES.map((place) => (place.video.kind === 'camera' ? place.video.cameraId : place.video.videoId));
    assert.equal(new Set(videos).size, videos.length);
    for (const group of PLACE_GROUPS) assert.ok(placesIn(group).length > 0, group);
    for (const place of PLACES) {
      assert.match(place.id, /^[a-z0-9-]+$/);
      for (const text of [place.name, place.region, place.sees, place.provider]) assert.ok(text.trim(), place.id);
      assert.ok(weatherPoint(place.lat, place.lon), `${place.id} is outside Korea`);
      assert.equal(new URL(place.officialUrl).protocol, 'https:');
      if (place.video.kind === 'youtube') assert.ok(parseSourceEntry(place.video.videoId).ok, place.id);
      else assert.match(place.video.cameraId, /^(utic|its)-[A-Z0-9]+$/);
      assert.equal(place.estimated, place.video.kind === 'youtube');
    }
  });

  it('writes no stream address, and links official pages only', () => {
    assert.doesNotMatch(JSON.stringify([PLACES, OFFICIAL_SITES]), /m3u8|rtsp:|rtmp:/i);
    assert.equal(new Set(OFFICIAL_SITES.map((site) => site.url)).size, OFFICIAL_SITES.length);
    for (const site of OFFICIAL_SITES) assert.equal(new URL(site.url).protocol, 'https:');
  });

  it('goes round within one group', () => {
    const list = placesIn('동네');
    assert.equal(neighbour(list[list.length - 1]!, 1), list[0]);
    assert.equal(neighbour(list[0]!, -1), list[list.length - 1]);
  });
});

describe('the address', () => {
  it('opens the tour with #tour and #tour=<id>, and the incidents otherwise', () => {
    assert.deepEqual(parseRoute('#tour'), { mode: 'tour', placeId: null });
    assert.deepEqual(parseRoute('#tour=seokchon'), { mode: 'tour', placeId: 'seokchon' });
    for (const hash of ['', '#', '#tourism', '#tour=<b>']) assert.equal(parseRoute(hash).mode, 'incidents', hash);
  });
});

describe('the auto tour', () => {
  let advanced = 0;
  let gaveUp = 0;
  let tour: AutoTour;

  beforeEach(() => {
    mock.timers.enable({ apis: ['setTimeout'] });
    advanced = 0;
    gaveUp = 0;
    tour = new AutoTour({ advance: () => { advanced += 1; }, gaveUp: () => { gaveUp += 1; }, size: () => 3 });
  });
  afterEach(() => mock.timers.reset());

  it('counts its 60 seconds from the moment playback is confirmed', () => {
    tour.setOn(true);
    tour.arrived(false);
    mock.timers.tick(DWELL_MS * 2);
    assert.equal(advanced, 0);
    tour.report('live');
    mock.timers.tick(DWELL_MS - 1);
    assert.equal(advanced, 0);
    mock.timers.tick(1);
    assert.equal(advanced, 1);
  });

  it('counts again after the viewer moves, and not while stopped', () => {
    tour.setOn(true);
    tour.report('live');
    mock.timers.tick(DWELL_MS - 10);
    tour.arrived(true);
    mock.timers.tick(DWELL_MS);
    assert.equal(advanced, 0);
    tour.report('live');
    tour.stop();
    mock.timers.tick(DWELL_MS * 2);
    assert.equal(advanced, 0);
  });

  it('keeps its count through a short reconnect of a confirmed place', () => {
    tour.setOn(true);
    tour.arrived(false);
    tour.report('live');
    mock.timers.tick(DWELL_MS - 1_000);
    tour.report('connecting');
    tour.report('live');
    mock.timers.tick(1_000);
    assert.equal(advanced, 1);
  });

  it('skips an off place it reached itself, but not one the viewer picked', () => {
    tour.setOn(true);
    tour.arrived(true);
    tour.report('off');
    mock.timers.tick(DWELL_MS * 2);
    assert.equal(advanced, 0);
    tour.arrived(false);
    tour.report('off');
    mock.timers.tick(SKIP_MS);
    assert.equal(advanced, 1);
  });

  it('stops after a whole round with nothing live', () => {
    tour.setOn(true);
    for (let index = 0; index < 3; index += 1) {
      tour.arrived(false);
      tour.report('off');
      mock.timers.tick(SKIP_MS);
    }
    assert.equal(advanced, 2);
    assert.equal(gaveUp, 1);
    assert.equal(tour.on, false);
  });

  it('moves along when turned on over an off place', () => {
    tour.arrived(true);
    tour.report('off');
    tour.setOn(true);
    mock.timers.tick(SKIP_MS);
    assert.equal(advanced, 1);
  });
});

describe('the weather', () => {
  const payload = {
    current: { time: 1_798_200_000, temperature_2m: -0.3, weather_code: 3 },
    daily: { sunrise: [1_798_151_000], sunset: [1_798_186_000] },
  };

  it('turns Open-Meteo seconds into the response', () => {
    assert.deepEqual(toPlaceWeather(payload), {
      available: true, temperatureC: -0.3, weatherCode: 3, observedAt: 1_798_200_000_000, sunriseAt: 1_798_151_000_000, sunsetAt: 1_798_186_000_000,
    });
  });

  it('is nothing when a value is missing', () => {
    assert.equal(toPlaceWeather(null), null);
    assert.equal(toPlaceWeather({ error: true, reason: 'x' }), null);
    assert.equal(toPlaceWeather({ ...payload, daily: { sunrise: [], sunset: [] } }), null);
    assert.equal(toPlaceWeather({ ...payload, current: { ...payload.current, temperature_2m: null } }), null);
  });

  it('takes points in Korea only, rounded to two decimals', () => {
    assert.deepEqual(weatherPoint(37.652123, 127.068987), { lat: '37.65', lon: '127.07' });
    for (const [lat, lon] of [[32.9, 127], [39.1, 127], [37, 123.9], [37, 132.1], [Number.NaN, 127]]) assert.equal(weatherPoint(lat!, lon!), null);
  });

  it('is said in Korean, without a minus zero', () => {
    assert.equal(weatherText(0), '맑음');
    assert.equal(weatherText(73), '눈');
    assert.equal(temperatureText(-0.3), '0°');
    assert.equal(temperatureText(1.6), '2°');
  });
});
