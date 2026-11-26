import express from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { pinoHttp } from 'pino-http';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { Pool } from 'pg';
import type { Config } from './config.js';
import { authenticate, authRouter } from './auth.js';
import { ticketRouter } from './tickets.js';
import { AppError, errorHandler } from './errors.js';
import type { EventDispatcher } from './events.js';
import { PostgresRateLimitStore } from './rate-limit-store.js';

export function createApp(
  pool: Pool,
  config: Config,
  events?: EventDispatcher,
  serveClient = true,
) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.TRUST_PROXY);
  app.use(
    pinoHttp({
      level: config.NODE_ENV === 'test' ? 'silent' : 'info',
      genReqId: () => randomUUID(),
      redact: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'],
    }),
  );
  app.use((req, res, next) => {
    res.setHeader('X-Request-Id', String(req.id));
    next();
  });
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          'script-src': ["'self'"],
          'img-src': ["'self'", 'data:'],
          'style-src': ["'self'"],
          'connect-src': ["'self'"],
          'upgrade-insecure-requests': config.NODE_ENV === 'production' ? [] : null,
        },
      },
    }),
  );
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.get('/api/health', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ status: 'ok' });
    } catch {
      res.status(503).json({ status: 'unavailable' });
    }
  });
  app.use(
    '/api',
    rateLimit({
      windowMs: 60 * 1000,
      limit: config.NODE_ENV === 'test' ? 10000 : 180,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      store: new PostgresRateLimitStore(pool, 'api', config.JWT_SECRET),
      message: {
        error: { code: 'RATE_LIMITED', message: 'Too many requests. Please wait a minute.' },
      },
    }),
  );
  app.use(express.json({ limit: '32kb' }));
  app.use(cookieParser());
  app.use('/api', (req, _res, next) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      // Browsers cannot forge Origin or this custom header. Cross-site forms are
      // rejected, and no cross-origin CORS permission is granted.
      if (req.headers['x-requested-with'] !== 'SupportDesk')
        throw new AppError(403, 'CSRF_REJECTED', 'Missing request verification header.');
      if (req.headers.origin && req.headers.origin !== new URL(config.APP_ORIGIN).origin)
        throw new AppError(403, 'CSRF_REJECTED', 'This request origin is not allowed.');
      if (req.headers['sec-fetch-site'] === 'cross-site')
        throw new AppError(403, 'CSRF_REJECTED', 'Cross-site requests are not allowed.');
      if (!req.is('application/json'))
        throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Use application/json for API requests.');
    }
    next();
  });
  app.use('/api/auth', authRouter(pool, config));
  app.use('/api/tickets', authenticate(pool, config), ticketRouter(pool, events));
  app.use('/api', (_req, _res) => {
    throw new AppError(404, 'NOT_FOUND', 'This API endpoint does not exist.');
  });
  if (config.NODE_ENV === 'production' && serveClient) {
    app.use(express.static(path.resolve('dist/client'), { maxAge: '1h', index: false }));
    app.get('/{*path}', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.resolve('dist/client/index.html'));
    });
  }
  app.use(errorHandler);
  return app;
}
