import { monthlyRoute } from './border-route-arrivals.mjs';

const SPANISH_MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const endOfMonth = (year, month) => new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10);
const normalize = text => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const observation = value => {
  const text = String(value ?? '').trim().replace(/,/g, '');
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(Number(text))) throw new Error('invalid report count');
  return Number(text);
};

export function parsePanamaText(text) {
  const normalized = normalize(text);
  if (!/transito irregular de extranjeros por la frontera con colombia/.test(normalized)) throw new Error('invalid Panama report title');
  const cutoff = normalized.match(/actualizacion al (\d{1,2}) de ([a-z]+) de (20\d{2})/);
  const month = SPANISH_MONTHS.indexOf(cutoff?.[2]);
  if (!cutoff || month < 0) throw new Error('missing Panama report date');
  const year = Number(cutoff[3]);
  const date = `${year}-${String(month + 1).padStart(2, '0')}-${cutoff[1].padStart(2, '0')}`;
  if (!Number.isFinite(Date.parse(date)) || new Date(Date.parse(date)).toISOString().slice(0, 10) !== date) throw new Error('invalid Panama report date');
  const table = normalized.match(/region\s+total\s+ene\.\s+feb\.\s+mar\.\s+abr\.\s+may\.\s+jun\.\s+jul\.\s+ago\.\s+sep\.\s+oct\.\s+nov\.\s+dic\.\s*\n\s*total\s+([^\n]+)/);
  const cells = table?.[1].trim().split(/\s+/);
  if (!cells || cells.length !== 13) throw new Error('missing Panama monthly totals');
  const published = cells.slice(1, month + 2).map(observation);
  if (cells.slice(month + 2).some(c => c !== '-') || published.reduce((a, b) => a + b, 0) !== observation(cells[0])) throw new Error('inconsistent Panama yearly total');
  const complete = date === endOfMonth(year, month) ? published : published.slice(0, -1);
  const points = complete.map((count, i) => ({ date: endOfMonth(year, i), count }));
  return [{ id: 'darien-gap', name: 'Darién Gap arrivals into Panama', countryCode: 'PA', originCode: 'CO', kind: 'arrival', measure: 'monthly', latitude: 8.1, longitude: -77.4, ...monthlyRoute(points) }];
}

export async function parsePanama(bytes) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, useSystemFonts: false, verbosity: 0 });
  try {
    const doc = await task.promise;
    const page = await doc.getPage(1);
    const content = await page.getTextContent();
    const lines = new Map();
    for (const item of content.items) {
      if (!item.str?.trim()) continue;
      const y = Math.round(item.transform[5]);
      if (!lines.has(y)) lines.set(y, []);
      lines.get(y).push(item);
    }
    const text = [...lines].sort(([a], [b]) => b - a).map(([, items]) => items.sort((a, b) => a.transform[4] - b.transform[4]).map(i => i.str).join(' ')).join('\n');
    return parsePanamaText(text);
  } finally {
    await task.destroy();
  }
}
