import { attachDatabasePool } from '@vercel/functions';
import { createApp } from '../server/app.js';
import { readConfig } from '../server/config.js';
import { createPool } from '../server/db.js';

const config = readConfig();
const pool = createPool(config.DATABASE_URL);
attachDatabasePool(pool);
pool.on('error', (error) => console.error('Idle database connection failed:', error.message));

// Vercel owns the HTTP listener; the CDN serves dist/client independently.
export default createApp(pool, config, undefined, false);
