import { useCallback, useEffect, useRef, useState } from 'react';
import {
  LayoutDashboard,
  Ticket as TicketIcon,
  Plus,
  Search,
  SlidersHorizontal,
  RefreshCw,
  LogOut,
  CircleHelp,
  Inbox,
  Clock3,
  CircleCheck,
  CircleDot,
  ChevronLeft,
  ChevronRight,
  Check,
  X,
  ShieldCheck,
} from 'lucide-react';
import {
  labels,
  priorities,
  statuses,
  type User,
  type Ticket,
  type TicketPage,
  type Stats,
} from '../shared/domain';
import { api, ApiError, errorMessage } from './api';
import { Auth } from './Auth';
import { Badge, Brand, ErrorNotice, Loading, formatDate, initials, Modal } from './components';
import { TicketForm } from './TicketForm';
import { TicketDetail } from './TicketDetail';

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [initializing, setInitializing] = useState(true);
  const [notice, setNotice] = useState('');
  const [startupError, setStartupError] = useState('');
  const boot = useCallback(async () => {
    setStartupError('');
    setInitializing(true);
    try {
      setUser((await api<{ user: User }>('/auth/me')).user);
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401))
        setStartupError(
          'We couldn’t connect to Support Desk. Check your connection and try again.',
        );
    } finally {
      setInitializing(false);
    }
  }, []);
  useEffect(() => {
    void boot();
    const expired = () => {
      setUser(null);
      setNotice('Your session has expired. Sign in to continue.');
    };
    window.addEventListener('session-expired', expired);
    return () => window.removeEventListener('session-expired', expired);
  }, [boot]);
  if (initializing)
    return (
      <main className="boot">
        <Brand />
        <Loading />
      </main>
    );
  if (startupError)
    return (
      <main className="boot">
        <Brand />
        <ErrorNotice message={startupError} />
        <button className="button primary" onClick={() => void boot()}>
          Try again
        </button>
      </main>
    );
  if (!user)
    return (
      <Auth
        notice={notice}
        onLogin={(u) => {
          setUser(u);
          setNotice('');
        }}
      />
    );
  return <Workspace user={user} onLogout={() => setUser(null)} />;
}

