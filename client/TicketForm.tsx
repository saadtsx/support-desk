import { useState, type FormEvent } from 'react';
import { categories, priorities, labels, type Ticket } from '../shared/domain';
import { api, errorMessage } from './api';
import { ErrorNotice, Modal } from './components';

export function TicketForm({
  ticket,
  close,
  saved,
}: {
  ticket?: Ticket;
  close: () => void;
  saved: (ticket: Ticket) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const values = Object.fromEntries(new FormData(event.currentTarget));
    try {
      const result = await api<Ticket>(ticket ? `/tickets/${ticket.id}` : '/tickets', {
        method: ticket ? 'PATCH' : 'POST',
        body: JSON.stringify({ ...values, ...(ticket ? { version: ticket.version } : {}) }),
      });
      saved(result);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={ticket ? `Edit SD-${ticket.number}` : 'Create a ticket'} close={close}>
      <form className="ticket-form" onSubmit={submit}>
        <p className="muted">
          {ticket
            ? 'Keep the details clear so the team has the right context.'
            : 'A few details will help the support team get started.'}
        </p>
        <ErrorNotice message={error} />
        <label>
          Subject
          <input
            name="title"
            autoFocus
            defaultValue={ticket?.title}
            placeholder="Briefly describe what you need help with"
            minLength={5}
            maxLength={160}
            required
          />
        </label>
        <div className="form-row">
          <label>
            Category
            <select name="category" defaultValue={ticket?.category ?? 'technical'}>
              {categories.map((value) => (
                <option key={value} value={value}>
                  {labels[value]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Priority
            <select name="priority" defaultValue={ticket?.priority ?? 'medium'}>
              {priorities.map((value) => (
                <option key={value} value={value}>
                  {labels[value]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label>
          Description
          <textarea
            name="description"
            rows={6}
            defaultValue={ticket?.description}
            placeholder="What happened? What did you expect? Include any steps that would help us understand the issue."
            minLength={10}
            maxLength={5000}
            required
          />
        </label>
        <p className="field-hint">
          Please leave out passwords, payment details, and other sensitive information.
        </p>
        <div className="form-actions">
          <button type="button" className="button secondary" onClick={close} disabled={busy}>
            Cancel
          </button>
          <button className="button primary" disabled={busy}>
            {busy ? 'Saving…' : ticket ? 'Save changes' : 'Submit ticket'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
