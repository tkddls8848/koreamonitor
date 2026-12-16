import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { BORDER_SOURCES, FETCHERS, routeSeedOptions } from '../scripts/lib/border-route-sources.mjs';
import { parsePanama, parsePanamaText } from '../scripts/lib/border-authorized-reports.mjs';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

test('the Panama source has its own fetcher and report clock', () => {
  assert.equal(typeof FETCHERS.panama, 'function');
  assert.equal(BORDER_SOURCES.panama.maxContentAgeMin, 75 * 1440);
  assert.equal(routeSeedOptions('panama').maxStaleMin, 2880);
});

const panamaText = (counts = '539 34 19 39 43 43 102 40 148 71 - - -', cutoff = '30 de septiembre') => `
Cuadro No. 001 TRANSITO IRREGULAR DE EXTRANJEROS POR LA FRONTERA CON COLOMBIA POR REGION: ANO 2026
Region Total Ene. Feb. Mar. Abr. May. Jun. Jul. Ago. Sep. Oct. Nov. Dic.
Total ${counts}
Cifras preliminares sujetas a revision y actualizacion al ${cutoff} de 2026
`;

test('Panama takes complete monthly arrivals, not the year-to-date figure or a partial month', () => {
  const [route] = parsePanamaText(panamaText());
  assert.equal(route.latestCount, 71);
  assert.equal(route.asOf, '2026-09-30');
  assert.equal(route.kind, 'arrival');
  assert.equal(route.countryCode, 'PA');
  assert.equal(route.originCode, 'CO');
  assert.equal(parsePanamaText(panamaText(undefined, '15 de septiembre'))[0].latestCount, 148);
  assert.equal(parsePanamaText(panamaText(undefined, '15 de septiembre'))[0].asOf, '2026-08-31');
  assert.equal(parsePanamaText(panamaText('468 34 19 39 43 43 102 40 148 0 - - -'))[0].latestCount, 0);
});

test('Panama rejects unknown published months, inconsistent totals and invalid report dates', () => {
  for (const text of [panamaText().replace('539', '540'), panamaText().replace('148', '-'), panamaText().replace('539', '..'), panamaText(undefined, '31 de septiembre'), panamaText().replace('Ene.', 'Jan.'), '<html>unavailable</html>']) {
    assert.throws(() => parsePanamaText(text), /Panama|report count/);
  }
});

function pdf(text) {
  const stream = `BT /F1 10 Tf 30 750 Td ${text.trim().split('\n').map((line, i) => `${i ? '0 -15 Td ' : ''}(${line.replace(/[()\\]/g, '\\$&')}) Tj`).join('\n')} ET`;
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1200 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`];
  let body = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, i) => { offsets.push(Buffer.byteLength(body)); body += `${i + 1} 0 obj\n${object}\nendobj\n`; });
  const start = Buffer.byteLength(body);
  body += `xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
  return new Uint8Array(Buffer.from(body));
}

test('Panama reads PDF bytes through the real text parser', async () => {
  const [route] = await parsePanama(pdf(panamaText()));
  assert.equal(route.latestCount, 71);
  assert.equal(route.asOf, '2026-09-30');
  await assert.rejects(() => parsePanama(new Uint8Array(Buffer.from('not a PDF'))));
});

test('official page discovery follows changing release links and ignores external attachments', async () => {
  const requests = [];
  globalThis.fetch = async input => {
    const url = String(input);
    requests.push(url);
    if (url === BORDER_SOURCES.panama.url) return new Response('<a href="https://www.migracion.gob.pa/wp-content/uploads/2026/11/IRREGULARES-POR-DARIEN-2025-2.pdf" aria-label="Abrir PDF: Tránsito Irregular por Darién 2025">archive</a><a href="https://www.migracion.gob.pa/wp-content/uploads/2026/07/IRREGULARES-POR-DARIEN.pdf" aria-label="Abrir PDF: Tránsito Irregular por Darién 2026">current</a>');
    if (url.endsWith('IRREGULARES-POR-DARIEN.pdf')) return new Response(pdf(panamaText()));
    throw new Error(`unexpected request ${url}`);
  };
  assert.equal((await FETCHERS.panama()).routes[0].latestCount, 71);
  assert.ok(requests.every(url => !url.includes('untrusted.test')));
});

test('Panama refuses a document whose report year disagrees with the source page', async () => {
  globalThis.fetch = async input => String(input) === BORDER_SOURCES.panama.url
    ? new Response('<a href="https://www.migracion.gob.pa/wp-content/uploads/2026/07/IRREGULARES-POR-DARIEN.pdf" aria-label="Abrir PDF: Tránsito Irregular por Darién 2025">report</a>')
    : new Response(pdf(panamaText()));
  await assert.rejects(() => FETCHERS.panama(), /report year/);
});
