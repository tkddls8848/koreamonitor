import { strict as assert } from 'node:assert';
import test from 'node:test';
import handler from './bootstrap.js';

function makePreflight(origin) {
  return new Request('https://api.koreamonitor.test/api/bootstrap?keys=techReadiness', {
    method: 'OPTIONS',
    headers: {
      origin,
      'access-control-request-method': 'GET',
    },
  });
}

test('bootstrap preflight is compatible with credentialed browser fetches', async () => {
  const resp = await handler(makePreflight('http://localhost:3000'));

  assert.equal(resp.status, 204);
  assert.equal(resp.headers.get('access-control-allow-origin'), 'http://localhost:3000');
  assert.equal(resp.headers.get('access-control-allow-credentials'), 'true');
  assert.equal(resp.headers.get('vary'), 'Origin');
});

test('bootstrap GET response is compatible with credentialed browser fetches', async () => {
  const resp = await handler(new Request('https://api.koreamonitor.test/api/bootstrap?keys=techReadiness', {
    method: 'GET',
    headers: {
      origin: 'http://localhost:3000',
      authorization: 'Basic b3duZXI6cGFzc3dvcmQ=',
    },
  }));

  assert.equal(resp.status, 200);
  assert.equal(resp.headers.get('access-control-allow-origin'), 'http://localhost:3000');
  assert.equal(resp.headers.get('access-control-allow-credentials'), 'true');
  assert.equal(resp.headers.get('vary'), 'Origin');
});
