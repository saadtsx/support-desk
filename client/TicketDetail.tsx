import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { MessageSquare, History, Pencil, Trash2, UserRound, CalendarDays, Tag } from 'lucide-react';
import {
  priorities,
  labels,
  type Activity,
  type Ticket,
  type TicketDetail as Detail,
  type User,
} from '../shared/domain';
import { api, errorMessage } from './api';
import { Badge, ErrorNotice, Loading, Modal, formatDate, formatTime, initials } from './components';

const allowedStatuses: Record<string, string[]> = {
  open: ['open', 'in_progress', 'resolved', 'closed'],
  in_progress: ['in_progress', 'open', 'resolved', 'closed'],
  resolved: ['resolved', 'open', 'closed'],
  closed: ['closed', 'open'],
};
function describeActivity(activity: Activity) {
  const { type, metadata } = activity;
  if (type === 'status.changed')
    return `changed status from ${labels[metadata.from]} to ${labels[metadata.to]}`;
  if (type === 'ticket.updated') return `updated ${metadata.fields}`;
  return (
    (
      {
        'ticket.created': 'created this ticket',
        'comment.added': 'added a comment',
        'ticket.resolved': 'resolved this ticket',
        'ticket.deleted': 'deleted this ticket',
      } as Record<string, string>
    )[type] ?? type
  );
}
export function TicketDetail({
  id,
  user,
  close,
  changed,
  edit,
}: {
  id: string;
  user: User;
  close: () => void;
  changed: (message: string) => void;
  edit: (ticket: Ticket) => void;
}) {
  const [ticket, setTicket] = useState<Detail | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<'conversation' | 'activity'>('conversation');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const load = useCallback(async () => {
    try {
      const result = await api<Detail>(`/tickets/${id}`);
      setTicket(result);
      setError('');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [id]);
  useEffect(() => {
    void load();
  }, [load]);
  async function update(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ticket) return;
    setBusy(true);
    setError('');
    try {
      await api(`/tickets/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          ...Object.fromEntries(new FormData(event.currentTarget)),
          version: ticket.version,
        }),
      });
      await load();
      changed('Ticket updated.');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  async function comment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setError('');
    try {
      await api(`/tickets/${id}/comments`, {
        method: 'POST',
        body: JSON.stringify({ body: new FormData(form).get('body') }),
      });
      form.reset();
      await load();
      changed('Reply added.');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    setBusy(true);
    setError('');
    try {
      await api(`/tickets/${id}`, {
        method: 'DELETE',
        body: JSON.stringify({ version: ticket!.version }),
      });
      changed('Ticket deleted.');
      close();
    } catch (e) {
      setError(errorMessage(e));
      setConfirmDelete(false);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={ticket ? `SD-${ticket.number}` : 'Ticket details'} close={close} wide>
      {loading ? (
        <Loading text="Loading ticket…" />
      ) : (
        <div className="detail-body">
          <ErrorNotice message={error} />
          {!ticket ? (
            <button className="button secondary" onClick={() => void load()}>
              Try again
            </button>
          ) : (
            <>
              <div className="detail-title">
                <div>
                  <Badge value={ticket.status} />
                  <h2>{ticket.title}</h2>
                </div>
                {(user.role === 'admin' || ticket.status === 'open') && (
                  <div className="detail-actions">
                    <button
                      className="icon-button"
                      aria-label="Edit ticket"
                      onClick={() => edit(ticket)}
                    >
                      <Pencil size={18} />
                    </button>
                    <button
                      className="icon-button danger-text"
                      aria-label="Delete ticket"
                      onClick={() => setConfirmDelete(true)}
                    >
                      <Trash2 size={18} />
                    </button>
                  </div>
                )}
              </div>
              {confirmDelete && (
                <div className="delete-confirm" role="alert">
                  <strong>Delete this ticket?</strong>
                  <p>
                    It will disappear from the workspace. Its activity history is retained for audit
                    purposes.
                  </p>
                  <div>
                    <button
                      className="button secondary"
                      onClick={() => setConfirmDelete(false)}
                      disabled={busy}
                    >
                      Keep ticket
                    </button>
                    <button className="button danger" onClick={() => void remove()} disabled={busy}>
                      {busy ? 'Deleting…' : 'Confirm deletion'}
                    </button>
                  </div>
                </div>
              )}
              <div className="detail-meta">
                <span>
                  <UserRound size={16} />
                  {ticket.owner_name}
                </span>
                <span>
                  <Tag size={16} />
                  {labels[ticket.category]}
                </span>
                <span>
                  <CalendarDays size={16} />
                  {formatDate(ticket.created_at)}
                </span>
                <Badge value={ticket.priority} />
              </div>
              <p className="ticket-description">{ticket.description}</p>
              {user.role === 'admin' && (
                <form
                  className="admin-controls"
                  key={`${ticket.id}-${ticket.version}`}
                  onSubmit={update}
                >
                  <label>
                    Status
                    <select name="status" defaultValue={ticket.status}>
                      {allowedStatuses[ticket.status].map((s) => (
                        <option key={s} value={s}>
                          {labels[s]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Priority
                    <select name="priority" defaultValue={ticket.priority}>
                      {priorities.map((s) => (
                        <option key={s} value={s}>
                          {labels[s]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button className="button primary" disabled={busy}>
                    {busy ? 'Saving…' : 'Update ticket'}
                  </button>
                </form>
              )}
              <div
                className="detail-tabs"
                role="tablist"
                aria-label="Ticket information"
                onKeyDown={(event) => {
                  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                  event.preventDefault();
                  const next =
                    event.key === 'Home'
                      ? 'conversation'
                      : event.key === 'End'
                        ? 'activity'
                        : tab === 'conversation'
                          ? 'activity'
                          : 'conversation';
                  setTab(next);
                  document.getElementById(`${next}-tab`)?.focus();
                }}
              >
                <button
                  role="tab"
                  aria-selected={tab === 'conversation'}
                  tabIndex={tab === 'conversation' ? 0 : -1}
                  aria-controls="conversation-panel"
                  id="conversation-tab"
                  className={tab === 'conversation' ? 'active' : ''}
                  onClick={() => setTab('conversation')}
                >
                  <MessageSquare size={17} />
                  Conversation <span>{ticket.comments.length}</span>
                </button>
                <button
                  role="tab"
                  aria-selected={tab === 'activity'}
                  tabIndex={tab === 'activity' ? 0 : -1}
                  aria-controls="activity-panel"
                  id="activity-tab"
                  className={tab === 'activity' ? 'active' : ''}
                  onClick={() => setTab('activity')}
                >
                  <History size={17} />
                  Activity
                </button>
              </div>
              {tab === 'conversation' ? (
                <section id="conversation-panel" role="tabpanel" aria-labelledby="conversation-tab">
                  <div className="comments">
                    {ticket.comments.length === 0 ? (
                      <div className="conversation-empty">
                        <MessageSquare size={25} />
                        <p>No replies yet. This is where the conversation happens.</p>
                      </div>
                    ) : (
                      ticket.comments.map((c) => (
                        <article className="comment" key={c.id}>
                          <span
                            className={`avatar ${c.author_role === 'admin' ? 'admin-avatar' : ''}`}
                          >
                            {initials(c.author_name)}
                          </span>
                          <div>
                            <header>
                              <strong>{c.author_name}</strong>
                              {c.author_role === 'admin' && (
                                <span className="team-label">Support team</span>
                              )}
                              <time dateTime={c.created_at}>{formatTime(c.created_at)}</time>
                            </header>
                            <p>{c.body}</p>
                          </div>
                        </article>
                      ))
                    )}
                  </div>
                  {ticket.status === 'closed' ? (
                    <p className="info-notice">
                      This conversation is closed. An administrator can reopen the ticket.
                    </p>
                  ) : (
                    <form className="reply-form" onSubmit={comment}>
                      <label>
                        Add a reply
                        <textarea
                          name="body"
                          rows={3}
                          required
                          maxLength={2000}
                          placeholder="Share an update or ask a question…"
                        />
                      </label>
                      <div className="reply-footer">
                        <span>Visible to the requester and support team</span>
                        <button className="button primary" disabled={busy}>
                          {busy ? 'Sending…' : 'Send reply'}
                        </button>
                      </div>
                    </form>
                  )}
                </section>
              ) : (
                <section
                  id="activity-panel"
                  role="tabpanel"
                  aria-labelledby="activity-tab"
                  className="activity-list"
                >
                  {ticket.activities.map((a) => (
                    <article key={a.id}>
                      <span className="timeline-dot" />
                      <div>
                        <p>
                          <strong>{a.actor_name}</strong> {describeActivity(a)}
                        </p>
                        <time dateTime={a.created_at}>{formatTime(a.created_at)}</time>
                      </div>
                    </article>
                  ))}
                </section>
              )}
              <div className="detail-footnote">
                <span>Last updated {formatTime(ticket.updated_at)}</span>
                <button className="text-button" onClick={() => void load()} disabled={busy}>
                  Refresh details
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </Modal>
  );
}
