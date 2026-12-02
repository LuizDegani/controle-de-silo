import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { pool } from '../src/db.js';

const directory = fileURLToPath(new URL('../db/migrations/', import.meta.url));
const client = await pool.connect();

try {
  await client.query('BEGIN');
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await client.query('COMMIT');

  const migrations = (await readdir(directory))
    .filter((name) => name.endsWith('.sql'))
    .sort();

  for (const name of migrations) {
    const alreadyApplied = await pool.query(
      'SELECT 1 FROM schema_migrations WHERE name = $1',
      [name],
    );
    if (alreadyApplied.rowCount) continue;

    const sql = await readFile(path.join(directory, name), 'utf8');
    const migrationClient = await pool.connect();
    try {
      await migrationClient.query('BEGIN');
      await migrationClient.query(sql);
      await migrationClient.query(
        'INSERT INTO schema_migrations (name) VALUES ($1)',
        [name],
      );
      await migrationClient.query('COMMIT');
      console.log(`Migração aplicada: ${name}`);
    } catch (error) {
      await migrationClient.query('ROLLBACK');
      throw error;
    } finally {
      migrationClient.release();
    }
  }
} catch (error) {
  console.error('Falha ao executar migrações:', error);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
