import { createPool, migrate } from '../../server/db.js';

export default async function setup() {
  const connectionString = process.env.TEST_DATABASE_URL;
  if (!connectionString || !new URL(connectionString).pathname.endsWith('_test'))
    throw new Error('Browser test database must end in _test.');
  const pool = createPool(connectionString);
  try {
    await migrate(pool);
    await pool.query(
      'TRUNCATE activities,comments,tickets,sessions,users,rate_limits RESTART IDENTITY CASCADE',
    );
  } finally {
    await pool.end();
  }
}