function Workspace({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [view, setView] = useState<'overview' | 'tickets'>('overview');
  const [data, setData] = useState<TicketPage | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [querySearch, setQuerySearch] = useState('');
  const [status, setStatus] = useState('');
  const [priority, setPriority] = useState('');
  const [sort, setSort] = useState('newest');
  const [page, setPage] = useState(1);
  const [form, setForm] = useState<Ticket | 'new' | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [toast, setToast] = useState('');
  const [help, setHelp] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const request = useRef(0);
  useEffect(() => {
    const timer = setTimeout(() => {
      setQuerySearch(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);
  const load = useCallback(
    async (quiet = false) => {
      const current = ++request.current;
      if (!quiet) setLoading(true);
      const params = new URLSearchParams({
        page: String(page),
        pageSize: '8',
        search: querySearch,
        sort,
      });
      if (status) params.set('status', status);
      if (priority) params.set('priority', priority);
      try {
        const [tickets, summary] = await Promise.all([
          api<TicketPage>(`/tickets?${params}`),
          api<Stats>('/tickets/stats'),
        ]);
        if (current !== request.current) return;
        if (tickets.items.length === 0 && tickets.total > 0 && page > 1) {
          setPage(Math.max(1, Math.ceil(tickets.total / tickets.pageSize)));
          return;
        }
        setData(tickets);
        setStats(summary);
        setError('');
      } catch (e) {
        if (current === request.current) setError(errorMessage(e));
      } finally {
        if (current === request.current) setLoading(false);
      }
    },
    [page, querySearch, status, priority, sort],
  );
  useEffect(() => {
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load(true);
    }, 30000);
    return () => {
      clearInterval(timer);
      request.current++;
    };
  }, [load]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), 5000);
    return () => clearTimeout(timer);
  }, [toast]);
  function changed(message: string) {
    setToast(message);
    void load(true);
  }
  function chooseView(next: 'overview' | 'tickets') {
    setView(next);
    setStatus('');
    setPriority('');
    setSearch('');
    setQuerySearch('');
    setPage(1);
  }
  async function logout() {
    setLoggingOut(true);
    try {
      await api('/auth/logout', { method: 'POST', body: '{}' });
      onLogout();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) onLogout();
      else setError(errorMessage(e));
    } finally {
      setLoggingOut(false);
    }
  }
  const admin = user.role === 'admin';
  const activeFilters = Boolean(status || priority || search);
  return (
    <div className="workspace">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <aside className="sidebar">
        <Brand />
        <div className="workspace-label">
          WORKSPACE <span>{admin ? 'ADMIN' : 'USER'}</span>
        </div>
        <nav aria-label="Main navigation">
          <button
            className={view === 'overview' ? 'active' : ''}
            onClick={() => chooseView('overview')}
          >
            <LayoutDashboard size={19} />
            Overview
          </button>
          <button
            className={view === 'tickets' ? 'active' : ''}
            onClick={() => chooseView('tickets')}
          >
            <TicketIcon size={19} />
            {admin ? 'All tickets' : 'My tickets'}
            {stats && <span className="nav-count">{stats.total}</span>}
          </button>
        </nav>
        <div className="sidebar-bottom">
          <div className="support-note">
            <span className="support-note-icon">
              <CircleHelp size={23} />
            </span>
            <strong>A little context goes a long way.</strong>
            <p>Clear details help us get to the right answer faster.</p>
            <button className="text-button" onClick={() => setHelp(true)}>
              Ticket guidelines
            </button>
          </div>
          <div className="profile">
            <span className="avatar">{initials(user.name)}</span>
            <div>
              <strong title={user.name}>{user.name}</strong>
              <span>{admin ? 'Administrator' : 'Member'}</span>
            </div>
            <button
              className="icon-button"
              aria-label="Sign out"
              onClick={() => void logout()}
              disabled={loggingOut}
            >
              <LogOut size={18} />
            </button>
          </div>
        </div>
      </aside>
      <div className="workspace-main">
        <header className="topbar">
          <div className="breadcrumb">
            Workspace <span>/</span>
            <strong>
              {view === 'overview' ? 'Overview' : admin ? 'All tickets' : 'My tickets'}
            </strong>
          </div>
          <span className="access-label">
            <ShieldCheck size={16} />
            {admin ? 'Admin workspace' : 'Personal workspace'}
          </span>
        </header>
        <main id="main" className="main-content">
          <div className="page-heading">
            <div>
              <span className="eyebrow">
                {admin ? 'SUPPORT OPERATIONS' : 'YOUR SUPPORT, IN ONE PLACE'}
              </span>
              <h1>
                {view === 'overview'
                  ? `Hello, ${user.name.split(' ')[0]}.`
                  : admin
                    ? 'All tickets'
                    : 'My tickets'}
              </h1>
              <p>
                {view === 'overview'
                  ? admin
                    ? 'Here’s what needs your team’s attention.'
                    : 'Keep track of your requests and the conversations moving them forward.'
                  : admin
                    ? 'Review, prioritize, and resolve requests across the workspace.'
                    : 'Every request, update, and resolution. Right here.'}
              </p>
            </div>
            <button className="button primary" onClick={() => setForm('new')}>
              <Plus size={18} />
              New ticket
            </button>
          </div>
          {view === 'overview' && (
            <section className="stats-grid" aria-label="Ticket statistics">
              {[
                {
                  key: 'total',
                  name: 'Total tickets',
                  caption: admin ? 'Across the workspace' : 'All your requests',
                  icon: <TicketIcon size={20} />,
                },
                {
                  key: 'open',
                  name: 'Open',
                  caption: 'Waiting for a first look',
                  icon: <CircleDot size={20} />,
                },
                {
                  key: 'in_progress',
                  name: 'In progress',
                  caption: 'Being worked on',
                  icon: <Clock3 size={20} />,
                },
                {
                  key: 'resolved',
                  name: 'Resolved',
                  caption: 'A solution has been found',
                  icon: <CircleCheck size={20} />,
                },
              ].map((card) => (
                <button
                  key={card.key}
                  className={`stat-card stat-${card.key} ${status === card.key ? 'selected' : ''}`}
                  onClick={() => {
                    setStatus(card.key === 'total' ? '' : card.key);
                    setPage(1);
                  }}
                >
                  <div>
                    <span>{card.name}</span>
                    <span className="stat-icon">{card.icon}</span>
                  </div>
                  <strong>{stats ? stats[card.key as keyof Stats] : '—'}</strong>
                  <p>{card.caption}</p>
                </button>
              ))}
            </section>
          )}
          <ErrorNotice message={error} />
          <section className="ticket-panel">
            <div className="panel-heading">
              <div>
                <h2>
                  {admin ? 'Ticket inbox' : 'Your tickets'}{' '}
                  <span className="count-pill">{data?.total ?? '—'}</span>
                </h2>
                <p>
                  {admin
                    ? 'The details you need to keep things moving.'
                    : 'Follow a request from the first question to the final answer.'}
                </p>
              </div>
              <button
                className="icon-button"
                onClick={() => void load()}
                disabled={loading}
                aria-label="Refresh tickets"
              >
                <RefreshCw size={18} className={loading ? 'spin' : ''} />
              </button>
            </div>
            <div className="toolbar">
              <label className="search-field">
                <Search size={18} />
                <span className="sr-only">Search tickets</span>
                <input
                  type="search"
                  placeholder="Search by subject or ticket ID…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  maxLength={100}
                />
              </label>
              <div className="filter-controls">
                <SlidersHorizontal size={17} className="filter-icon" />
                <label>
                  <span className="sr-only">Filter by status</span>
                  <select
                    aria-label="Filter by status"
                    value={status}
                    onChange={(e) => {
                      setStatus(e.target.value);
                      setPage(1);
                    }}
                  >
                    <option value="">All statuses</option>
                    {statuses.map((s) => (
                      <option key={s} value={s}>
                        {labels[s]}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span className="sr-only">Filter by priority</span>
                  <select
                    aria-label="Filter by priority"
                    value={priority}
                    onChange={(e) => {
                      setPriority(e.target.value);
                      setPage(1);
                    }}
                  >
                    <option value="">All priorities</option>
                    {priorities.map((s) => (
                      <option key={s} value={s}>
                        {labels[s]}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span className="sr-only">Sort tickets</span>
                  <select
                    aria-label="Sort tickets"
                    value={sort}
                    onChange={(e) => {
                      setSort(e.target.value);
                      setPage(1);
                    }}
                  >
                    <option value="newest">Newest first</option>
                    <option value="oldest">Oldest first</option>
                    <option value="priority">Priority first</option>
                  </select>
                </label>
              </div>
            </div>
            {activeFilters && (
              <div className="filter-summary">
                <span>Showing filtered results</span>
                <button
                  className="text-button"
                  onClick={() => {
                    setSearch('');
                    setQuerySearch('');
                    setStatus('');
                    setPriority('');
                    setPage(1);
                  }}
                >
                  Clear filters <X size={14} />
                </button>
              </div>
            )}
            {loading ? (
              <Loading text="Loading tickets…" />
            ) : !data ? (
              <div className="empty-state">
                <Inbox size={35} />
                <h3>Tickets couldn’t be loaded</h3>
                <button className="button secondary" onClick={() => void load()}>
                  Try again
                </button>
              </div>
            ) : data.items.length === 0 ? (
              <div className="empty-state">
                <span>
                  <Inbox size={30} />
                </span>
                <h3>
                  {activeFilters
                    ? 'No tickets match these filters'
                    : 'A clear inbox. A fresh start.'}
                </h3>
                <p>
                  {activeFilters
                    ? 'Try another search or clear the filters to see more requests.'
                    : 'Need a hand with something? Create your first ticket and we’ll take it from there.'}
                </p>
                {!activeFilters && (
                  <button className="button secondary" onClick={() => setForm('new')}>
                    <Plus size={17} />
                    Create your first ticket
                  </button>
                )}
              </div>
            ) : (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Ticket</th>
                      <th>Status</th>
                      <th>Priority</th>
                      {admin && <th>Requested by</th>}
                      <th>Created</th>
                      <th>
                        <span className="sr-only">Open ticket</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((ticket) => (
                      <tr key={ticket.id}>
                        <td>
                          <button className="ticket-link" onClick={() => setSelected(ticket.id)}>
                            <span className="ticket-reference">
                              SD-{ticket.number}
                              <span>{labels[ticket.category]}</span>
                            </span>
                            <strong>{ticket.title}</strong>
                          </button>
                        </td>
                        <td>
                          <Badge value={ticket.status} />
                        </td>
                        <td>
                          <Badge value={ticket.priority} />
                        </td>
                        {admin && (
                          <td>
                            <span className="requester">{ticket.owner_name}</span>
                          </td>
                        )}
                        <td className="date-cell">{formatDate(ticket.created_at)}</td>
                        <td>
                          <button
                            className="icon-button"
                            aria-label={`Open ticket SD-${ticket.number}`}
                            onClick={() => setSelected(ticket.id)}
                          >
                            <ChevronRight size={18} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {data && data.total > 0 && (
              <div className="pagination">
                <span>
                  Showing {(data.page - 1) * data.pageSize + 1}–
                  {Math.min(data.page * data.pageSize, data.total)} of {data.total} tickets
                </span>
                <div>
                  <button
                    className="icon-button bordered"
                    aria-label="Previous page"
                    onClick={() => setPage(page - 1)}
                    disabled={page === 1 || loading}
                  >
                    <ChevronLeft size={17} />
                  </button>
                  <span>
                    Page {data.page} of {Math.ceil(data.total / data.pageSize)}
                  </span>
                  <button
                    className="icon-button bordered"
                    aria-label="Next page"
                    onClick={() => setPage(page + 1)}
                    disabled={page * data.pageSize >= data.total || loading}
                  >
                    <ChevronRight size={17} />
                  </button>
                </div>
              </div>
            )}
          </section>
          <footer className="workspace-footer">
            <span>Made for a clearer conversation.</span>
            <span>Refreshes every 30 seconds while you’re here</span>
          </footer>
        </main>
      </div>
      {toast && (
        <div className="toast" role="status">
          <Check size={18} />
          {toast}
          <button
            className="icon-button"
            aria-label="Dismiss notification"
            onClick={() => setToast('')}
          >
            <X size={16} />
          </button>
        </div>
      )}
      {form && (
        <TicketForm
          ticket={form === 'new' ? undefined : form}
          close={() => setForm(null)}
          saved={(ticket) => {
            const isNew = form === 'new';
            setForm(null);
            setSelected(ticket.id);
            changed(
              isNew ? 'Ticket created. The support team can now review it.' : 'Changes saved.',
            );
          }}
        />
      )}
      {selected && !form && (
        <TicketDetail
          id={selected}
          user={user}
          close={() => setSelected(null)}
          changed={changed}
          edit={(ticket) => setForm(ticket)}
        />
      )}
      {help && (
        <Modal title="A good ticket gets a better answer" close={() => setHelp(false)}>
          <div className="guidelines">
            <p>
              <strong>Start with a clear subject.</strong> Describe the problem in a short sentence.
            </p>
            <p>
              <strong>Include the useful details.</strong> Tell us what you expected, what happened,
              and the steps to reproduce it.
            </p>
            <p>
              <strong>Choose a priority that fits.</strong> Use urgent for work that is completely
              blocked; medium is a good default.
            </p>
            <p>
              <strong>Keep sensitive information private.</strong> Never include passwords or
              payment details.
            </p>
            <p className="muted">
              You can edit or delete your tickets while they’re open. The support team manages
              status changes; comments stay available until a ticket is closed.
            </p>
            <button className="button primary" onClick={() => setHelp(false)}>
              Got it
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
