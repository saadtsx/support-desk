# REST API reference

Base path: `/api`. Request and response bodies are JSON. The frontend and API share one origin.

Every modifying request must send:

```http
Content-Type: application/json
X-Requested-With: SupportDesk
```

Browser requests must originate from `APP_ORIGIN`. There are no permissive CORS headers. Authentication uses the `support_session` cookie; do not put a JWT in browser local storage.

## Authentication

| Method | Path             | Body                        | Result                                   |
| ------ | ---------------- | --------------------------- | ---------------------------------------- |
| POST   | `/auth/register` | `name`, `email`, `password` | `201 { user }`, sets cookie              |
| POST   | `/auth/login`    | `email`, `password`         | `200 { user }`, sets cookie              |
| GET    | `/auth/me`       | None                        | `200 { user }`                           |
| POST   | `/auth/logout`   | `{}`                        | `204`, revokes session and clears cookie |

`User`: `{ id, name, email, role }`. Roles are `user` and `admin`. Public registration accepts **only** the three documented fields and always creates `user`. Password hashes never leave the API.

Registration: name 2–80 characters, valid email up to 254 characters, password 10–72 characters and no more than 72 UTF-8 bytes. Emails are stored lowercase. Sessions expire after eight hours. Production cookies use `HttpOnly`, `Secure`, `SameSite=Lax`, and `Path=/`.

```sh
curl -i -c cookies.txt -X POST http://localhost:3000/api/auth/register \
  -H 'Content-Type: application/json' \
  -H 'X-Requested-With: SupportDesk' \
  -d '{"name":"Jamie Parker","email":"jamie@example.com","password":"choose-a-long-unique-password"}'
```

Use `curl.exe` on Windows PowerShell and adapt line continuations, or import the examples into your HTTP client. The examples use a cookie jar; treat that file as a credential and keep it out of source control.

## Tickets

| Method | Path                    | Access                                    | Result                                               |
| ------ | ----------------------- | ----------------------------------------- | ---------------------------------------------------- |
| GET    | `/tickets`              | Own tickets; admins see all               | `200 { items, total, page, pageSize }`               |
| GET    | `/tickets/stats`        | Own totals; admins see all                | `200 { total, open, in_progress, resolved, closed }` |
| POST   | `/tickets`              | Any authenticated account                 | `201 Ticket` plus `Location` header                  |
| GET    | `/tickets/:id`          | Owner or admin                            | `200 TicketDetail`                                   |
| PATCH  | `/tickets/:id`          | Owner while open; admin on any status     | `200 Ticket`                                         |
| DELETE | `/tickets/:id`          | Owner while open; admin on any status     | `204`                                                |
| POST   | `/tickets/:id/comments` | Owner or admin; ticket must not be closed | `201 Comment`                                        |

Inaccessible and missing ticket IDs both return `404`; the API does not disclose another user's ticket existence. Invalid UUID syntax returns `422`.

### Create

```json
{
  "title": "Cannot access the project workspace",
  "description": "After signing in I see an access denied message when opening the shared workspace.",
  "category": "account",
  "priority": "high"
}
```

- `title`: trimmed, 5–160 characters.
- `description`: trimmed, 10–5000 characters.
- `category`: `technical`, `account`, `billing`, or `general`.
- `priority`: `low`, `medium`, `high`, or `urgent`; defaults to `medium`.
- The server assigns ID, sequential ticket number, owner, `open` status, timestamps, and version 1.
- Unknown fields, including `user_id` and `status`, are rejected.

### List

All query parameters are optional:

| Parameter  | Default  | Accepted values                                        |
| ---------- | -------- | ------------------------------------------------------ |
| `page`     | `1`      | Integer 1–100000                                       |
| `pageSize` | `10`     | Integer 1–50                                           |
| `search`   | Empty    | Up to 100 characters; subject, description, or `SD-42` |
| `status`   | Any      | `open`, `in_progress`, `resolved`, `closed`            |
| `priority` | Any      | `low`, `medium`, `high`, `urgent`                      |
| `sort`     | `newest` | `newest`, `oldest`, `priority`                         |

