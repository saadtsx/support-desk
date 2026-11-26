import { readConfig } from './config.js';
import { createPool, migrate } from './db.js';
import { createApp } from './app.js';
import pino from 'pino';

const logger = pino();
const config = readConfig();
const pool = createPool(config.DATABASE_URL);
pool.on('error', (error) =>
  logger.error({ err: error }, 'Unexpected idle database connection error'),
);
await migrate(pool);
const server = createApp(pool, config).listen(config.PORT, '0.0.0.0', () => {
  logger.info({ port: config.PORT }, 'Support Desk is ready');
});
let stopping = false;
function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, 'Stopping server');
  const timeout = setTimeout(() => process.exit(1), 10000).unref();
  server.close(async () => {
    await pool.end();
    clearTimeout(timeout);
    process.exit(0);
  });
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
