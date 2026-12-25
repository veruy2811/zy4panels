# Production Readiness Gate

## Current decision: NOT READY

The API currently uses an in-memory store. PostgreSQL is connected only for a `SELECT 1` health check; API application data is not persisted in PostgreSQL. The API now refuses to start when `NODE_ENV=production` to prevent operators from accidentally exposing a volatile service as production hosting.

## Required before production

- [ ] Implement PostgreSQL repository operations for every API entity and remove direct Map/array persistence from route handlers.
- [ ] Add migration-backed integration tests that restart the API and verify users, sessions, nodes, servers, settings, backups, invoices, audit logs, and notifications persist.
- [ ] Implement revocable refresh sessions and verify token/session revocation on every authenticated request.
- [ ] Finish PTY-backed WebSocket console and test reconnection, terminal resize, and per-server authorization.
- [ ] Finish customer-facing file manager and VM workflows.
- [ ] Complete Docker and KVM lifecycle operations on isolated test nodes.
- [ ] Add authenticated node enrollment/rotation and per-node secrets; do not share one global HMAC secret across unrelated nodes.
- [ ] Add rate limiting backed by Redis for multi-instance deployments.
- [ ] Implement payment provider webhooks with signature verification and idempotency.
- [ ] Run dependency, container, API, and penetration/security tests.
- [ ] Produce and verify a release archive from a tagged, tested commit.

A green frontend build is not sufficient to pass this gate.
