import 'dotenv/config';
import { beforeAll, beforeEach, afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import { createPool, migrate } from '../server/db.js';
import { createApp } from '../server/app.js';
import { createEvents } from '../server/events.js';
import type { Config } from '../server/config.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith('_test')) {
  throw new Error(
    'TEST_DATABASE_URL must point to a dedicated database whose name ends in _test. Tests delete its data.',
  );
}
const config: Config = {
  NODE_ENV: 'test',
  PORT: 3000,
  DATABASE_URL: databaseUrl,
  JWT_SECRET: 'test-only-secret-with-at-least-thirty-two-characters',
  APP_ORIGIN: 'http://localhost:5173',
  TRUST_PROXY: 0,
};
const pool = createPool(databaseUrl);
const app = createApp(pool, config);
const password = 'Valid-Test-Password-123';
let hash: string;
let userId: string;
let otherId: string;
let adminId: string;
const sample = {
  title: 'Cannot load my dashboard',
  description: 'The dashboard shows a blank page after signing in.',
  category: 'technical',
  priority: 'medium',
};
const headers = { 'X-Requested-With': 'SupportDesk', Origin: config.APP_ORIGIN };
type Agent = ReturnType<typeof request.agent>;

async function session(id: string, target = app) {
  const sessionId = randomUUID();
  await pool.query(
    "INSERT INTO sessions(id,user_id,expires_at) VALUES($1,$2,now()+interval '8 hours')",
    [sessionId, id],
  );
  const token = jwt.sign({}, config.JWT_SECRET, {
    subject: id,
    jwtid: sessionId,
    issuer: 'support-desk',
    audience: 'support-desk-web',
    expiresIn: '8h',
    algorithm: 'HS256',
  });
  const agent = request.agent(target);
  agent.set(headers).set('Cookie', `support_session=${token}`);
  return { agent, token, sessionId };
}
async function create(agent: Agent, values = {}) {
  const response = await agent
    .post('/api/tickets')
    .send({ ...sample, ...values })
    .expect(201);
  return response.body;
}

beforeAll(async () => {
  await migrate(pool);
  hash = await bcrypt.hash(password, 12);
});
beforeEach(async () => {
  await pool.query(
    'TRUNCATE activities,comments,tickets,sessions,users,rate_limits RESTART IDENTITY CASCADE',
  );
  const result = await pool.query(
    `INSERT INTO users(name,email,password_hash,role) VALUES
    ('Jamie','jamie@example.com',$1,'user'),('Taylor','taylor@example.com',$1,'user'),('Alex','alex@example.com',$1,'admin') RETURNING id`,
    [hash],
  );
  [userId, otherId, adminId] = result.rows.map((row) => row.id);
});
afterAll(async () => {
  await pool.end();
});

