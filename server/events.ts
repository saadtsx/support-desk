import type { PoolClient } from 'pg';

type EventType =
  | 'ticket.created'
  | 'ticket.updated'
  | 'ticket.deleted'
  | 'status.changed'
  | 'comment.added'
  | 'ticket.resolved';
export type DomainEvent = {
  type: EventType;
  ticketId: string;
  actorId: string;
  metadata?: Record<string, unknown>;
};
type Handler = (client: PoolClient, event: DomainEvent) => Promise<void>;

// Awaited handlers share the mutation's transaction. A failed activity write rolls
// back the ticket change too; there is no fire-and-forget audit gap.
export class EventDispatcher {
  private handlers: Handler[] = [];
  subscribe(handler: Handler) {
    this.handlers.push(handler);
  }
  async dispatch(client: PoolClient, event: DomainEvent) {
    for (const handler of this.handlers) await handler(client, event);
  }
}
export function createEvents() {
  const events = new EventDispatcher();
  events.subscribe(async (client, event) => {
    await client.query(
      'INSERT INTO activities(ticket_id, actor_id, type, metadata) VALUES($1,$2,$3,$4)',
      [event.ticketId, event.actorId, event.type, JSON.stringify(event.metadata ?? {})],
    );
  });
  return events;
}
