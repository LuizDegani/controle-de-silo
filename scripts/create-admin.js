import { randomUUID } from 'node:crypto';
import { pool } from '../src/db.js';
import { hashPassword } from '../src/security.js';

const name = process.env.ADMIN_NAME?.trim();
const login = process.env.ADMIN_LOGIN?.trim().toLowerCase();
const password = process.env.ADMIN_PASSWORD;

if (!name || !login || !password || password.length < 12) {
  console.error(
    'Defina ADMIN_NAME, ADMIN_LOGIN e ADMIN_PASSWORD (mínimo 12 caracteres) no ambiente.',
  );
  process.exitCode = 1;
} else {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('amaggi:create-admin'))");
    const existing = await client.query(
      "SELECT 1 FROM users WHERE role = 'ADMIN' LIMIT 1 FOR UPDATE",
    );
    if (existing.rowCount) {
      throw new Error('Já existe um administrador; use o menu de usuários para criar outro.');
    }

    const passwordHash = await hashPassword(password);
    await client.query(
      `INSERT INTO users (id, name, login, password_hash, role, base)
       VALUES ($1, $2, $3, $4, 'ADMIN', 'Rio Verde')`,
      [randomUUID(), name, login, passwordHash],
    );
    await client.query('COMMIT');
    console.log(`Administrador "${login}" criado.`);
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Não foi possível criar o administrador:', error.message);
    process.exitCode = 1;
  } finally {
    client.release();
  }
}

await pool.end();
