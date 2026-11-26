import { Router } from 'express';
import type { Pool, PoolClient } from 'pg';
import type { User, Ticket } from '../shared/domain.js';
import { transaction } from './db.js';
import { AppError } from './errors.js';
import { createEvents, type EventDispatcher } from './events.js';
import {
  commentSchema,
  deleteSchema,
  idSchema,
  querySchema,
  ticketSchema,
  updateSchema,
} from './validation.js';

const selection = 't.*, u.name AS owner_name, u.email AS owner_email';
const join = 'tickets t JOIN users u ON u.id=t.user_id';
const transitions: Record<string, readonly string[]> = {
  open: ['in_progress', 'resolved', 'closed'],
  in_progress: ['open', 'resolved', 'closed'],
  resolved: ['open', 'closed'],
  closed: ['open'],
};
async function accessibleTicket(
  db: Pool | PoolClient,
  id: string,
  user: User,
  lock = false,
): Promise<Ticket> {
  const result = await db.query<Ticket>(
    `SELECT ${selection} FROM ${join}
    WHERE t.id=$1 AND t.deleted_at IS NULL AND ($2::boolean OR t.user_id=$3) ${lock ? 'FOR UPDATE OF t' : ''}`,
    [id, user.role === 'admin', user.id],
  );
  if (!result.rows[0]) throw new AppError(404, 'NOT_FOUND', 'This ticket could not be found.');
  return result.rows[0];
}
export function ticketRouter(pool: Pool, events: EventDispatcher = createEvents()) {
  const router = Router();
  router.get('/stats', async (req, res) => {
    const result = await pool.query(
      `SELECT count(*)::int AS total,
      count(*) FILTER (WHERE status='open')::int AS open,
      count(*) FILTER (WHERE status='in_progress')::int AS in_progress,
      count(*) FILTER (WHERE status='resolved')::int AS resolved,
      count(*) FILTER (WHERE status='closed')::int AS closed
      FROM tickets WHERE deleted_at IS NULL AND ($1::boolean OR user_id=$2)`,
      [req.user!.role === 'admin', req.user!.id],
    );
    res.json(result.rows[0]);
  });
  router.get('/', async (req, res) => {
    const query = querySchema.parse(req.query);
    const search = query.search.replace(/[\\%_]/g, '\\$&');
    const args: unknown[] = [
      req.user!.role === 'admin',
      req.user!.id,
      query.status ?? null,
      query.priority ?? null,
      `%${search}%`,
    ];
    const where = `t.deleted_at IS NULL AND ($1::boolean OR t.user_id=$2)
      AND ($3::text IS NULL OR t.status=$3) AND ($4::text IS NULL OR t.priority=$4)
      AND (t.title ILIKE $5 OR t.description ILIKE $5 OR ('SD-' || t.number::text) ILIKE $5)`;
    const order =
      query.sort === 'oldest'
        ? 't.created_at ASC, t.number ASC'
        : query.sort === 'priority'
          ? "CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, t.created_at DESC, t.number DESC"
          : 't.created_at DESC, t.number DESC';
    // The same snapshot keeps total and page consistent during concurrent inserts.
    const result = await transaction(pool, async (client) => {
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      const count = await client.query(
        `SELECT count(*)::int AS total FROM tickets t WHERE ${where}`,
        args,
      );
      const list = await client.query(
        `SELECT ${selection} FROM ${join} WHERE ${where} ORDER BY ${order} LIMIT $6 OFFSET $7`,
        [...args, query.pageSize, (query.page - 1) * query.pageSize],
      );
      return {
        items: list.rows,
        total: count.rows[0].total,
        page: query.page,
        pageSize: query.pageSize,
      };
    });
    res.json(result);
  });
  router.post('/', async (req, res) => {
    const input = ticketSchema.parse(req.body);
    const ticket = await transaction(pool, async (client) => {
      const result = await client.query<Ticket>(
        `INSERT INTO tickets(user_id,title,description,category,priority)
        VALUES($1,$2,$3,$4,$5) RETURNING *`,
        [req.user!.id, input.title, input.description, input.category, input.priority],
      );
      await events.dispatch(client, {
        type: 'ticket.created',
        ticketId: result.rows[0].id,
        actorId: req.user!.id,
      });
      return accessibleTicket(client, result.rows[0].id, req.user!);
    });
    res.status(201).location(`/api/tickets/${ticket.id}`).json(ticket);
  });
  router.get('/:id', async (req, res) => {
    const id = idSchema.parse(req.params.id);
    const detail = await transaction(pool, async (client) => {
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      const ticket = await accessibleTicket(client, id, req.user!);
      const comments = await client.query(
        `SELECT c.id,c.body,c.created_at,u.name AS author_name,u.role AS author_role
        FROM comments c JOIN users u ON u.id=c.user_id WHERE c.ticket_id=$1 ORDER BY c.created_at,c.id`,
        [id],
      );
      const activities = await client.query(
        `SELECT a.id,a.type,a.metadata,a.created_at,u.name AS actor_name
        FROM activities a JOIN users u ON u.id=a.actor_id WHERE a.ticket_id=$1 ORDER BY a.created_at,a.sequence`,
        [id],
      );
      return { ...ticket, comments: comments.rows, activities: activities.rows };
    });
    res.json(detail);
  });
  router.patch('/:id', async (req, res) => {
    const id = idSchema.parse(req.params.id);
    const input = updateSchema.parse(req.body);
    const updated = await transaction(pool, async (client) => {
      const current = await accessibleTicket(client, id, req.user!, true);
      if (req.user!.role !== 'admin') {
        if (input.status !== undefined)
          throw new AppError(403, 'FORBIDDEN', 'Only an administrator can change ticket status.');
        if (current.status !== 'open')
          throw new AppError(
            409,
            'TICKET_LOCKED',
            'Only open tickets can be edited. Add a comment to share more information.',
          );
      }
      if (current.version !== input.version)
        throw new AppError(
          409,
          'STALE_VERSION',
          'This ticket changed while you were viewing it. Refresh and try again.',
        );
      if (
        input.status &&
        input.status !== current.status &&
        !transitions[current.status].includes(input.status)
      ) {
        throw new AppError(
          409,
          'INVALID_TRANSITION',
          'Reopen this ticket before moving it into progress.',
        );
      }
      const fields = ['title', 'description', 'category', 'priority', 'status'] as const;
      const changed = fields.filter(
        (key) => input[key] !== undefined && input[key] !== current[key],
      );
      if (changed.length === 0) return current;
      const values: unknown[] = changed.map((key) => input[key]);
      const setters = changed.map((key, i) => `${key}=$${i + 1}`).join(',');
      await client.query(
        `UPDATE tickets SET ${setters},version=version+1,updated_at=now() WHERE id=$${values.length + 1}`,
        [...values, id],
      );
      const details = changed.filter((key) => key !== 'status');
      if (details.length)
        await events.dispatch(client, {
          type: 'ticket.updated',
          ticketId: id,
          actorId: req.user!.id,
          metadata: { fields: details.join(', ') },
        });
      if (changed.includes('status')) {
        await events.dispatch(client, {
          type: 'status.changed',
          ticketId: id,
          actorId: req.user!.id,
          metadata: { from: current.status, to: input.status },
        });
        if (input.status === 'resolved')
          await events.dispatch(client, {
            type: 'ticket.resolved',
            ticketId: id,
            actorId: req.user!.id,
          });
      }
      return accessibleTicket(client, id, req.user!);
    });
    res.json(updated);
  });
  router.delete('/:id', async (req, res) => {
    const id = idSchema.parse(req.params.id);
    const { version } = deleteSchema.parse(req.body);
    await transaction(pool, async (client) => {
      const ticket = await accessibleTicket(client, id, req.user!, true);
      if (req.user!.role !== 'admin' && ticket.status !== 'open')
        throw new AppError(409, 'TICKET_LOCKED', 'Only open tickets can be deleted.');
      if (version !== ticket.version)
        throw new AppError(409, 'STALE_VERSION', 'This ticket changed. Refresh and try again.');
      await client.query(
        'UPDATE tickets SET deleted_at=now(),updated_at=now(),version=version+1 WHERE id=$1',
        [id],
      );
      await events.dispatch(client, {
        type: 'ticket.deleted',
        ticketId: id,
        actorId: req.user!.id,
      });
    });
    res.status(204).end();
  });
  router.post('/:id/comments', async (req, res) => {
    const id = idSchema.parse(req.params.id);
    const { body } = commentSchema.parse(req.body);
    const comment = await transaction(pool, async (client) => {
      const ticket = await accessibleTicket(client, id, req.user!, true);
      if (ticket.status === 'closed')
        throw new AppError(
          409,
          'TICKET_CLOSED',
          'This ticket is closed. An administrator can reopen it.',
        );
      const result = await client.query(
        'INSERT INTO comments(ticket_id,user_id,body) VALUES($1,$2,$3) RETURNING id,body,created_at',
        [id, req.user!.id, body],
      );
      await client.query('UPDATE tickets SET updated_at=now() WHERE id=$1', [id]);
      await events.dispatch(client, {
        type: 'comment.added',
        ticketId: id,
        actorId: req.user!.id,
        metadata: { commentId: result.rows[0].id },
      });
      return { ...result.rows[0], author_name: req.user!.name, author_role: req.user!.role };
    });
    res.status(201).json(comment);
  });
  return router;
}
