# Verification record

Local verification on November 27, 2026, using Node 24 and a real PostgreSQL 17 database:

| Check                                   | Result                                                                            |
| --------------------------------------- | --------------------------------------------------------------------------------- |
| TypeScript checks, frontend and backend | Passed                                                                            |
| API integration suite                   | 28 passed                                                                         |
| Desktop and mobile browser suite        | 6 passed                                                                          |
| Production build                        | Passed                                                                            |
| Dependency audit                        | No reported vulnerabilities at verification time                                  |
| Visual review                           | Sign-in, populated administrator workspace, ticket conversation, mobile workspace |

The browser suite covers registration, request creation/editing/deletion, comments, filtering, administrator replies and resolution, role-specific controls, keyboard focus restoration, horizontal overflow, and automated WCAG A/AA checks. The API tests include cross-user access attempts, forged/expired/revoked JWTs, CSRF rejection, input limits, concurrent updates, shared rate limiting, and transactional event rollback.

Screenshots under `docs/screenshots` use fictional seed accounts and sample tickets. No production credentials or customer data are included.

GitHub Actions repeats checks on a clean Linux runner with PostgreSQL 17. Its badge and run log are the source of truth for remote CI status; the local results above do not imply a successful CI run.

The Vercel configuration and deployment guide are included. A live deployment has not been verified: hosting authentication and a hosted PostgreSQL connection are required. The Dockerfile is included; local Docker validation was not completed because this machine was low on resources.

Automated accessibility tests cover the tested screens and interactions, not every possible assistive-technology combination. Email delivery, password recovery, attachments, and high-volume load testing are outside this assignment implementation.
