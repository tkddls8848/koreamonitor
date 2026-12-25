#!/usr/bin/env node
/**
 * Road CCTV camera list `road:cctv:v1` (design: docs/superpowers/specs/2026-12-21-road-cctv-layer-design.md).
 *
 * Once a day: the ITS list for expressways and for national roads, and UTIC's camera spreadsheet, one request each.
 * UTIC blocks addresses that crawl, so nothing here ever asks about a single camera. When one of the three lists
 * fails, its cameras from the last publication are kept and dated as they were.
 *
 * Only id, name, agency, road type and coordinates are stored: no stream address, key, camera password or camera IP.
 * No error or log line may carry a request URL, because both agencies take the key in the query string.
 */
import * as XLSX from '@e965/xlsx';

import {
  isItsQuotaAnswer, itsListUrl, KOREA_BOUNDS, mergeCameraFeeds, parseItsCameras, parseUticRows, roadCameraFeed, ROAD_CCTV_KEY, UTIC_ORIGIN, uticListUrl,
} from '../shared/road-cctv.ts';
import { CHROME_UA, loadEnvFile, readCanonicalValue, runSeed } from './_seed-utils.mjs';
import { isMainModule } from './lib/main-module.mjs';

export { ROAD_CCTV_KEY };

const TTL_SECONDS = 7 * 24 * 60 * 60;
/** Three missed daily runs, as api/health.js roadCctv. */
const MAX_STALE_MIN = 3 * 24 * 60;
const REQUEST_TIMEOUT_MS = 45_000;

export const declareRecords = (data) => data?.cameras?.length ?? 0;
export const isValidRoadCctv = (data) => Array.isArray(data?.cameras) && data.cameras.length > 0;

/** An error whose message is safe to print: the status or the socket code, never the request. */
class ListError extends Error {}

async function download(fetchImpl, url, headers = {}) {
  let response;
  try {
    response = await fetchImpl(url, {
      headers: { 'User-Agent': CHROME_UA, ...headers },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      const quota = isItsQuotaAnswer(await response.text().catch(() => ''));
      throw new ListError(quota ? 'monthly call limit used up' : `HTTP ${response.status}`);
    }
    return Buffer.from(await response.arrayBuffer());
  } catch (error) {
    if (error instanceof ListError) throw error;
    throw new ListError(`request failed (${error?.cause?.code ?? error?.name ?? 'unknown'})`);
  }
}

async function readIts(fetchImpl, key, type) {
  const bytes = await download(fetchImpl, itsListUrl(key, type, KOREA_BOUNDS));
  let body;
  try {
    body = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new ListError('answer is not JSON');
  }
  try {
    return parseItsCameras(body, type);
  } catch (error) {
    throw new ListError(error.message);
  }
}

async function readUtic(fetchImpl, key) {
  const bytes = await download(fetchImpl, uticListUrl(key), { Referer: `${UTIC_ORIGIN}/guide/cctvOpenData.do` });
  try {
    const book = XLSX.read(bytes, { type: 'buffer' });
    return parseUticRows(XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { defval: '' }));
  } catch {
    throw new ListError('answer is not the camera spreadsheet');
  }
}

export async function collectRoadCameras({ env = process.env, fetchImpl = globalThis.fetch, previous, log = console.log, now = Date.now } = {}) {
  const itsKey = String(env.ITS_API_KEY ?? '').trim();
  const uticKey = String(env.UTIC_API_KEY ?? '').trim();
  const lists = [
    ['its-ex', 'ITS_API_KEY', itsKey, () => readIts(fetchImpl, itsKey, 'expressway')],
    ['its-its', 'ITS_API_KEY', itsKey, () => readIts(fetchImpl, itsKey, 'national')],
    ['utic', 'UTIC_API_KEY', uticKey, () => readUtic(fetchImpl, uticKey)],
  ];
  const results = {};
  const feeds = {};
  const fetchedAt = now();
  for (const [feed, keyName, key, read] of lists) {
    try {
      if (!key) throw new ListError(`${keyName} is not set`);
      const { cameras, ...counts } = await read();
      if (cameras.length === 0) throw new ListError('list has no cameras');
      results[feed] = cameras;
      feeds[feed] = { fetchedAt, count: cameras.length, ...counts };
      log(`  [road-cctv] ${feed}: ${cameras.length} cameras, ${counts.dropped} dropped${counts.excluded ? `, ${counts.excluded} ministry rows left to ITS` : ''}`);
    } catch (error) {
      results[feed] = null;
      log(`  [road-cctv] ${feed} failed: ${error instanceof ListError ? error.message : 'unexpected error'}`);
    }
  }
  if (Object.values(results).every((cameras) => cameras === null)) {
    // nonRetryable: withRetry would download all three again straight away.
    throw Object.assign(new Error('road-cctv: no camera list could be collected'), { nonRetryable: true });
  }
  const previousCameras = Array.isArray(previous?.cameras) ? previous.cameras : [];
  for (const [feed, cameras] of Object.entries(results)) {
    if (cameras) continue;
    const kept = previousCameras.filter((camera) => roadCameraFeed(camera.id) === feed).length;
    if (kept > 0) feeds[feed] = { ...previous.feeds?.[feed], count: kept };
  }
  return { fetchedAt, cameras: mergeCameraFeeds(previousCameras, results), feeds };
}

if (isMainModule(import.meta.url, process.argv[1])) {
  loadEnvFile(import.meta.url);
  const previous = await readCanonicalValue(ROAD_CCTV_KEY).catch(() => null);
  await runSeed('road', 'cctv', ROAD_CCTV_KEY, () => collectRoadCameras({ previous }), {
    validateFn: isValidRoadCctv,
    declareRecords,
    ttlSeconds: TTL_SECONDS,
    lockTtlMs: 180_000,
    sourceVersion: 'its-utic-v1',
    schemaVersion: 1,
    maxStaleMin: MAX_STALE_MIN,
  });
}
