# Database design

PostgreSQL is the source of truth. UUID primary keys identify users, sessions, tickets, comments, and activity entries. A separate generated integer gives tickets a readable `SD-123` reference; it is not used for authorization. Numbers can have gaps after rollback.

```mermaid
erDiagram
    USERS ||--o{ SESSIONS : authenticates
    USERS ||--o{ TICKETS : submits
    USERS ||--o{ COMMENTS : writes
    USERS ||--o{ ACTIVITIES : performs
    TICKETS ||--o{ COMMENTS : contains
    TICKETS ||--o{ ACTIVITIES : records
    USERS {
        uuid id PK
        varchar name
        varchar email UK
        text password_hash
        text role
        timestamptz created_at
    }
    SESSIONS {
        uuid id PK
        uuid user_id FK
        timestamptz expires_at
        timestamptz created_at
    }
    TICKETS {
        uuid id PK
        integer number UK
        uuid user_id FK
        varchar title
        text description
        text category
        text priority
        text status
        integer version
        timestamptz created_at
        timestamptz updated_at
        timestamptz deleted_at
    }
    COMMENTS {
        uuid id PK
        uuid ticket_id FK
        uuid user_id FK
        text body
        timestamptz created_at
    }
    ACTIVITIES {
        uuid id PK
        uuid ticket_id FK
        uuid actor_id FK
        text type
        jsonb metadata
        timestamptz created_at
    }
```

## Integrity

Foreign keys prevent orphaned records. Database checks constrain roles, statuses, priorities, categories, and text lengths. The API adds stricter request validation, ownership checks, and status-transition rules. A unique lowercase email constraint makes case-insensitive registration safe under concurrent requests.

Timestamps use `timestamptz`, serialize as ISO timestamps, and display in the browser's local timezone. No dates are stored as formatted strings.

Tickets are soft-deleted. Comments and activity remain attached to the original ticket, preserving context without exposing deleted content through the API. There is deliberately no hard-delete user endpoint that could silently erase the support record. Session rows alone cascade when an operator deletes a user.

## Query access and indexes

- Active-ticket indexes cover `(user_id, created_at DESC)` and `(status, priority, created_at DESC)`, excluding deleted tickets.
- Comments and activity are indexed by `(ticket_id, created_at)` for chronological detail queries.
- Sessions are indexed by user and expiration, with the session UUID used for request lookups.
- Text search uses `ILIKE` with escaped wildcard input. At assignment scale this keeps the implementation straightforward; larger datasets would warrant trigram or full-text indexes and query-plan measurement.

All inputs are bound SQL parameters. Dynamic update column names and ordering expressions come only from fixed code-owned allowlists.

## Transactions and concurrency

Mutations obtain a client from the pool, start a transaction, and lock the ticket with `FOR UPDATE`. A supplied version must equal the current version. Successful detail updates increment it; a stale edit or delete returns `409`.

The same client is passed to domain-event subscribers. A failure in either the mutation or an audit subscriber rolls the transaction back. Tests inject a failing subscriber after an activity insert to verify there is no partial ticket or history change.

An identity sequence breaks timestamp ties in the activity timeline, preserving dispatch order when status-change and resolution events share a transaction timestamp.

List queries use a repeatable-read transaction so a page and its total count refer to the same snapshot. Detail queries also read comments and activity from one snapshot.

## Migrations

`rate_limits` is an infrastructure table separate from the domain model. It holds HMAC-derived IP keys, counters, and expiry times so throttling works across serverless instances. Expired windows reset atomically on the next hit; entries older than a day are pruned during successful login. No raw IP is stored in this table.

SQL migrations live in `server/migrations`, run in filename order, and are recorded in `schema_migrations`. A PostgreSQL transaction-scoped advisory lock serializes migration attempts by multiple processes. Migrations are applied atomically. Already-applied files must remain unchanged; create a new numbered migration instead.

Tests use a separate database ending in `_test` and truncate its domain tables between cases. The script refuses an ordinary application database name. Browser tests use the same explicitly configured test database, sequentially after the API suite.
