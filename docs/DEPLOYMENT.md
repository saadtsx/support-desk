# Deploy to Vercel

This guide deploys the complete application, including the Express API. Uploading only `dist/client` would leave authentication and tickets without a backend.

## Required configuration

Create or select a PostgreSQL database dedicated to this project. Neon works with the standard `pg` driver; use its pooled connection URL with TLS for application traffic. Keep database and Vercel regions close where practical.

Import the GitHub repository into Vercel. The committed `vercel.json` sets the Vite build, output directory, Node function, rewrites, and security headers.

Set these environment variables in the Vercel project before deployment:

| Variable       | Value                                                                                 |
| -------------- | ------------------------------------------------------------------------------------- |
| `DATABASE_URL` | Hosted PostgreSQL connection URL, with provider-required TLS settings                 |
| `JWT_SECRET`   | At least 32 random characters; generate a fresh production secret                     |
| `APP_ORIGIN`   | Exact production HTTPS origin, without a path; e.g. `https://your-project.vercel.app` |
| `NODE_ENV`     | `production`                                                                          |
| `TRUST_PROXY`  | `1` for the Vercel reverse proxy                                                      |

Do not expose these variables with a `VITE_` prefix. Do not commit their values. Set Node.js to version 24 in Vercel's project settings.

The build runs `npm run build && npm run db:migrate`. Migration failure fails the deployment instead of exposing an app with missing tables. Migrations are additive and serialized by an advisory lock. A future schema change must remain compatible with the previous deployment during rollout. For a higher-traffic production service, move migrations to an explicit release job with a separate database owner credential.

`api/index.ts` exports Express without opening a listener. Vercel owns the listener; `/api/*` routes to this function, and the CDN serves `dist/client`. `attachDatabasePool` releases idle connections when the function is suspended. No durable data is written to the function filesystem.

## Administrator and sample data

Registration always creates a normal user. To create a review administrator and sample requester, run the seed command once against the deployed database from your trusted workstation. Supply `DATABASE_URL`, `JWT_SECRET`, `APP_ORIGIN`, and the four `SEED_*` variables through a local ignored environment or your shell.

```sh
npm run db:seed
```

Use unique passwords of at least 12 characters. The seed script refuses emails that already exist. Share reviewer credentials privately, not in a public README or a frontend bundle. Sample ticket content is fictional.

For a real deployment without sample data, an operator can create an account normally and promote its exact user ID through a restricted database session. There is intentionally no public promotion API.

## Verify the live URL

1. `GET https://your-project.vercel.app/api/health` returns `200` and `{"status":"ok"}`.
2. Open the production URL in a signed-out/incognito browser; it must be accessible to the reviewer without your Vercel account. Check Vercel Deployment Protection settings if the deployment is gated.
3. Register a fresh user, create a ticket, reload, and confirm it persists.
4. Sign in as the review admin, reply, change priority, and resolve the ticket.
5. Sign in as the requester and confirm the reply and resolution are visible.
6. Open at a mobile width and use keyboard navigation for forms and dialogs.
7. Sign out, then confirm authenticated API calls return `401`.

Preview deployments need an origin matching their preview URL and should use a separate database/branch. Do not point untrusted preview code at the production database. A changed production domain also requires updating `APP_ORIGIN` and redeploying.

## Submission

Provide the GitHub repository, verified production URL, and privately shared reviewer credentials. The README links to API documentation and the database design. Include actual CI results and any hosting limitations, rather than claiming that a successful local build is a live deployment.

## Troubleshooting

- **Sign-in write returns 403:** `APP_ORIGIN` does not exactly match the browser origin, or the custom request header is missing.
- **Health returns 503:** check the database connection, provider networking, connection limit, and TLS configuration.
- **Function fails before health:** inspect Vercel logs for missing environment variables or failed module initialization.
- **JWT cookie does not persist locally:** production cookies require HTTPS. Use development mode for local HTTP.
- **Migration/seed fails:** inspect the exact database target; never use your disposable test database as the production target.
- **Reviewer sees a Vercel login:** the deployment is protected; configure the production audience for external reviewers.

Provider references: [Vercel Express support](https://vercel.com/docs/frameworks/backend/express), [PostgreSQL integrations](https://vercel.com/docs/marketplace-storage), and [connection pooling](https://vercel.com/kb/guide/connection-pooling-with-functions).