describe('authentication and request security', () => {
  it('registers a normal user, normalizes email, hashes password, and sets an HTTP-only cookie', async () => {
    const agent = request.agent(app);
    const result = await agent
      .post('/api/auth/register')
      .set(headers)
      .send({ name: 'New Person', email: 'NEW@example.com', password })
      .expect(201);
    expect(result.body.user).toMatchObject({
      name: 'New Person',
      email: 'new@example.com',
      role: 'user',
    });
    expect(result.body.user.password_hash).toBeUndefined();
    expect(result.headers['set-cookie'][0]).toContain('HttpOnly');
    expect(result.headers['set-cookie'][0]).toContain('SameSite=Lax');
    const stored = (
      await pool.query('SELECT password_hash FROM users WHERE id=$1', [result.body.user.id])
    ).rows[0];
    expect(stored.password_hash).not.toBe(password);
    expect(await bcrypt.compare(password, stored.password_hash)).toBe(true);
    await agent.get('/api/auth/me').expect(200);
  });
  it('prevents registering an admin or sending unknown fields', async () => {
    await request(app)
      .post('/api/auth/register')
      .set(headers)
      .send({ name: 'Intruder', email: 'intruder@example.com', password, role: 'admin' })
      .expect(422);
    expect((await pool.query('SELECT count(*)::int AS count FROM users')).rows[0].count).toBe(3);
  });
  it('rejects duplicate email case-insensitively', async () => {
    await request(app)
      .post('/api/auth/register')
      .set(headers)
      .send({ name: 'Duplicate', email: 'JAMIE@example.com', password })
      .expect(409);
  });
  it('rejects weak passwords and bcrypt byte-limit overflow', async () => {
    for (const invalid of ['short', '🙂'.repeat(25)]) {
      await request(app)
        .post('/api/auth/register')
        .set(headers)
        .send({ name: 'Person', email: 'new@example.com', password: invalid })
        .expect(422);
    }
  });
  it('logs in with valid credentials and does not disclose password hashes', async () => {
    const result = await request(app)
      .post('/api/auth/login')
      .set(headers)
      .send({ email: 'JAMIE@example.com', password })
      .expect(200);
    expect(result.body.user.id).toBe(userId);
    expect(JSON.stringify(result.body)).not.toContain('password');
  });
  it('returns the same error for a missing account and a wrong password', async () => {
    const wrong = await request(app)
      .post('/api/auth/login')
      .set(headers)
      .send({ email: 'jamie@example.com', password: 'wrong' })
      .expect(401);
    const missing = await request(app)
      .post('/api/auth/login')
      .set(headers)
      .send({ email: 'absent@example.com', password: 'wrong' })
      .expect(401);
    expect(missing.body).toEqual(wrong.body);
  });
  it('rejects anonymous, forged, and expired JWTs', async () => {
    await request(app).get('/api/tickets').expect(401);
    await request(app).get('/api/tickets').set('Cookie', 'support_session=invalid').expect(401);
    const expired = jwt.sign({}, config.JWT_SECRET, {
      subject: userId,
      jwtid: randomUUID(),
      issuer: 'support-desk',
      audience: 'support-desk-web',
      expiresIn: -1,
    });
    await request(app).get('/api/tickets').set('Cookie', `support_session=${expired}`).expect(401);
  });
  it('revokes the server session on logout even when the old JWT is replayed', async () => {
    const { agent, token } = await session(userId);
    await agent.post('/api/auth/logout').send({}).expect(204);
    await request(app).get('/api/auth/me').set('Cookie', `support_session=${token}`).expect(401);
  });
  it('uses the current database role rather than trusting a token role', async () => {
    const { agent } = await session(userId);
    await pool.query("UPDATE users SET role='admin' WHERE id=$1", [userId]);
    expect((await agent.get('/api/auth/me').expect(200)).body.user.role).toBe('admin');
  });
  it('blocks missing CSRF headers, foreign origins, and cross-site requests', async () => {
    await request(app).post('/api/auth/login').send({}).expect(403);
    await request(app)
      .post('/api/auth/login')
      .set(headers)
      .set('Origin', 'https://evil.example')
      .send({})
      .expect(403);
    await request(app)
      .post('/api/auth/login')
      .set(headers)
      .set('Sec-Fetch-Site', 'cross-site')
      .send({})
      .expect(403);
  });
  it('rejects malformed JSON, oversized bodies, and unexpected content types', async () => {
    await request(app).post('/api/auth/login').set(headers).type('json').send('{bad').expect(400);
    await request(app)
      .post('/api/auth/login')
      .set(headers)
      .send({ password: 'a'.repeat(40000) })
      .expect(413);
    await request(app)
      .post('/api/auth/login')
      .set(headers)
      .type('form')
      .send({ email: 'x' })
      .expect(415);
  });
  it('sets security headers, a request ID, no-store, and returns a real readiness check', async () => {
    const response = await request(app).get('/api/health').expect(200);
    expect(response.body.status).toBe('ok');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['content-security-policy']).toContain("script-src 'self'");
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['x-request-id']).toBeTruthy();
    expect(response.headers['x-powered-by']).toBeUndefined();
  });
  it('enforces the authentication rate limit across application instances', async () => {
    const first = createApp(pool, { ...config, NODE_ENV: 'development' });
    const second = createApp(pool, { ...config, NODE_ENV: 'development' });
    for (let index = 0; index < 20; index++) {
      await request(index % 2 ? first : second)
        .post('/api/auth/login')
        .set(headers)
        .send({})
        .expect(422);
    }
    const limited = await request(second).post('/api/auth/login').set(headers).send({}).expect(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');
    expect(limited.headers['retry-after']).toBeTruthy();
    const stored = (await pool.query("SELECT key FROM rate_limits WHERE key LIKE 'auth:%'"))
      .rows[0];
    expect(stored.key).not.toContain('127.0.0.1');
  });
});

