import { Router, type RequestHandler, type Response } from 'express';
import type { Pool } from 'pg';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import { rateLimit } from 'express-rate-limit';
import type { Config } from './config.js';
import type { User } from '../shared/domain.js';
import { AppError } from './errors.js';
import { loginSchema, registerSchema } from './validation.js';
import { transaction } from './db.js';
import { PostgresRateLimitStore } from './rate-limit-store.js';

declare global {
  namespace Express {
    interface Request {
      user?: User;
      sessionId?: string;
    }
  }
}
const COOKIE = 'support_session';
const TTL = 8 * 60 * 60;
// Same bcrypt work on unknown accounts reduces account enumeration by timing.
const DUMMY_HASH = bcrypt.hashSync('unused-password-for-timing', 12);
function cookieOptions(config: Config) {
  return {
    httpOnly: true,
    secure: config.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: '/',
  };
}
function setSession(res: Response, user: User, sessionId: string, config: Config) {
  const token = jwt.sign({}, config.JWT_SECRET, {
    algorithm: 'HS256',
    subject: user.id,
    jwtid: sessionId,
    expiresIn: TTL,
    issuer: 'support-desk',
    audience: 'support-desk-web',
  });
  res.cookie(COOKIE, token, { ...cookieOptions(config), maxAge: TTL * 1000 });
}
export function authenticate(pool: Pool, config: Config): RequestHandler {
  return async (req, _res, next) => {
    const token = req.cookies[COOKIE];
    if (!token) throw new AppError(401, 'UNAUTHENTICATED', 'Please sign in to continue.');
    let payload: jwt.JwtPayload;
    try {
      const decoded = jwt.verify(token, config.JWT_SECRET, {
        algorithms: ['HS256'],
        issuer: 'support-desk',
        audience: 'support-desk-web',
      });
      if (typeof decoded === 'string' || !decoded.sub || !decoded.jti)
        throw new Error('Invalid claims');
      payload = decoded;
    } catch {
      throw new AppError(401, 'UNAUTHENTICATED', 'Your session has expired. Please sign in again.');
    }
    const result = await pool.query<User>(
      `SELECT u.id,u.name,u.email,u.role FROM sessions s JOIN users u ON u.id=s.user_id
      WHERE s.id=$1 AND u.id=$2 AND s.expires_at > now()`,
      [payload.jti, payload.sub],
    );
    if (!result.rows[0])
      throw new AppError(401, 'UNAUTHENTICATED', 'Your session has expired. Please sign in again.');
    req.user = result.rows[0];
    req.sessionId = payload.jti;
    next();
  };
}
export function authRouter(pool: Pool, config: Config) {
  const router = Router();
  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: config.NODE_ENV === 'test' ? 1000 : 20,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    store: new PostgresRateLimitStore(pool, 'auth', config.JWT_SECRET),
    message: {
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many sign-in attempts. Try again in 15 minutes.',
      },
    },
  });
  router.post('/register', limiter, async (req, res) => {
    const input = registerSchema.parse(req.body);
    const hash = await bcrypt.hash(input.password, 12);
    const sessionId = randomUUID();
    let user: User;
    try {
      user = await transaction(pool, async (client) => {
        const result = await client.query<User>(
          'INSERT INTO users(name,email,password_hash) VALUES($1,$2,$3) RETURNING id,name,email,role',
          [input.name, input.email, hash],
        );
        await client.query(
          "INSERT INTO sessions(id,user_id,expires_at) VALUES($1,$2,now()+interval '8 hours')",
          [sessionId, result.rows[0].id],
        );
        return result.rows[0];
      });
    } catch (error) {
      if ((error as { code: string }).code === '23505')
        throw new AppError(
          409,
          'EMAIL_EXISTS',
          'An account already uses this email. Please sign in.',
        );
      throw error;
    }
    setSession(res, user, sessionId, config);
    res.status(201).json({ user });
  });
  router.post('/login', limiter, async (req, res) => {
    const input = loginSchema.parse(req.body);
    const result = await pool.query<User & { password_hash: string }>(
      'SELECT id,name,email,role,password_hash FROM users WHERE email=$1',
      [input.email],
    );
    const row = result.rows[0];
    const valid = await bcrypt.compare(input.password, row?.password_hash ?? DUMMY_HASH);
    if (!row || !valid)
      throw new AppError(401, 'INVALID_CREDENTIALS', 'The email or password is incorrect.');
    const { password_hash: _hash, ...user } = row;
    const sessionId = randomUUID();
    await transaction(pool, async (client) => {
      await client.query('DELETE FROM sessions WHERE expires_at <= now()');
      await client.query("DELETE FROM rate_limits WHERE reset_at < now()-interval '1 day'");
      await client.query(
        "INSERT INTO sessions(id,user_id,expires_at) VALUES($1,$2,now()+interval '8 hours')",
        [sessionId, user.id],
      );
    });
    setSession(res, user, sessionId, config);
    res.json({ user });
  });
  router.get('/me', authenticate(pool, config), (req, res) => {
    res.json({ user: req.user });
  });
  router.post('/logout', authenticate(pool, config), async (req, res) => {
    await pool.query('DELETE FROM sessions WHERE id=$1', [req.sessionId]);
    res.clearCookie(COOKIE, cookieOptions(config));
    res.status(204).end();
  });
  return router;
}
