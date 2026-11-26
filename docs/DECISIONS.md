# Implementation decisions and walkthrough

## Why this structure

The brief is a small helpdesk with two roles. A single Express application, one PostgreSQL database, and a React frontend are enough to express its rules clearly. Splitting it into services would add deployment and consistency problems without helping the requirements.

Route modules group related workflows. Request schemas, authentication, configuration, database transactions, and event handling are separate. SQL is explicit and parameterized; there is no ORM-generated behavior to explain at an interview. TypeScript types are shared with the frontend, while server validation remains the actual trust boundary.

## Authentication

A purely stateless JWT cannot be immediately revoked on logout. This implementation keeps an active session row and includes its ID in a signed eight-hour JWT. Authentication verifies the token, checks the session expiration, and reads the user's current role. The extra database lookup is a reasonable tradeoff for a small application.

Bcrypt uses cost 12. The registration schema enforces bcrypt's 72-byte input limit, including multi-byte Unicode. Login uses a dummy hash for nonexistent accounts so a missing email does not take an obviously faster code path. Duplicate registration does disclose that an email exists, a deliberate usability tradeoff; login failures do not.

The cookie is HTTP-only and secure in production. Same-site cookies, an explicit origin check, JSON-only writes, a mandatory custom request header, and no cross-origin permission protect the cookie-authenticated API against browser CSRF. There is no local-storage token.

## Authorization

Every ticket access includes an ownership predicate unless the current database role is admin. This applies to details, lists, counts, comments, edits, and deletes. Hiding a button is a convenience, not a security control. Tests exercise the API directly as another user.

Users control their request details while open. Administrators control status and priority across the queue. Closed conversations are read-only until an admin reopens them. New public accounts cannot choose a role.

## Events

The event dispatcher invokes asynchronous subscribers in sequence and awaits completion. The activity subscriber writes with the transaction client supplied by the caller. This is a basic event-driven workflow with atomic audit recording, not a message broker.

Do not add email delivery directly inside this database transaction: an email cannot be rolled back, and a slow provider would extend the row lock. For that extension, add an outbox row in the transaction and let a background worker deliver messages with retries and an idempotency key.

## Concurrent edits

A version number makes conflicts understandable to the caller, while a row lock ensures two writes cannot both validate the same version. Tests issue two updates concurrently and expect exactly one success. The UI displays the conflict and provides a refresh action; it does not discard the other writer's changes automatically.

Comments are independent inserts, so they update the last-activity timestamp but do not invalidate a ticket-details edit version. A row lock still makes a comment and a simultaneous close/delete respect the ticket's current state.

## Deployment and operations

Vercel serves the React build and runs the Express API as a Node function. The module-scoped PostgreSQL pool is attached to Vercel's lifecycle helper. The same application also runs as a normal Node process or Docker image. Configuration is validated before startup; production requires an HTTPS origin and a nontrivial JWT secret.

The health endpoint checks the database. Request IDs connect user-visible failures with structured logs; cookies and authorization headers are redacted. The Node entry point drains connections on shutdown. Logs do not intentionally include request bodies.

Rate limits use PostgreSQL counters rather than process memory, so multiple function instances cannot each give a caller a fresh allowance. IP keys are HMAC-derived. This adds a small database write per API request; it avoids introducing a second service solely for this project's low-volume throttling. A larger system could use Redis and edge rate limits.

## Interview walkthrough

1. Register a user. Show why a `role: "admin"` field is rejected.
2. Create a ticket. Trace schema validation, insert, domain event, activity subscriber, and commit.
3. Sign in as a different user. Show that list counts and direct UUID access both enforce ownership.
4. Sign in as the seeded administrator. Reply and resolve the ticket; inspect the activity history.
5. Send two updates with the same version. Explain the `409` and row lock.
6. Run the transaction rollback tests. Explain why an audit failure cannot leave a changed ticket behind.
7. Explain one conscious limit: polling instead of sockets, `ILIKE` at small scale, or an outbox for future email delivery.

Understand and be ready to change these paths yourself. Do not claim deployment or test results that have not been independently verified in the target environment.