describe('ticket ownership, validation, and queries', () => {
  it('creates a ticket and a matching activity atomically', async () => {
    const { agent } = await session(userId);
    const ticket = await create(agent);
    expect(ticket).toMatchObject({
      ...sample,
      user_id: userId,
      status: 'open',
      version: 1,
      number: 1,
    });
    const details = (await agent.get(`/api/tickets/${ticket.id}`).expect(200)).body;
    expect(details.activities).toHaveLength(1);
    expect(details.activities[0]).toMatchObject({ type: 'ticket.created', actor_name: 'Jamie' });
  });
  it('never exposes another user’s ticket in lists, counts, details, mutations, or comments', async () => {
    const { agent: owner } = await session(userId);
    const { agent: stranger } = await session(otherId);
    const ticket = await create(owner);
    expect((await stranger.get('/api/tickets').expect(200)).body).toMatchObject({
      total: 0,
      items: [],
    });
    expect((await stranger.get('/api/tickets/stats').expect(200)).body.total).toBe(0);
    await stranger.get(`/api/tickets/${ticket.id}`).expect(404);
    await stranger
      .patch(`/api/tickets/${ticket.id}`)
      .send({ title: 'Changed by stranger', version: 1 })
      .expect(404);
    await stranger.delete(`/api/tickets/${ticket.id}`).send({ version: 1 }).expect(404);
    await stranger
      .post(`/api/tickets/${ticket.id}/comments`)
      .send({ body: 'Intruding' })
      .expect(404);
  });
  it('allows admins to list and inspect tickets across users', async () => {
    const { agent: owner } = await session(userId);
    const { agent: other } = await session(otherId);
    const { agent: admin } = await session(adminId);
    const ticket = await create(owner);
    await create(other);
    expect((await admin.get('/api/tickets').expect(200)).body.total).toBe(2);
    expect((await admin.get('/api/tickets/stats').expect(200)).body.total).toBe(2);
    await admin.get(`/api/tickets/${ticket.id}`).expect(200);
  });
  it('rejects short text, invalid enums, ownership injection, and invalid UUIDs', async () => {
    const { agent } = await session(userId);
    for (const change of [
      { title: 'no' },
      { description: 'short' },
      { priority: 'critical' },
      { status: 'resolved' },
      { user_id: otherId },
      { category: 'other' },
    ]) {
      await agent
        .post('/api/tickets')
        .send({ ...sample, ...change })
        .expect(422);
    }
    await agent.get('/api/tickets/not-a-uuid').expect(422);
  });
  it('searches literal wildcard characters safely and does not interpret SQL injection', async () => {
    const { agent } = await session(userId);
    await create(agent, { title: 'Export stops at 70% completion' });
    await create(agent);
    expect((await agent.get('/api/tickets').query({ search: '%' }).expect(200)).body.total).toBe(1);
    expect(
      (await agent.get('/api/tickets').query({ search: "' OR 1=1 --" }).expect(200)).body.total,
    ).toBe(0);
    expect((await agent.get('/api/tickets').query({ search: 'SD-1' }).expect(200)).body.total).toBe(
      1,
    );
  });
  it('supports filtering, pagination, sorting, and bounded query parameters', async () => {
    const { agent } = await session(userId);
    await create(agent, { priority: 'low' });
    await create(agent, { priority: 'urgent' });
    await create(agent, { priority: 'high' });
    const result = (
      await agent.get('/api/tickets').query({ sort: 'priority', pageSize: 1, page: 2 }).expect(200)
    ).body;
    expect(result.total).toBe(3);
    expect(result.items[0].priority).toBe('high');
    expect(
      (await agent.get('/api/tickets').query({ status: 'open', priority: 'urgent' }).expect(200))
        .body.total,
    ).toBe(1);
    for (const query of [
      { page: -1 },
      { pageSize: 1000 },
      { sort: 'title; DROP TABLE users' },
      { status: 'invalid' },
    ])
      await agent.get('/api/tickets').query(query).expect(422);
  });
});

