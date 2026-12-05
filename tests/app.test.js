import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { hashPassword, hashSessionToken } from '../src/security.js';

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

  const logo = await fetch(`${baseUrl}/images/logo.png`);
  assert.equal(logo.status, 200);
  assert.match(logo.headers.get('content-type'), /image\/png/);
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
      if (sql.startsWith('UPDATE trucks')) {
        const error = new Error('foreign key violation');
        error.code = '23503';
        throw error;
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

    const update = await fetch(
      `http://127.0.0.1:${truckServer.address().port}/api/trucks/ABC1234`,
      {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          cookie: `amg_session=${token}`,
        },
        body: JSON.stringify({
          placa: 'ABC1235',
          modelo: 'Volvo FH',
          ano: 2022,
          base: 'Rio Verde',
        }),
      },
    );
    assert.equal(update.status, 409);
    assert.match((await update.json()).error, /usuários ou lançamentos vinculados/);
  } finally {
    await new Promise((resolve, reject) => {
      truckServer.close((error) => error ? reject(error) : resolve());
    });
  }
});

test('logs in an alphanumeric username with no CPF before empty-CPF matches', async () => {
  const password = 'driver-password-123';
  const users = [
    {
      id: 'd2719b0f-7287-48f3-93ea-998220e758fc',
      name: 'Administrador',
      login: 'admin',
      cpf: null,
      email: null,
      role: 'ADMIN',
      active: true,
      base: 'Rio Verde',
      default_plate: null,
      password_hash: await hashPassword('admin-password-123'),
    },
    {
      id: 'bc728a39-7db4-4f4a-9b9f-8ae32d313aae',
      name: 'Motorista Teste',
      login: 'teste',
      cpf: '123.456.789-01',
      email: null,
      role: 'MOTORISTA',
      active: true,
      base: 'Rio Verde',
      default_plate: null,
      password_hash: await hashPassword(password),
    },
  ];
  const pool = {
    async query(sql, values = []) {
      if (sql.includes('FROM users') && sql.includes('password_hash')) {
        const [login, cpfDigits] = values;
        const cpfConditionIsGuarded = sql.includes("$2 <> ''");
        const account = users.find((user) => (
          user.login.toLowerCase() === login
          || user.email?.toLowerCase() === login
          || ((!cpfConditionIsGuarded || cpfDigits !== '')
            && (user.cpf || '').replace(/\D/g, '') === cpfDigits)
        ));
        return { rows: account ? [account] : [], rowCount: account ? 1 : 0 };
      }
      if (sql.startsWith('INSERT INTO sessions')) {
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith('DELETE FROM sessions')) {
        return { rows: [], rowCount: 0 };
      }
      throw new Error(`Unexpected query: ${sql}`);
    },
  };
  const loginServer = createApp({ pool }).listen(0, '127.0.0.1');
  await new Promise((resolve) => loginServer.once('listening', resolve));

  try {
    const response = await fetch(`http://127.0.0.1:${loginServer.address().port}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ login: 'teste', password }),
    });

    assert.equal(response.status, 200);
    assert.equal((await response.json()).user.login, 'teste');

    const invalidCpfLikeEmail = await fetch(
      `http://127.0.0.1:${loginServer.address().port}/api/auth/login`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          login: 'empresa12345678901@example.com',
          password,
        }),
      },
    );
    assert.equal(invalidCpfLikeEmail.status, 401);
  } finally {
    await new Promise((resolve, reject) => {
      loginServer.close((error) => error ? reject(error) : resolve());
    });
  }
});

