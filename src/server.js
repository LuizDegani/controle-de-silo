import { createApp } from './app.js';
import { pool } from './db.js';

const port = Number(process.env.PORT || 3000);
const app = createApp({ pool });

await pool.query('SELECT 1');
const server = app.listen(port, '0.0.0.0', () => {
  console.log(`Amaggi Operações disponível na porta ${port}.`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(async () => {
      await pool.end();
      process.exit(0);
    });
  });
}

process.on('unhandledRejection', (error) => {
  console.error('Promise rejeitada sem tratamento:', error);
  server.close(async () => {
    await pool.end();
    process.exit(1);
  });
});
