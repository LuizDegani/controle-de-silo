import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { z } from 'zod';
import {
  createSessionToken,
  hashPassword,
  hashSessionToken,
  verifyPassword,
} from './security.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const publicBases = ['Rio Verde', 'Ribas do Rio Pardo'];
const sessionTtlMs = 12 * 60 * 60 * 1000;

const loginSchema = z.object({
  login: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(256),
});

const userSchema = z.object({
  nome: z.string().trim().min(2).max(160),
  senha: z.string().min(8).max(256).optional(),
  perfil: z.enum(['ADMIN', 'MOTORISTA']),
  base: z.enum(publicBases),
  placa: z.string().trim().max(8).optional().default(''),
});

const truckSchema = z.object({
  placa: z.string().trim().min(5).max(8).regex(/^[A-Za-z0-9-]+$/),
  modelo: z.string().trim().min(2).max(120),
  ano: z.coerce.number().int().min(1990).max(2100),
  base: z.enum(publicBases),
});

const invoiceSchema = z.object({
  numero: z.string().trim().min(1).max(40),
  data: z.iso.date(),
  base: z.enum(publicBases),
  prod: z.string().trim().min(1).max(100),
  peso: z.coerce.number().positive().max(1_000_000),
  placa: z.string().trim().min(5).max(8),
  mot: z.string().uuid().optional(),
  obs: z.string().trim().max(2000).optional().default(''),
});

const maintenanceStatusSchema = z.enum([
  'Concluída',
  'Em andamento',
  'Atenção / manutenção pendente',
]);

const revisionStatusSchema = z.object({
  status: maintenanceStatusSchema,
});

const revisionSchema = z.object({
  placa: z.string().trim().min(5).max(8),
  mot: z.string().uuid().optional(),
  data: z.iso.date(),
  km: z.coerce.number().int().nonnegative().max(10_000_000),
  base: z.enum(publicBases),
  tipo: z.string().trim().min(1).max(100),
  itens: z.array(z.string().trim().min(1).max(100)).min(1).max(30),
  status: maintenanceStatusSchema,
  obs: z.string().trim().max(2000).optional().default(''),
});

const siloAdjustmentSchema = z.object({
  capacidade: z.coerce.number().positive().max(100_000_000),
  saldo: z.coerce.number().nonnegative().max(100_000_000),
  motivo: z.string().trim().min(3).max(1000),
});

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function parseBody(schema, body, res) {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    res.status(422).json({
      error: 'Confira os dados informados.',
      details: parsed.error.issues.map(({ path: field, message }) => ({
        field: field.join('.'),
        message,
      })),
    });
    return null;
  }
  return parsed.data;
}

