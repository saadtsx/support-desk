# Support Desk

A small helpdesk for raising requests, keeping the conversation in one place, and tracking a ticket through resolution. Built for the Full Stack Developer technical assignment.

**Stack:** React, TypeScript, Vite, Node.js, Express 5, PostgreSQL.

[![Verify application](https://github.com/Alred-Rozario/support-desk/actions/workflows/ci.yml/badge.svg)](https://github.com/Alred-Rozario/support-desk/actions/workflows/ci.yml)

[Deploy to Vercel](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FAlred-Rozario%2Fsupport-desk&env=DATABASE_URL,JWT_SECRET,APP_ORIGIN,TRUST_PROXY&envDescription=See%20docs%2FDEPLOYMENT.md%20for%20PostgreSQL%20and%20secure%20session%20configuration&project-name=support-desk&repository-name=support-desk)

![Administrator workspace with sample support requests](docs/screenshots/workspace.png)

[Ticket conversation](docs/screenshots/ticket.png) · [Mobile workspace](docs/screenshots/mobile.png) · [Sign-in screen](docs/screenshots/sign-in.png)

## What it does

- Register and sign in with an HTTP-only JWT session cookie.
- Submit tickets with a subject, description, category, and priority.
- See only your own tickets as a user; see every ticket as an administrator.
- Edit or delete open tickets, and discuss requests through comments.
- Let administrators update priority and move tickets through an explicit status workflow.
- Record ticket creation, edits, status changes, resolutions, comments, and deletion in an activity history.
- Search by text or ticket number, filter, sort, paginate, and view scoped dashboard counts.
- Use the workspace on desktop or mobile, with keyboard-accessible forms and dialogs.

There is no public administrator registration. The seed script creates an administrator using credentials supplied by the operator.

## Run locally

Requires Node.js 22.12+ or 24, npm, and PostgreSQL 17+. Docker is optional if you already have PostgreSQL.

```sh
npm ci
cp .env.example .env
docker compose up -d db
```

On PowerShell, use `Copy-Item .env.example .env` instead of `cp`. Edit `.env` and replace `JWT_SECRET` with a random value of at least 32 characters. You can generate one with:

```sh
node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"
```

Then:

```sh
npm run db:migrate
npm run dev
```

Open **http://localhost:5173**. The API runs on port 3000 and Vite proxies `/api` to it. The server also applies unapplied migrations at startup; running the migration command separately makes setup failures easier to diagnose.

### Sample workspace

Set all four `SEED_*` variables in `.env`; both passwords must be at least 12 characters. Run:

```sh
npm run db:seed
```

This creates two fictional sample accounts and nine sample requests. Sign in using the email and password you supplied. The script refuses to overwrite existing accounts, reset passwords, or promote an existing public account. Do not commit `.env` or publish administrator credentials.

Newly registered users start with an empty workspace. The sample tickets belong to the seeded user; the administrator can see them all.

## Tests and checks

Use a **separate, disposable** PostgreSQL database whose name ends in `_test`. The Docker setup creates `support_desk_test` on the first initialization of its volume. If the volume already exists, create that database yourself and set `TEST_DATABASE_URL`.

```sh
npm run typecheck
npm run format:check
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

The API suite uses Supertest and a real PostgreSQL database. It covers authentication, ownership boundaries, role escalation attempts, validation, CSRF checks, sorting/filtering, optimistic concurrency, soft deletion, and event transaction rollback. It clears only the configured test database.

Playwright runs requester and administrator workflows at desktop and mobile sizes, plus axe WCAG A/AA checks on sign-in, workspace, and ticket forms. It starts its own development server using the test database, so stop an existing server on port 5173 first. Set `PLAYWRIGHT_CHANNEL=chrome` or `msedge` to use an installed browser instead of downloading Chromium. Browser fixtures create dedicated accounts in the test database; no production credentials are used. Automated accessibility checks complement keyboard and visual review; they are not a full accessibility certification.

GitHub Actions runs type checking, API integration tests, the production build, and browser tests against PostgreSQL 17.

## Deployment

The project includes a **Vercel configuration** that serves React from the CDN and routes `/api/*` to the same Express application. Use a hosted PostgreSQL database such as Neon; local Docker data is not deployment storage.

See [the Vercel deployment guide](docs/DEPLOYMENT.md) for environment variables, migrations, administrator setup, and a live smoke-test checklist. A deployment configuration is not proof of a running deployment; confirm the deployed `/api/health` endpoint and sign-in workflow before submitting its URL.

For a conventional Node server:

```sh
npm run build
npm start
```

Set `NODE_ENV=production`, `APP_ORIGIN` to the public HTTPS origin, `DATABASE_URL`, and a random `JWT_SECRET`. Express serves the production frontend and API from the same origin. Set `TRUST_PROXY` to the number of trusted reverse-proxy hops in your environment.

The Dockerfile uses a build stage and a non-root runtime user. `docker compose --profile full up --build` also runs the application, but production cookies require HTTPS; put it behind a TLS reverse proxy. For local HTTP development, use `npm run dev`.

## Project layout

```text
api/index.ts             Vercel function entry point
client/                  React screens, forms, API client, responsive styles
shared/domain.ts         Shared types and enum values
server/app.ts            Express middleware and route composition
server/auth.ts           Registration, sign-in, session validation/revocation
server/tickets.ts        Ticket queries and transactional workflows
server/events.ts         Awaited domain-event dispatcher and audit subscriber
server/db.ts             Pool, transactions, versioned migrations
server/migrations/       PostgreSQL schema
server/scripts/          Migration and explicit sample-data setup
tests/                   API integration and browser workflow tests
docs/                    API, schema, deployment, and design decisions
```

## Design choices

This is intentionally one application and one database. Express route modules own their small workflows; validation, authentication, transactions, event handling, and UI code have separate responsibilities. There is no generic repository framework or separate microservice to maintain for four domain tables.

The JWT contains the user ID and session ID. Each request checks an active database session and reads the current role. This gives immediate logout revocation and avoids trusting a stale admin claim. The browser cannot read the token.

Ticket changes lock the row and check a version supplied by the client. A stale write returns `409` rather than silently overwriting someone else's work. Domain-event handlers run inside the same transaction as the change; an activity failure rolls back both. Deletion is soft, retaining the audit history.

The dashboard refreshes every 30 seconds while visible. Comments and changes made in the current screen reload immediately. There is no WebSocket claim: this is polling, which is sufficient for a small helpdesk.

Further details:

- [REST API reference](docs/API.md)
- [Database design and entity relationships](docs/DATABASE.md)
- [Decisions, tradeoffs, and interview walkthrough](docs/DECISIONS.md)

## Deliberate limits

No email delivery, file attachments, password reset, email verification, or background queue is included. These are outside the required workflow. Search uses parameterized `ILIKE`; a larger dataset would need full-text or trigram indexing. Comments and activity are returned together for a ticket; pagination for very long discussions is a future extension.

The audit log is an application history, not a tamper-proof compliance ledger. Operators with database access can change it. Review hosting limits, backups, and monitoring before using this assignment with real support data.
