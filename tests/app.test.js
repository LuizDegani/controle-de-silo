import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { hashSessionToken } from '../src/security.js';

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

test('creates a truck and returns a JSON response for the client', async () => {
  const token = 'valid-session-token';
  const admin = {
    id: 'd2719b0f-7287-48f3-93ea-998220e758fc',
    name: 'Administrador',
    login: 'admin',
    cpf: null,
    email: null,
    role: 'ADMIN',
    active: true,
    base: 'Rio Verde',
    default_plate: null,
  };
  const pool = {
    async query(sql, values = []) {
      if (sql.includes('FROM sessions s')) {
        assert.deepEqual(values, [hashSessionToken(token)]);
        return { rows: [admin], rowCount: 1 };
      }
      if (sql.startsWith('INSERT INTO trucks')) {
        assert.deepEqual(values, ['ABC1234', 'Volvo FH', 2022, 'Rio Verde']);
        return { rows: [], rowCount: 1 };
      }
      throw new Error(`Unexpected query: ${sql}`);
    },
  };
  const truckServer = createApp({ pool }).listen(0, '127.0.0.1');
  await new Promise((resolve) => truckServer.once('listening', resolve));

  try {
    const response = await fetch(`http://127.0.0.1:${truckServer.address().port}/api/trucks`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: `amg_session=${token}`,
      },
      body: JSON.stringify({
        placa: 'abc1234',
        modelo: 'Volvo FH',
        ano: 2022,
        base: 'Rio Verde',
      }),
    });

    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), { placa: 'ABC1234' });
  } finally {
    await new Promise((resolve, reject) => {
      truckServer.close((error) => error ? reject(error) : resolve());
    });
  }
});
