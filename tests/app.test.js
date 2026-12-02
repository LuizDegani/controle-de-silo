import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';

const pool = {
  async query() {
    return { rows: [], rowCount: 0 };
  },
};

const server = createApp({ pool }).listen(0, '127.0.0.1');
let baseUrl;

before(async () => {
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
});

test('serves the application and its static assets', async () => {
  const page = await fetch(baseUrl);
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.match(html, /assets\/js\/operacoes\.js/);

  const script = await fetch(`${baseUrl}/assets/js/operacoes.js`);
  assert.equal(script.status, 200);
  assert.match(script.headers.get('content-type'), /javascript/);
});

test('returns an anonymous session and protects operational data', async () => {
  const session = await fetch(`${baseUrl}/api/auth/session`);
  assert.deepEqual(await session.json(), { user: null });

  const data = await fetch(`${baseUrl}/api/bootstrap`);
  assert.equal(data.status, 401);
});

test('rejects cross-origin writes and malformed login data', async () => {
  const crossOrigin = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: 'https://other.example',
    },
    body: JSON.stringify({ login: 'admin', password: 'password' }),
  });
  assert.equal(crossOrigin.status, 403);

  const invalid = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ login: '', password: '' }),
  });
  assert.equal(invalid.status, 422);
});