```http
GET /api/tickets?status=open&priority=high&page=1&pageSize=8&sort=priority
```

Priority order is urgent, high, medium, low. Search is case-insensitive and treats `%` and `_` literally. Sorting always has a deterministic ticket-number tie breaker. Page counts and items use the same database snapshot. Statistics intentionally ignore list filters.

### Update and concurrency

```json
{ "title": "Updated subject with more context", "priority": "urgent", "version": 1 }
```

Supply the `version` returned by the last read and at least one mutable field. The server locks the row and compares versions. A concurrent edit returns `409 STALE_VERSION`. Reload the ticket and review the current values before submitting again. An unchanged update does not create an audit entry or increment the version.

Only administrators may include `status`. Users may edit title, description, category, and priority only while the ticket is open. Administrators may edit these fields on any active ticket.

Allowed status changes:

| Current     | Allowed next states           |
| ----------- | ----------------------------- |
| Open        | In progress, resolved, closed |
| In progress | Open, resolved, closed        |
| Resolved    | Open, closed                  |
| Closed      | Open                          |

A resolved or closed request must be reopened before work resumes. Keeping the current status is allowed.

### Delete

```http
DELETE /api/tickets/UUID
Content-Type: application/json
X-Requested-With: SupportDesk

{ "version": 2 }
```

Deletion hides the ticket and comments from all application reads and writes. The database keeps them and the deletion event. A repeated delete returns `404`.

### Comments and activity

```json
{ "body": "I also tried signing out and back in, with the same result." }
```

Comment body is trimmed, required, and limited to 2000 characters. The author and ticket IDs are assigned server-side. Closed tickets reject comments, including admin comments. Adding a comment updates `updated_at` but does not increment the details version, since it does not overwrite ticket fields.

`TicketDetail` includes ticket fields plus `comments` and `activities`, ordered oldest first. Comments include `id`, `body`, `author_name`, `author_role`, and `created_at`. Activity includes `id`, `type`, `actor_name`, `metadata`, and `created_at`.

Event names: `ticket.created`, `ticket.updated`, `status.changed`, `comment.added`, `ticket.resolved`, `ticket.deleted`. `status.changed` metadata contains `from` and `to`; `ticket.updated` contains the changed field names. Description and password contents are never copied into activity metadata.

## Health and errors

`GET /api/health` returns `200 { "status": "ok" }` after a database query succeeds, or `503 { "status": "unavailable" }` otherwise. It does not expose connection details.

Error envelope:

```json
{
  "error": {
    "code": "STALE_VERSION",
    "message": "This ticket changed while you were viewing it. Refresh and try again."
  }
}
```

Validation errors include `error.fields`, mapping field names to arrays of messages. Unexpected errors include a request ID; stack traces and SQL details are logged server-side, not returned to clients. Each response includes `X-Request-Id`.

| HTTP status | Meaning                                                              |
| ----------- | -------------------------------------------------------------------- |
| 400         | Malformed JSON                                                       |
| 401         | Missing/invalid/expired/revoked session, or incorrect login          |
| 403         | Forbidden role action or failed CSRF check                           |
| 404         | Missing route or inaccessible/deleted ticket                         |
| 409         | Duplicate email, stale version, locked ticket, invalid status change |
| 413         | Body exceeds 32 KB                                                   |
| 415         | Write request is not JSON                                            |
| 422         | Input validation failed                                              |
| 429         | Rate limit reached                                                   |
| 500         | Unexpected server failure                                            |
| 503         | Readiness check cannot reach the database                            |

Authentication endpoints share a 20-request/15-minute IP limit; the overall API allows 180 requests/minute/IP. Rate-limit responses include standard headers. Test configuration raises these limits so ordinary integration fixtures do not interfere with one another.