function cookieValue(request, name) {
  const cookie = request.headers.cookie
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`));
  return cookie ? decodeURIComponent(cookie.slice(name.length + 1)) : null;
}

function setSessionCookie(response, token) {
  response.cookie('amg_session', token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    maxAge: sessionTtlMs,
  });
}

function clearSessionCookie(response) {
  response.clearCookie('amg_session', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
  });
}

function publicUser(row) {
  return {
    id: row.id,
    nome: row.name,
    login: row.login,
    cpf: row.cpf || '',
    email: row.email || '',
    perfil: row.role,
    ativo: row.active,
    base: row.base,
    placa: row.default_plate || '',
  };
}

function numeric(value) {
  return Number(value);
}

function userLoginBase(name) {
  const slug = name.normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 70)
    .replace(/\.+$/g, '');
  return slug.length >= 3 ? slug : 'usuario';
}

async function uniqueUserLogin(client, name) {
  const base = userLoginBase(name);
  for (let suffix = 1; suffix <= 10_000; suffix += 1) {
    const login = suffix === 1 ? base : `${base}.${suffix}`;
    const existing = await client.query(
      'SELECT 1 FROM users WHERE lower(login) = $1',
      [login],
    );
    if (!existing.rowCount) return login;
  }
  throw new HttpError(409, 'Não foi possível gerar um login único para este nome.');
}

function formatDate(value) {
  return value instanceof Date ? value.toISOString().slice(0, 10) : value;
}

async function transaction(pool, callback) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      console.error('Falha ao reverter transação:', rollbackError);
    }
    throw error;
  } finally {
    client.release();
  }
}

function ownerFilter(user, column) {
  return user.role === 'ADMIN'
    ? { clause: '', values: [] }
    : { clause: `WHERE ${column} = $1`, values: [user.id] };
}

async function loadBootstrap(pool, user) {
  const usersQuery = user.role === 'ADMIN'
    ? pool.query(
      `SELECT id, name, login, cpf, email, role, active, base, default_plate
       FROM users ORDER BY name`,
    )
    : pool.query(
      `SELECT id, name, login, cpf, email, role, active, base, default_plate
       FROM users WHERE id = $1`,
      [user.id],
    );
  const invoiceFilter = ownerFilter(user, 'driver_id');
  const movementFilter = ownerFilter(user, 'user_id');
  const [users, trucks, silos, invoices, revisions, movements] = await Promise.all([
    usersQuery,
    pool.query('SELECT plate, model, year, base FROM trucks ORDER BY plate'),
    pool.query('SELECT id, base, name, capacity, volume FROM silos ORDER BY base'),
    pool.query(
      `SELECT id, number, issue_date, base, product, weight, truck_plate,
              driver_id, observations, status, created_by, unloaded_at
       FROM invoices ${invoiceFilter.clause}
       ORDER BY created_at DESC LIMIT 1000`,
      invoiceFilter.values,
    ),
    pool.query(
      `SELECT id, truck_plate, driver_id, service_date, odometer, base,
              service_type, items, status, observations
       FROM maintenance_records ${invoiceFilter.clause}
       ORDER BY service_date DESC, created_at DESC LIMIT 1000`,
      invoiceFilter.values,
    ),
    pool.query(
      `SELECT id, occurred_at, base, type, user_id, invoice_number,
              truck_plate, delta, before_volume, after_volume, observations
       FROM silo_movements ${movementFilter.clause}
       ORDER BY occurred_at DESC LIMIT 1000`,
      movementFilter.values,
    ),
  ]);

  return {
    user: publicUser(user),
    users: users.rows.map(publicUser),
    trucks: trucks.rows.map((row) => ({
      placa: row.plate,
      modelo: row.model,
      ano: row.year,
      base: row.base,
    })),
    silos: silos.rows.map((row) => ({
      id: row.id,
      base: row.base,
      nome: row.name,
      cap: numeric(row.capacity),
      vol: numeric(row.volume),
    })),
    nfs: invoices.rows.map((row) => ({
      id: row.id,
      numero: row.number,
      data: formatDate(row.issue_date),
      base: row.base,
      prod: row.product,
      peso: numeric(row.weight),
      placa: row.truck_plate,
      mot: row.driver_id,
      obs: row.observations,
      user: row.created_by,
      status: {
        IN_TRANSIT: 'Em trânsito',
        UNLOADED: 'Descarregada',
        CANCELLED: 'Cancelada',
      }[row.status],
      dtDescarga: row.unloaded_at,
    })),
    revs: revisions.rows.map((row) => ({
      id: row.id,
      placa: row.truck_plate,
      mot: row.driver_id,
      data: formatDate(row.service_date),
      km: row.odometer,
      base: row.base,
      tipo: row.service_type,
      itens: row.items,
      status: row.status,
      obs: row.observations,
    })),
    mov: movements.rows.map((row) => ({
      id: row.id,
      ts: row.occurred_at,
      base: row.base,
      tipo: row.type,
      user: row.user_id,
      nf: row.invoice_number || '',
      placa: row.truck_plate || '',
      delta: numeric(row.delta),
      antes: numeric(row.before_volume),
      depois: numeric(row.after_volume),
      obs: row.observations,
    })),
  };
}

function requireAuth(request, response, next) {
  if (!request.user) {
    response.status(401).json({ error: 'Sua sessão expirou. Entre novamente.' });
    return;
  }
  next();
}

function requireAdmin(request, response, next) {
  if (request.user?.role !== 'ADMIN') {
    response.status(403).json({ error: 'Ação permitida somente para administradores.' });
    return;
  }
  next();
}

export function createApp({ pool }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', process.env.TRUST_PROXY === '1');
  app.use(helmet());
  app.use(express.json({ limit: '32kb' }));
  app.use((request, response, next) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)) {
      const origin = request.get('origin');
      if (origin && origin !== `${request.protocol}://${request.get('host')}`) {
        response.status(403).json({ error: 'Origem da requisição não permitida.' });
        return;
      }
    }
    next();
  });
  app.use('/assets', express.static(path.join(root, 'assets'), {
    dotfiles: 'deny',
    fallthrough: false,
    index: false,
  }));
  app.use('/images', express.static(path.join(root, 'images'), {
    dotfiles: 'deny',
    fallthrough: false,
    index: false,
  }));
  app.get(['/','/amaggi-operacoes.html'], (_request, response) => {
    response.sendFile(path.join(root, 'amaggi-operacoes.html'));
  });
  app.get('/healthz', async (_request, response) => {
    await pool.query('SELECT 1');
    response.json({ status: 'ok' });
  });

  app.use('/api', async (request, _response, next) => {
    try {
      const token = cookieValue(request, 'amg_session');
      if (token) {
        const session = await pool.query(
          `SELECT u.id, u.name, u.login, u.cpf, u.email, u.role,
                  u.active, u.base, u.default_plate
           FROM sessions s
           JOIN users u ON u.id = s.user_id
           WHERE s.token_hash = $1 AND s.expires_at > now() AND u.active = true`,
          [hashSessionToken(token)],
        );
        request.user = session.rows[0] || null;
        if (!request.user) clearSessionCookie(_response);
      }
      next();
    } catch (error) {
      next(error);
    }
  });

  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Muitas tentativas. Aguarde e tente novamente.' },
  });

  app.post('/api/auth/login', loginLimiter, async (request, response) => {
    const input = parseBody(loginSchema, request.body, response);
    if (!input) return;
    const login = input.login.toLowerCase();
    const cpfCandidate = /^[\d.\-\s]+$/.test(login)
      ? login.replace(/\D/g, '')
      : '';
    const cpfDigits = cpfCandidate.length === 11 ? cpfCandidate : '';
    const found = await pool.query(
      `SELECT id, name, login, cpf, email, role, active, base,
              default_plate, password_hash
       FROM users
       WHERE lower(login) = $1 OR lower(email) = $1 OR
             ($2 <> '' AND
              regexp_replace(coalesce(cpf, ''), '[^0-9]', '', 'g') = $2)
       ORDER BY CASE
         WHEN lower(login) = $1 THEN 0
         WHEN lower(email) = $1 THEN 1
         ELSE 2
       END
       LIMIT 1`,
      [login, cpfDigits],
    );
    const account = found.rows[0];
    const passwordValid = await verifyPassword(
      input.password,
      account?.password_hash,
    );
    if (!account || !account.active || !passwordValid) {
      response.status(401).json({ error: 'Usuário ou senha inválidos.' });
      return;
    }

    const token = createSessionToken();
    const expiresAt = new Date(Date.now() + sessionTtlMs);
    await pool.query(
      'INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)',
      [hashSessionToken(token), account.id, expiresAt],
    );
    await pool.query('DELETE FROM sessions WHERE expires_at <= now()');
    setSessionCookie(response, token);
    response.json({ user: publicUser(account) });
  });

  app.get('/api/auth/session', (request, response) => {
    response.json({ user: request.user ? publicUser(request.user) : null });
  });

  app.post('/api/auth/logout', requireAuth, async (request, response) => {
    const token = cookieValue(request, 'amg_session');
    if (token) {
      await pool.query('DELETE FROM sessions WHERE token_hash = $1', [
        hashSessionToken(token),
      ]);
    }
    clearSessionCookie(response);
    response.status(204).end();
  });

  app.get('/api/bootstrap', requireAuth, async (request, response) => {
    response.json(await loadBootstrap(pool, request.user));
  });

  app.post('/api/invoices', requireAuth, async (request, response) => {
    const input = parseBody(invoiceSchema, request.body, response);
    if (!input) return;
    const driverId = request.user.role === 'ADMIN'
      ? input.mot
      : request.user.id;
    if (!driverId) {
      response.status(422).json({ error: 'Selecione o motorista da nota fiscal.' });
      return;
    }
    const id = randomUUID();
    try {
      await pool.query(
        `INSERT INTO invoices
           (id, number, issue_date, base, product, weight, truck_plate,
            driver_id, observations, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          id, input.numero, input.data, input.base, input.prod, input.peso,
          input.placa.toUpperCase(), driverId, input.obs, request.user.id,
        ],
      );
    } catch (error) {
      if (error.code === '23505') {
        throw new HttpError(409, 'Já existe uma NF com esse número para esta base.');
      }
      throw error;
    }
    response.status(201).json({ id });
  });

  app.post('/api/invoices/:id/confirm', requireAuth, async (request, response) => {
    const id = z.uuid().safeParse(request.params.id);
    if (!id.success) throw new HttpError(400, 'Identificador de NF inválido.');
    const result = await transaction(pool, async (client) => {
      const invoice = await client.query(
        `SELECT id, number, base, weight, truck_plate, observations, status
         FROM invoices WHERE id = $1 FOR UPDATE`,
        [id.data],
      );
      const record = invoice.rows[0];
      if (!record) throw new HttpError(404, 'Nota fiscal não encontrada.');
      if (request.user.role !== 'ADMIN') {
        const owner = await client.query(
          'SELECT 1 FROM invoices WHERE id = $1 AND driver_id = $2',
          [id.data, request.user.id],
        );
        if (!owner.rowCount) throw new HttpError(403, 'Acesso negado a esta nota fiscal.');
      }
      if (record.status !== 'IN_TRANSIT') {
        throw new HttpError(409, 'Somente NFs em trânsito podem ser descarregadas.');
      }

      const siloResult = await client.query(
        'SELECT id, volume, capacity FROM silos WHERE base = $1 FOR UPDATE',
        [record.base],
      );
      const silo = siloResult.rows[0];
      if (!silo || numeric(silo.capacity) <= 0) {
        throw new HttpError(409, 'A capacidade do silo ainda não foi configurada.');
      }
      const before = numeric(silo.volume);
      const weight = numeric(record.weight);
      const after = Math.round((before + weight) * 100) / 100;
      if (after > numeric(silo.capacity)) {
        throw new HttpError(409, `A carga excede a capacidade livre de ${numeric(silo.capacity) - before} t.`);
      }

      await client.query(
        `UPDATE silos SET volume = $1, updated_at = now() WHERE id = $2`,
        [after, silo.id],
      );
      await client.query(
        `UPDATE invoices
         SET status = 'UNLOADED', unloaded_at = now(), confirmed_by = $1
         WHERE id = $2`,
        [request.user.id, id.data],
      );
      await client.query(
        `INSERT INTO silo_movements
           (id, base, type, user_id, invoice_id, invoice_number, truck_plate,
            delta, before_volume, after_volume, observations)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          randomUUID(), record.base, 'Entrada por NF (descarga confirmada)',
          request.user.id, record.id, record.number, record.truck_plate,
          weight, before, after, record.observations,
        ],
      );
      return { base: record.base, before, after };
    });
    response.json(result);
  });

  app.delete('/api/invoices/:id', requireAuth, async (request, response) => {
    const id = z.uuid().safeParse(request.params.id);
    if (!id.success) throw new HttpError(400, 'Identificador de NF inválido.');
    const result = await pool.query(
      `UPDATE invoices
       SET status = 'CANCELLED', cancelled_at = now(), cancelled_by = $1
       WHERE id = $2 AND status = 'IN_TRANSIT'
         AND (driver_id = $1 OR $3 = 'ADMIN')
       RETURNING id`,
      [request.user.id, id.data, request.user.role],
    );
    if (!result.rowCount) {
      throw new HttpError(409, 'NF não encontrada, sem permissão ou fora do status Em trânsito.');
    }
    response.status(204).end();
  });

  app.post('/api/revisions', requireAuth, async (request, response) => {
    const input = parseBody(revisionSchema, request.body, response);
    if (!input) return;
    const driverId = request.user.role === 'ADMIN'
      ? input.mot
      : request.user.id;
    if (!driverId) {
      response.status(422).json({ error: 'Selecione o motorista da revisão.' });
      return;
    }
    const id = randomUUID();
    await pool.query(
      `INSERT INTO maintenance_records
         (id, truck_plate, driver_id, service_date, odometer, base,
          service_type, items, status, observations, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        id, input.placa.toUpperCase(), driverId, input.data, input.km,
        input.base, input.tipo, input.itens, input.status, input.obs,
        request.user.id,
      ],
    );
    response.status(201).json({ id });
  });

  app.patch('/api/revisions/:id/status', requireAuth, requireAdmin, async (request, response) => {
    const id = z.uuid().safeParse(request.params.id);
    const input = parseBody(revisionStatusSchema, request.body, response);
    if (!input) return;
    if (!id.success) throw new HttpError(400, 'Identificador de revisão inválido.');
    const result = await pool.query(
      'UPDATE maintenance_records SET status = $1 WHERE id = $2 RETURNING id',
      [input.status, id.data],
    );
    if (!result.rowCount) throw new HttpError(404, 'Revisão não encontrada.');
    response.status(204).end();
  });

  app.post('/api/silos/:id/adjust', requireAuth, requireAdmin, async (request, response) => {
    const id = z.uuid().safeParse(request.params.id);
    const input = parseBody(siloAdjustmentSchema, request.body, response);
    if (!input) return;
    if (!id.success) throw new HttpError(400, 'Identificador de silo inválido.');
    if (input.saldo > input.capacidade) {
      throw new HttpError(422, 'O saldo não pode exceder a capacidade máxima.');
    }
    const result = await transaction(pool, async (client) => {
      const found = await client.query(
        'SELECT id, base, capacity, volume FROM silos WHERE id = $1 FOR UPDATE',
        [id.data],
      );
      const silo = found.rows[0];
      if (!silo) throw new HttpError(404, 'Silo não encontrado.');
      const before = numeric(silo.volume);
      await client.query(
        'UPDATE silos SET capacity = $1, volume = $2, updated_at = now() WHERE id = $3',
        [input.capacidade, input.saldo, silo.id],
      );
      await client.query(
        `INSERT INTO silo_movements
           (id, base, type, user_id, delta, before_volume, after_volume, observations)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          randomUUID(), silo.base,
          `Ajuste de capacidade (${numeric(silo.capacity)} → ${input.capacidade} t)`,
          request.user.id, input.saldo - before, before, input.saldo, input.motivo,
        ],
      );
      return { id: silo.id, base: silo.base };
    });
    response.json(result);
  });

  app.post('/api/users', requireAuth, requireAdmin, async (request, response) => {
    const input = parseBody(userSchema.extend({
      senha: z.string().min(8).max(256),
    }), request.body, response);
    if (!input) return;
    const id = randomUUID();
    const passwordHash = await hashPassword(input.senha);
    const login = await transaction(pool, async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext('amaggi:create-user'))");
      const generatedLogin = await uniqueUserLogin(client, input.nome);
      await client.query(
        `INSERT INTO users
           (id, name, login, password_hash, role, base, default_plate)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          id, input.nome, generatedLogin, passwordHash,
          input.perfil, input.base, input.placa || null,
        ],
      );
      return generatedLogin;
    });
    response.status(201).json({ id, login });
  });

  app.put('/api/users/:id', requireAuth, requireAdmin, async (request, response) => {
    const input = parseBody(userSchema, request.body, response);
    const id = z.uuid().safeParse(request.params.id);
    if (!input) return;
    if (!id.success) throw new HttpError(400, 'Identificador de usuário inválido.');
    if (input.senha && input.senha.length < 8) {
      throw new HttpError(422, 'A senha deve ter ao menos 8 caracteres.');
    }
    if (id.data === request.user.id && input.perfil !== 'ADMIN') {
      const anotherAdmin = await pool.query(
        `SELECT id FROM users
         WHERE role = 'ADMIN' AND active = true AND id <> $1
         LIMIT 1`,
        [id.data],
      );
      if (!anotherAdmin.rowCount) {
        throw new HttpError(409, 'É necessário manter ao menos um administrador ativo.');
      }
    }
    const passwordHash = input.senha ? await hashPassword(input.senha) : null;
    const result = await pool.query(
      `UPDATE users SET name = $1, role = $2, base = $3, default_plate = $4,
          password_hash = coalesce($5, password_hash), updated_at = now()
       WHERE id = $6`,
      [
        input.nome, input.perfil, input.base, input.placa || null,
        passwordHash, id.data,
      ],
    );
    if (!result.rowCount) throw new HttpError(404, 'Usuário não encontrado.');
    response.status(204).end();
  });

  app.patch('/api/users/:id/active', requireAuth, requireAdmin, async (request, response) => {
    const id = z.uuid().safeParse(request.params.id);
    const active = z.boolean().safeParse(request.body?.ativo);
    if (!id.success || !active.success) {
      throw new HttpError(422, 'Identificador ou status inválido.');
    }
    if (id.data === request.user.id && !active.data) {
      throw new HttpError(409, 'Você não pode desativar o próprio acesso.');
    }
    const result = await pool.query(
      `UPDATE users SET active = $1, updated_at = now() WHERE id = $2
       RETURNING id`,
      [active.data, id.data],
    );
    if (!result.rowCount) throw new HttpError(404, 'Usuário não encontrado.');
    if (!active.data) await pool.query('DELETE FROM sessions WHERE user_id = $1', [id.data]);
    response.status(204).end();
  });

  app.put('/api/users/:id/password', requireAuth, requireAdmin, async (request, response) => {
    const id = z.uuid().safeParse(request.params.id);
    const input = z.object({ senha: z.string().min(8).max(256) }).safeParse(request.body);
    if (!id.success || !input.success) {
      throw new HttpError(422, 'Informe uma nova senha com ao menos 8 caracteres.');
    }
    const result = await pool.query(
      'UPDATE users SET password_hash = $1, updated_at = now() WHERE id = $2',
      [await hashPassword(input.data.senha), id.data],
    );
    if (!result.rowCount) throw new HttpError(404, 'Usuário não encontrado.');
    await pool.query('DELETE FROM sessions WHERE user_id = $1', [id.data]);
    response.status(204).end();
  });

  app.delete('/api/users/:id', requireAuth, requireAdmin, async (request, response) => {
    const id = z.uuid().safeParse(request.params.id);
    if (!id.success) throw new HttpError(400, 'Identificador de usuário inválido.');
    if (id.data === request.user.id) {
      throw new HttpError(409, 'Você não pode excluir o próprio usuário.');
    }
    const result = await pool.query('DELETE FROM users WHERE id = $1 RETURNING id', [id.data]);
    if (!result.rowCount) throw new HttpError(404, 'Usuário não encontrado.');
    response.status(204).end();
  });

  app.post('/api/trucks', requireAuth, requireAdmin, async (request, response) => {
    const input = parseBody(truckSchema, request.body, response);
    if (!input) return;
    await pool.query(
      'INSERT INTO trucks (plate, model, year, base) VALUES ($1, $2, $3, $4)',
      [input.placa.toUpperCase(), input.modelo, input.ano, input.base],
    );
    response.status(201).json({ placa: input.placa.toUpperCase() });
  });

  app.put('/api/trucks/:plate', requireAuth, requireAdmin, async (request, response) => {
    const input = parseBody(truckSchema, request.body, response);
    if (!input) return;
    let result;
    try {
      result = await pool.query(
        `UPDATE trucks SET plate = $1, model = $2, year = $3, base = $4,
            updated_at = now()
         WHERE plate = $5`,
        [
          input.placa.toUpperCase(), input.modelo, input.ano, input.base,
          request.params.plate.toUpperCase(),
        ],
      );
    } catch (error) {
      if (error.code === '23503') {
        throw new HttpError(
          409,
          'Não é possível alterar a placa enquanto houver usuários ou lançamentos vinculados a este caminhão.',
        );
      }
      throw error;
    }
    if (!result.rowCount) throw new HttpError(404, 'Caminhão não encontrado.');
    response.status(204).end();
  });

  app.delete('/api/trucks/:plate', requireAuth, requireAdmin, async (request, response) => {
    const result = await pool.query(
      'DELETE FROM trucks WHERE plate = $1 RETURNING plate',
      [request.params.plate.toUpperCase()],
    );
    if (!result.rowCount) throw new HttpError(404, 'Caminhão não encontrado.');
    response.status(204).end();
  });

  app.use('/api', (_request, response) => {
    response.status(404).json({ error: 'Rota da API não encontrada.' });
  });

  app.use((error, _request, response, _next) => {
    if (response.headersSent) return;
    if (error instanceof HttpError) {
      response.status(error.status).json({ error: error.message });
      return;
    }
    if (error instanceof SyntaxError && 'body' in error) {
      response.status(400).json({ error: 'O corpo da requisição não é um JSON válido.' });
      return;
    }
    if (error.code === '23505') {
      response.status(409).json({ error: 'Já existe um registro com esses dados.' });
      return;
    }
    if (error.code === '23503') {
      response.status(409).json({ error: 'O registro está associado a outros dados e não pode ser removido.' });
      return;
    }
    if (error.code === '23514') {
      response.status(422).json({ error: 'Os dados violam uma regra de negócio.' });
      return;
    }
    console.error('Erro não tratado na API:', error);
    response.status(500).json({ error: 'Ocorreu um erro interno. Tente novamente.' });
  });

  return app;
}