test('generates unique user logins and accepts eight-character passwords', async () => {
  const token = 'admin-session-token';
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
  const logins = new Set(['admin']);
  const createdUsers = [];
  const pool = {
    async query(sql, values = []) {
      if (sql.includes('FROM sessions s')) {
        assert.deepEqual(values, [hashSessionToken(token)]);
        return { rows: [admin], rowCount: 1 };
      }
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes('pg_advisory_xact_lock')) {
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith('SELECT 1 FROM users WHERE lower(login) = $1')) {
        const exists = logins.has(values[0]);
        return { rows: exists ? [{ '?column?': 1 }] : [], rowCount: exists ? 1 : 0 };
      }
      if (sql.startsWith('INSERT INTO users')) {
        createdUsers.push({ id: values[0], login: values[2], hash: values[3] });
        logins.add(values[2]);
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith('UPDATE users SET password_hash')) {
        return { rows: [{ id: values[1] }], rowCount: 1 };
      }
      if (sql.startsWith('DELETE FROM sessions')) {
        return { rows: [], rowCount: 0 };
      }
      throw new Error(`Unexpected query: ${sql}`);
    },
    async connect() {
      return this;
    },
    release() {},
  };
  const userServer = createApp({ pool }).listen(0, '127.0.0.1');
  await new Promise((resolve) => userServer.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${userServer.address().port}`;

  try {
    const createUser = async () => fetch(`${baseUrl}/api/users`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: `amg_session=${token}`,
      },
      body: JSON.stringify({
        nome: 'José da Silva',
        senha: 'senha123',
        perfil: 'MOTORISTA',
        base: 'Rio Verde',
        placa: '',
      }),
    });

    const first = await createUser();
    const firstUser = await first.json();
    assert.equal(first.status, 201);
    assert.equal(firstUser.login, 'jose.da.silva');

    const second = await createUser();
    const secondUser = await second.json();
    assert.equal(second.status, 201);
    assert.equal(secondUser.login, 'jose.da.silva.2');
    assert.equal(createdUsers.length, 2);
    assert.ok(createdUsers.every((user) => user.hash.startsWith('scrypt$')));

    const reset = await fetch(`${baseUrl}/api/users/${firstUser.id}/password`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        cookie: `amg_session=${token}`,
      },
      body: JSON.stringify({ senha: 'nova1234' }),
    });
    assert.equal(reset.status, 204);
  } finally {
    await new Promise((resolve, reject) => {
      userServer.close((error) => error ? reject(error) : resolve());
    });
  }
});

test('allows only administrators to update a maintenance status', async () => {
  const adminToken = 'maintenance-admin-session';
  const driverToken = 'maintenance-driver-session';
  const recordId = 'c3e6e5fc-c1dc-4ba8-b837-cbb9493b0711';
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
  const driver = {
    ...admin,
    id: 'bc728a39-7db4-4f4a-9b9f-8ae32d313aae',
    name: 'Motorista',
    login: 'motorista',
    role: 'MOTORISTA',
  };
  const sessions = new Map([
    [hashSessionToken(adminToken), admin],
    [hashSessionToken(driverToken), driver],
  ]);
  const updates = [];
  const pool = {
    async query(sql, values = []) {
      if (sql.includes('FROM sessions s')) {
        const user = sessions.get(values[0]);
        return { rows: user ? [user] : [], rowCount: user ? 1 : 0 };
      }
      if (sql.startsWith('UPDATE maintenance_records SET status')) {
        updates.push(values);
        return { rows: [{ id: values[1] }], rowCount: 1 };
      }
      throw new Error(`Unexpected query: ${sql}`);
    },
  };
  const revisionServer = createApp({ pool }).listen(0, '127.0.0.1');
  await new Promise((resolve) => revisionServer.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${revisionServer.address().port}`;

  try {
    const update = (token, status) => fetch(`${baseUrl}/api/revisions/${recordId}/status`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        cookie: `amg_session=${token}`,
      },
      body: JSON.stringify({ status }),
    });

    const allowed = await update(adminToken, 'Concluída');
    assert.equal(allowed.status, 204);
    assert.deepEqual(updates, [['Concluída', recordId]]);

    const forbidden = await update(driverToken, 'Em andamento');
    assert.equal(forbidden.status, 403);
    assert.equal(updates.length, 1);

    const invalid = await update(adminToken, 'Não iniciado');
    assert.equal(invalid.status, 422);
    assert.equal(updates.length, 1);
  } finally {
    await new Promise((resolve, reject) => {
      revisionServer.close((error) => error ? reject(error) : resolve());
    });
  }
});

test('prevents the only active administrator from demoting their own account', async () => {
  const token = 'last-admin-session-token';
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
  let updateAttempted = false;
  const pool = {
    async query(sql, values = []) {
      if (sql.includes('FROM sessions s')) {
        assert.deepEqual(values, [hashSessionToken(token)]);
        return { rows: [admin], rowCount: 1 };
      }
      if (sql.includes("WHERE role = 'ADMIN' AND active = true AND id <> $1")) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.startsWith('UPDATE users SET name')) {
        updateAttempted = true;
        return { rows: [], rowCount: 1 };
      }
      throw new Error(`Unexpected query: ${sql}`);
    },
  };
  const adminServer = createApp({ pool }).listen(0, '127.0.0.1');
  await new Promise((resolve) => adminServer.once('listening', resolve));

  try {
    const response = await fetch(
      `http://127.0.0.1:${adminServer.address().port}/api/users/${admin.id}`,
      {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          cookie: `amg_session=${token}`,
        },
        body: JSON.stringify({
          nome: admin.name,
          perfil: 'MOTORISTA',
          base: admin.base,
          placa: '',
        }),
      },
    );
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /administrador ativo/);
    assert.equal(updateAttempted, false);
  } finally {
    await new Promise((resolve, reject) => {
      adminServer.close((error) => error ? reject(error) : resolve());
    });
  }
});