describe('ticket lifecycle and transactional events', () => {
  it('allows open-ticket edits and records the changed fields', async () => {
    const { agent } = await session(userId);
    const ticket = await create(agent);
    const updated = (
      await agent
        .patch(`/api/tickets/${ticket.id}`)
        .send({ title: 'Updated dashboard problem', priority: 'high', version: 1 })
        .expect(200)
    ).body;
    expect(updated.version).toBe(2);
    const detail = (await agent.get(`/api/tickets/${ticket.id}`)).body;
    expect(detail.activities[1]).toMatchObject({
      type: 'ticket.updated',
      metadata: { fields: 'title, priority' },
    });
  });
  it('prevents users from changing status even on their own tickets', async () => {
    const { agent } = await session(userId);
    const ticket = await create(agent);
    await agent
      .patch(`/api/tickets/${ticket.id}`)
      .send({ status: 'resolved', version: 1 })
      .expect(403);
  });
  it('prevents lost updates when two writers use the same version', async () => {
    const { agent } = await session(userId);
    const ticket = await create(agent);
    const responses = await Promise.all([
      agent.patch(`/api/tickets/${ticket.id}`).send({ title: 'First concurrent edit', version: 1 }),
      agent
        .patch(`/api/tickets/${ticket.id}`)
        .send({ title: 'Second concurrent edit', version: 1 }),
    ]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
    const detail = (await agent.get(`/api/tickets/${ticket.id}`)).body;
    expect(detail.version).toBe(2);
    expect(
      detail.activities.filter((a: { type: string }) => a.type === 'ticket.updated'),
    ).toHaveLength(1);
  });
  it('emits status and resolution events, locks user edits, and requires reopening before progress', async () => {
    const { agent: owner } = await session(userId);
    const { agent: admin } = await session(adminId);
    const ticket = await create(owner);
    await admin
      .patch(`/api/tickets/${ticket.id}`)
      .send({ status: 'resolved', version: 1 })
      .expect(200);
    await owner
      .patch(`/api/tickets/${ticket.id}`)
      .send({ title: 'Change after resolution', version: 2 })
      .expect(409);
    await owner.delete(`/api/tickets/${ticket.id}`).send({ version: 2 }).expect(409);
    await admin
      .patch(`/api/tickets/${ticket.id}`)
      .send({ status: 'in_progress', version: 2 })
      .expect(409);
    const detail = (await owner.get(`/api/tickets/${ticket.id}`)).body;
    expect(detail.activities.map((a: { type: string }) => a.type)).toContain('ticket.resolved');
    expect(
      detail.activities.find((a: { type: string }) => a.type === 'status.changed').metadata,
    ).toEqual({ from: 'open', to: 'resolved' });
    await admin.patch(`/api/tickets/${ticket.id}`).send({ status: 'open', version: 2 }).expect(200);
    await owner
      .patch(`/api/tickets/${ticket.id}`)
      .send({ title: 'Now editable again', version: 3 })
      .expect(200);
  });
  it('associates comments with actors, allows admin replies, and prevents replies to closed tickets', async () => {
    const { agent: owner } = await session(userId);
    const { agent: admin } = await session(adminId);
    const ticket = await create(owner);
    await owner
      .post(`/api/tickets/${ticket.id}/comments`)
      .send({ body: 'More details here.' })
      .expect(201);
    await admin
      .post(`/api/tickets/${ticket.id}/comments`)
      .send({ body: 'We are investigating.' })
      .expect(201);
    const detail = (await owner.get(`/api/tickets/${ticket.id}`)).body;
    expect(detail.comments.map((c: { author_role: string }) => c.author_role)).toEqual([
      'user',
      'admin',
    ]);
    expect(
      detail.activities.filter((a: { type: string }) => a.type === 'comment.added'),
    ).toHaveLength(2);
    await admin
      .patch(`/api/tickets/${ticket.id}`)
      .send({ status: 'closed', version: 1 })
      .expect(200);
    await owner.post(`/api/tickets/${ticket.id}/comments`).send({ body: 'Too late' }).expect(409);
    await admin
      .post(`/api/tickets/${ticket.id}/comments`)
      .send({ body: 'Also too late' })
      .expect(409);
  });
  it('rejects empty comments and overlong comments', async () => {
    const { agent } = await session(userId);
    const ticket = await create(agent);
    for (const body of ['   ', 'x'.repeat(2001)])
      await agent.post(`/api/tickets/${ticket.id}/comments`).send({ body }).expect(422);
  });
  it('soft-deletes a ticket, hides its comments, and retains its audit history', async () => {
    const { agent } = await session(userId);
    const ticket = await create(agent);
    await agent.delete(`/api/tickets/${ticket.id}`).send({ version: 1 }).expect(204);
    await agent.get(`/api/tickets/${ticket.id}`).expect(404);
    await agent
      .post(`/api/tickets/${ticket.id}/comments`)
      .send({ body: 'Hidden ticket' })
      .expect(404);
    expect((await agent.get('/api/tickets')).body.total).toBe(0);
    expect(
      (await pool.query('SELECT deleted_at FROM tickets WHERE id=$1', [ticket.id])).rows[0]
        .deleted_at,
    ).toBeTruthy();
    expect(
      (
        await pool.query("SELECT id FROM activities WHERE ticket_id=$1 AND type='ticket.deleted'", [
          ticket.id,
        ])
      ).rowCount,
    ).toBe(1);
  });
  it('rolls back the ticket if an event handler fails', async () => {
    const events = createEvents();
    events.subscribe(async () => {
      throw new Error('Simulated activity storage failure');
    });
    const { agent } = await session(userId, createApp(pool, config, events));
    const response = await agent.post('/api/tickets').send(sample).expect(500);
    expect(response.body.error.message).not.toContain('Simulated');
    expect((await pool.query('SELECT count(*)::int AS count FROM tickets')).rows[0].count).toBe(0);
    expect((await pool.query('SELECT count(*)::int AS count FROM activities')).rows[0].count).toBe(
      0,
    );
  });
  it('rolls back a status change and its first event when a later event handler fails', async () => {
    const { agent: owner } = await session(userId);
    const ticket = await create(owner);
    const events = createEvents();
    events.subscribe(async (_client, event) => {
      if (event.type === 'ticket.resolved') throw new Error('Resolution action failed');
    });
    const { agent: admin } = await session(adminId, createApp(pool, config, events));
    await admin
      .patch(`/api/tickets/${ticket.id}`)
      .send({ status: 'resolved', version: 1 })
      .expect(500);
    const detail = (await owner.get(`/api/tickets/${ticket.id}`)).body;
    expect(detail.status).toBe('open');
    expect(detail.version).toBe(1);
    expect(detail.activities).toHaveLength(1);
  });
});
